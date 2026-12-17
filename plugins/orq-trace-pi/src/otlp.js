import { createHash } from "node:crypto";

import { attr, compact, debugLog, nowUnixNano } from "./common.js";
import { client } from "./client.js";
import { getApiKey, getBaseUrl, getOtlpEndpoint } from "./config.js";
import {
  deleteQueuedFile,
  enqueuePayload,
  listQueuedFiles,
  readQueuedPayload,
  shouldWarnUndeliverable,
  writeQueuedPayload,
} from "./state.js";
import { PLUGIN_VERSION } from "./version.js";

const SDK_VERSION = "0.1.0";

// Hard ceiling for a single request. orq ingest accepts spans well past this;
// the limit exists so a runaway payload is caught here rather than at the
// endpoint.
const MAX_PAYLOAD_BYTES = 12 * 1024 * 1024;

// Target size per request, well under the hard limit so a batch landing on the
// boundary still fits once wrapped in the resourceSpans envelope.
const BATCH_TARGET_BYTES = 4 * 1024 * 1024;

// Well inside the 30 s the hooks are given, with room for several batches and
// a queue drain in the same invocation.
const SEND_TIMEOUT_MS = 8000;

// A payload the endpoint will never accept, however often it is retried: a 4xx
// rejection, or a single span too large for any request. Kept distinct from
// transient faults so one bad payload cannot block the queue behind it.
class PermanentSendError extends Error {}

function spansOf(payload) {
  // A bare array is tolerated so files written by builds that queued spans
  // unwrapped still drain instead of being read as empty and deleted.
  if (Array.isArray(payload)) {
    return payload;
  }
  return (payload?.resourceSpans ?? []).flatMap((resourceSpan) =>
    (resourceSpan.scopeSpans ?? []).flatMap((scopeSpan) => scopeSpan.spans ?? []),
  );
}

function withSignalPath(url, signal) {
  return `${url.replace(/\/$/, "").replace(/\/v1\/(?:traces|logs)$/, "")}/v1/${signal}`;
}

// OTEL_EXPORTER_OTLP_* is honoured only by a client that opts in. Claude Code
// strips OTEL_* from its hook environment, but Codex hooks and the OpenCode
// plugin inherit the user's shell, where these point at the user's own
// collector: honouring them there would send the orq key and the transcripts
// to it.
function otelEnv(name) {
  return client.honorsOtelEnv ? process.env[name] : undefined;
}

function getSignalEndpoint(signal) {
  const explicit = otelEnv("OTEL_EXPORTER_OTLP_ENDPOINT");
  if (explicit) {
    return withSignalPath(explicit, signal);
  }

  // A client that pairs its key with its endpoint resolves ORQ_OTLP_ENDPOINT
  // itself, so the endpoint always comes from the same source as the key.
  const fromProfile = client.pairsEndpointWithKey ? null : getOtlpEndpoint();
  if (fromProfile) {
    return withSignalPath(fromProfile, signal);
  }

  const fromClient = client.endpoint();
  if (fromClient) {
    return withSignalPath(fromClient, signal);
  }

  const baseUrl = getBaseUrl();
  try {
    const url = new URL(baseUrl);
    const host = url.host.replace(/^my\./, "api.");
    return `${url.protocol}//${host}/v2/otel/v1/${signal}`;
  } catch (err) {
    process.stderr.write(
      `[orq-trace] WARN: invalid base URL "${baseUrl}", using default endpoint: ${err?.message}\n`,
    );
    return `https://api.orq.ai/v2/otel/v1/${signal}`;
  }
}

export function getEndpoint() {
  return getSignalEndpoint("traces");
}

export function getLogsEndpoint() {
  return getSignalEndpoint("logs");
}

