// Owner decision 2026-12-27. Stress latency is reported separately.
export const bookingLimitMs = 500;
export function bookingWithinBudget(p95: number) {
  return Number.isFinite(p95) && p95 >= 0 && p95 <= bookingLimitMs;
}
