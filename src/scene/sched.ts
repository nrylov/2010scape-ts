/**
 * Cooperative time slicing for main-thread work that can be spread over several tasks (map-square meshing, texture generation).
 * `await slice()` returns immediately while the current task is younger than the budget; otherwise it yields to the event loop
 * (a MessageChannel task, so no 4 ms timer clamp) and the browser can render a frame / handle input in between.
 */
const BUDGET_MS = 5;
/** While the loading screen covers the 3D view, frames matter less than finishing the scene (the original client blocks entirely). */
export const LOADING_SLICE_MS = 24;
let budget = BUDGET_MS;
/** Default budget of `slice()` callers that pass none; no argument restores the normal 5 ms. */
export function setSliceBudget(ms = BUDGET_MS) { budget = ms; }
let sliceStart = performance.now();
const channel = typeof MessageChannel !== 'undefined' ? new MessageChannel() : undefined;
const waiting: (() => void)[] = [];
if (channel) channel.port1.onmessage = () => { const r = waiting.shift(); if (r) r(); };

export function macrotask(): Promise<void> {
  return new Promise<void>(resolve => { if (channel) { waiting.push(resolve); channel.port2.postMessage(0); } else setTimeout(resolve, 0); });
}
/** Yields when the running task has used its budget. Cheap (one clock read) otherwise. */
export async function slice(budgetMs = budget): Promise<void> {
  if (performance.now() - sliceStart < budgetMs) return;
  await macrotask();
  sliceStart = performance.now();
}
/**
 * For work that resumes from many promise continuations at once (hundreds of animated locs becoming ready together): `await slice()` there
 * checks the clock in every continuation before any of them has worked, so none yields. This returns nothing while the task is young - the
 * caller then works at once, with no await in between - and a promise for a fresh task when the budget is used up.
 */
export function turn(budgetMs = budget): Promise<void> | undefined {
  if (performance.now() - sliceStart < budgetMs) return undefined;
  return macrotask().then(() => { sliceStart = performance.now(); });
}
/** Marks the start of a fresh task for callers that begin work outside `slice` (network callbacks etc.). */
export function sliceReset() { sliceStart = performance.now(); }