function getHeaders() {
  const headers = {
    "Content-Type": "application/json",
  };

  const apiKey = getApiKey();
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const otelHeaders = otelEnv("OTEL_EXPORTER_OTLP_HEADERS");
  if (otelHeaders) {
    for (const item of otelHeaders.split(",")) {
      const [rawKey, ...valueParts] = item.split("=");
      const key = rawKey?.trim();
      const value = valueParts.join("=").trim();
      if (key && value) {
        headers[key] = value;
      }
    }
  }

  return headers;
}

// A queued batch belongs to the endpoint and the credentials the request will
// actually use. OTEL_EXPORTER_OTLP_HEADERS may override Authorization or
// supply another auth header, so getApiKey() alone does not identify the
// workspace that receives the spans. Hash normalized outgoing headers without
// Content-Type: the credential values never reach disk. This intentionally
// gives older key-only queue entries a different fingerprint; their actual
// authorization cannot be known after an update, so they must not be replayed.
export function currentDestination() {
  const headers = new Headers(getHeaders());
  headers.delete("Content-Type");
  return {
    endpoint: getEndpoint(),
    key: createHash("sha256").update(JSON.stringify([...headers])).digest("hex").slice(0, 16),
  };
}

function sameDestination(a, b) {
  return Boolean(a) && Boolean(b) && a.endpoint === b.endpoint && a.key === b.key;
}

// Queue files written before destinations were recorded hold the bare payload.
// Their destination is unknowable, which is why they are skipped rather than
// drained: the queue evicts the oldest file once it is full, so they leave on
// their own.
function queuedEntry(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw) && raw.orqDestination && raw.payload) {
    return { destination: raw.orqDestination, payload: raw.payload };
  }
  return { destination: null, payload: raw };
}

export function buildBatchPayload(spans) {
  return {
    resourceSpans: [
      {
        resource: {
          attributes: compact([
            attr("service.name", client.serviceName),
            attr("telemetry.sdk.name", client.sdkName),
            attr("telemetry.sdk.version", SDK_VERSION),
            attr("telemetry.sdk.language", "nodejs"),
          ]),
        },
        scopeSpans: [
          {
            scope: {
              name: client.sdkName,
              version: SDK_VERSION,
            },
            spans,
          },
        ],
      },
    ],
  };
}

function logRecordsOf(payload) {
  return (payload?.resourceLogs ?? []).flatMap((resourceLog) =>
    (resourceLog.scopeLogs ?? []).flatMap((scopeLog) => scopeLog.logRecords ?? []),
  );
}

export function buildLogsPayload(records) {
  return {
    resourceLogs: [
      {
        resource: {
          attributes: compact([
            attr("service.name", "orq-trace"),
            attr("service.version", PLUGIN_VERSION),
          ]),
        },
        scopeLogs: [
          {
            scope: {
              name: client.sdkName,
              version: SDK_VERSION,
            },
            logRecords: records,
          },
        ],
      },
    ],
  };
}

async function postPayload(payload, endpoint = getEndpoint(), timeoutMs = SEND_TIMEOUT_MS) {
  if (payload?.resourceLogs) {
    await debugLog(`[otlp] PRE-POST ${endpoint} logs=${logRecordsOf(payload).length}\n`);
  } else {
    const spans = spansOf(payload);
    await debugLog(`[otlp] PRE-POST ${endpoint} spans=${spans.length} [${spans.map((s) => s.name).join(", ")}]\n`);
  }

  const body = JSON.stringify(payload);
  const size = Buffer.byteLength(body, "utf8");
  if (size > MAX_PAYLOAD_BYTES) {
    throw new PermanentSendError(
      `payload is ${(size / 1024 / 1024).toFixed(1)} MB, over the ${MAX_PAYLOAD_BYTES / 1024 / 1024} MB limit`,
    );
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers: getHeaders(),
    body,
    // Without this, an endpoint that accepts the connection and never answers
    // holds the request for undici's 300 s default while Claude Code kills the
    // hook at 30 s, taking the spans with it, since nothing gets queued.
    signal: AbortSignal.timeout(timeoutMs),
  });

  const responseBody = await response.text().catch(() => "");
  if (!response.ok) {
    // 4xx will never be accepted however often it is retried. Only 5xx, 429 and
    // network faults are worth keeping in the queue.
    const Err = response.status >= 400 && response.status < 500 && response.status !== 429
      ? PermanentSendError
      : Error;
    throw new Err(`OTLP send failed (${response.status}): ${responseBody}`);
  }

  await debugLog(`[otlp] POST ${endpoint} ${response.status}: ${responseBody}\n`);
}

