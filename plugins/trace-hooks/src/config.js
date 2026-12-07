/**
 * Credential resolution for the trace hook. Nothing here touches the disk.
 *
 *   API key:
 *     the client's own lookup (client.apiKey()); none: tracing stays off
 *
 *   Base URL:       ORQ_BASE_URL env var, default https://my.orq.ai
 *   OTLP endpoint:  ORQ_OTLP_ENDPOINT env var, else null (otlp.js derives it)
 *
 * An empty string counts as unset: Claude Code exports an option the user left
 * blank as "", and a shell may export `VAR=`.
 */

import { client } from "./client.js";

function fromEnv(name) {
  const value = process.env[name];
  return typeof value === "string" && value !== "" ? value : null;
}

export function getApiKey() {
  return client.apiKey();
}

/**
 * Explicit OTLP ingest URL, for hosts where the my. -> api. subdomain swap in
 * otlp.js does not serve OTLP (my.staging.orq.ai swaps to a host that answers
 * with a Cloudflare 526). Production needs nothing here.
 * OTEL_EXPORTER_OTLP_ENDPOINT, handled in otlp.js, still wins over this for a
 * client that honours it.
 */
export function getOtlpEndpoint() {
  return fromEnv("ORQ_OTLP_ENDPOINT");
}

export function getBaseUrl() {
  return fromEnv("ORQ_BASE_URL") || "https://my.orq.ai";
}

export function getActiveProfile() {
  return fromEnv("ORQ_ACTIVE_PROFILE") || "";
}
