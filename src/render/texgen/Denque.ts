/** Minimal double-ended queue with the subset of the `denque` API used by the image caches. */
export class Denque<T> {
  private items: T[] = [];
  get length() { return this.items.length; }
  unshift(v: T) { this.items.unshift(v); }
  pop(): T | undefined { return this.items.pop(); }
  peekAt(i: number): T | undefined { return this.items[i]; }
  removeOne(i: number) { this.items.splice(i, 1); }
}
