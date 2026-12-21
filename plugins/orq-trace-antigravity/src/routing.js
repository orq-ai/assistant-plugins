import { isFactsMode } from "./mode.js";
import { jobBilling } from "./subscription.js";

// The worker is shared by every agy process, so a job carries how its own
// session was launched instead of the worker reading its spawner's env.
// ORQ_ANTIGRAVITY_THREAD_ID is set only by `orq launch antigravity`:
// ORQ_THREAD_ID and AGY_LLM_GATEWAY_URL can both be inherited from elsewhere.
// Start and resume jobs also carry how the session is billed, for their fact.
export function jobRouting(type) {
  const thread = process.env.ORQ_ANTIGRAVITY_THREAD_ID?.trim();
  const routing = { launchThreadId: thread || null, factsMode: isFactsMode() };
  return type === "start" || type === "resume" ? { ...routing, billing: jobBilling() } : routing;
}