// Split a span list into batches that each fit inside one request. This is the
// only bound on outgoing size: per-span caps do not help when a long turn
// produces hundreds of individually small spans.
//
// A span larger than a whole request ends up alone in its batch, which is the
// one case that cannot be made to fit.
function chunkSpans(spans) {
  const batches = [];
  let current = [];
  let currentBytes = 0;

  for (const span of spans) {
    const size = Buffer.byteLength(JSON.stringify(span), "utf8");
    if (current.length > 0 && currentBytes + size > BATCH_TARGET_BYTES) {
      batches.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(span);
    currentBytes += size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

// Everything outgoing goes through here, so every request is bounded and a
// session too large for one request simply arrives across several: spans join
// on trace_id at ingest, so it still renders as exactly one trace.
//
// Returns the spans it could not deliver. An empty list means success; anything
// else is the caller's to queue or keep, along with the error that stopped it.
// Returning rather than calling back keeps the units unambiguous: these are
// spans, and it is the caller that decides what envelope they go into.
async function postSpans(spans) {
  const batches = chunkSpans(spans);
  for (let index = 0; index < batches.length; index += 1) {
    const batch = batches[index];
    try {
      await postPayload(buildBatchPayload(batch));
    } catch (err) {
      if (err instanceof PermanentSendError) {
        // Retrying cannot help, and chunkSpans has already bounded the batch,
        // so this is either a rejection or one span too large to ever send.
        const names = batch.map((span) => span.name).join(", ");
        process.stderr.write(
          `[orq-trace] WARN: dropping ${batch.length} span(s) [${names}]: ${err.message}\n`,
        );
        continue;
      }
      // Everything from the failing batch onward is still owed.
      return { undelivered: batches.slice(index).flat(), error: err };
    }
  }
  return { undelivered: [], error: null };
}

export async function drainQueue() {
  const queueFiles = await listQueuedFiles();
  const destination = currentDestination();
  let skipped = 0;
  for (const filePath of queueFiles) {
    let raw;
    try {
      raw = await readQueuedPayload(filePath);
    } catch (err) {
      process.stderr.write(`[orq-trace] WARN: dropping corrupt queue file: ${err?.message}\n`);
      await deleteQueuedFile(filePath);
      continue;
    }
    const entry = queuedEntry(raw);
    // Another workspace's batch, or one whose destination was never recorded.
    // Left where it is: this session cannot deliver it, and posting it here
    // would send its content to the wrong workspace.
    if (!sameDestination(entry.destination, destination)) {
      skipped += 1;
      continue;
    }
    if (entry.payload?.resourceLogs) {
      try {
        await postPayload(entry.payload, getLogsEndpoint());
        await deleteQueuedFile(filePath);
        continue;
      } catch (err) {
        if (err instanceof PermanentSendError) {
          await deleteQueuedFile(filePath);
          continue;
        }
        process.stderr.write(`[orq-trace] WARN: drain retry failed: ${err?.message}\n`);
        break;
      }
    }
    // Re-chunked rather than posted as-is, so a file queued before batching
    // existed still gets through instead of wedging the queue forever.
    const queued = spansOf(entry.payload);
    const { undelivered, error } = await postSpans(queued);

    if (undelivered.length === 0) {
      await deleteQueuedFile(filePath);
      continue;
    }

    process.stderr.write(`[orq-trace] WARN: drain retry failed: ${error?.message}\n`);
    // Shrink the file to what still needs sending, so the next drain does not
    // re-post the batches that already landed. The destination travels with
    // it, or the rewrite would strip what this drain just checked.
    if (undelivered.length !== queued.length) {
      await writeQueuedPayload(filePath, {
        orqDestination: entry.destination,
        payload: buildBatchPayload(undelivered),
      }).catch(() => {});
    }
    // Still unreachable. Keep the file; the next hook tries again.
    break;
  }
  if (skipped > 0) {
    await debugLog(`[otlp] DRAIN skipped ${skipped} queued file(s) for another destination\n`);
    // A file this session cannot deliver is usually another workspace's. It can
    // also be this session's own, after the key was rotated: the fingerprint no
    // longer matches, or it can be a legacy file with no recorded destination.
    // Either way the spans sit there until a later session start prunes them,
    // which is why the line says that rather than promising they expire on a
    // timer. Say it on stderr, like the other failure paths here, or the loss is
    // invisible without ORQ_DEBUG. The warning is rate limited per draining
    // destination through the state directory, because every hook is its own
    // process and the condition lasts as long as the files do.
    if (await shouldWarnUndeliverable(destination)) {
      process.stderr.write(
        `[orq-trace] WARN: ${skipped} queued batch(es) have no recorded destination or belong to a different endpoint or API key, ` +
          `so this session cannot deliver them; a later session start removes them once they are an hour old\n`,
      );
    }
  }
}

export async function sendSpan(span) {
  return sendSpans([span]);
}

export async function sendSpans(spans) {
  if (spans.length === 0) {
    return;
  }

  await drainQueue().catch(() => {});

  const { undelivered, error } = await postSpans(spans);
  if (undelivered.length === 0) {
    return;
  }

  process.stderr.write(`[orq-trace] WARN: span send failed (queued for retry): ${error?.message}\n`);
  try {
    // Queued in the same envelope the endpoint takes, wrapped with the
    // destination it is owed to, so a later drain can tell whether it is the
    // session that may deliver it.
    await enqueuePayload({
      orqDestination: currentDestination(),
      payload: buildBatchPayload(undelivered),
    });
  } catch (enqueueErr) {
    process.stderr.write(
      `[orq-trace] WARN: span data lost, send failed and enqueue failed: ${enqueueErr?.message || enqueueErr}\n`,
    );
  }
}

export async function sendLogRecords(records, { drain = true, timeoutMs = SEND_TIMEOUT_MS } = {}) {
  if (records.length === 0) {
    return;
  }

  if (drain) {
    await drainQueue().catch(() => {});
  }

  const payload = buildLogsPayload(records);
  try {
    await postPayload(payload, getLogsEndpoint(), timeoutMs);
  } catch (err) {
    if (err instanceof PermanentSendError) {
      process.stderr.write(`[orq-trace] WARN: dropping ${records.length} log record(s): ${err.message}\n`);
      return;
    }
    process.stderr.write(`[orq-trace] WARN: log send failed (queued for retry): ${err?.message}\n`);
    try {
      await enqueuePayload({ orqDestination: currentDestination(), payload });
    } catch (enqueueErr) {
      process.stderr.write(
        `[orq-trace] WARN: log records lost, send failed and enqueue failed: ${enqueueErr?.message || enqueueErr}\n`,
      );
    }
  }
}

export function createLogRecord({ eventName, attributes = [] }) {
  const now = nowUnixNano();
  return {
    timeUnixNano: now,
    observedTimeUnixNano: now,
    severityNumber: 9,
    severityText: "INFO",
    body: { stringValue: "" },
    attributes: compact([attr("event.name", eventName), ...attributes]),
  };
}

export function createSpan({
  traceId,
  spanId,
  parentSpanId,
  name,
  kind = 1,
  startTimeUnixNano,
  endTimeUnixNano,
  attributes = [],
}) {
  return {
    traceId,
    spanId,
    parentSpanId,
    name,
    kind,
    startTimeUnixNano: startTimeUnixNano || nowUnixNano(),
    endTimeUnixNano: endTimeUnixNano || nowUnixNano(),
    attributes,
  };
}
