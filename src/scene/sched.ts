/**
 * Cooperative time slicing for main-thread work that can be spread over several tasks (map-square meshing, texture generation).
 * `await slice()` returns immediately while the current task is younger than the budget; otherwise it yields to the event loop
 * (a MessageChannel task, so no 4 ms timer clamp) and the browser can render a frame / handle input in between.
 */
const BUDGET_MS = 5;
let sliceStart = performance.now();
const channel = typeof MessageChannel !== 'undefined' ? new MessageChannel() : undefined;
const waiting: (() => void)[] = [];
if (channel) channel.port1.onmessage = () => { const r = waiting.shift(); if (r) r(); };

export function macrotask(): Promise<void> {
  return new Promise<void>(resolve => { if (channel) { waiting.push(resolve); channel.port2.postMessage(0); } else setTimeout(resolve, 0); });
}
/** Yields when the running task has used its budget. Cheap (one clock read) otherwise. */
export async function slice(budgetMs = BUDGET_MS): Promise<void> {
  if (performance.now() - sliceStart < budgetMs) return;
  await macrotask();
  sliceStart = performance.now();
}
/** Marks the start of a fresh task for callers that begin work outside `slice` (network callbacks etc.). */
export function sliceReset() { sliceStart = performance.now(); }
