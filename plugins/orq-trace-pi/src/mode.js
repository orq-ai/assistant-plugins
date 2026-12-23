export function isFactsMode() {
  return (process.env.ORQ_TRACE_MODE || "").trim().toLowerCase() === "facts";
}
