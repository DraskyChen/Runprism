// Includes retained span snapshots, serialized payloads and pending text uploads.
let maxBytes = Infinity;
let used = 0;
export function configureMemoryBudget(limit = Infinity): void {
  maxBytes = limit;
}
export function reserveMemory(bytes: number): boolean {
  if (used + bytes > maxBytes) return false;
  used += bytes;
  return true;
}
export function releaseMemory(bytes: number): void {
  used = Math.max(0, used - bytes);
}
