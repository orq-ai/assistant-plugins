import { isFactsMode } from "./mode.js";

// The worker is shared by every agy process, so a job carries how its own
// session was launched instead of the worker reading its spawner's env.
export function jobRouting() {
  const thread = process.env.ORQ_THREAD_ID?.trim();
  const routed = Boolean(thread && process.env.AGY_LLM_GATEWAY_URL?.trim());
  return { launchThreadId: routed ? thread : null, factsMode: isFactsMode() };
}
