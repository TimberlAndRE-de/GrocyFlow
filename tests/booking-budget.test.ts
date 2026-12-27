import { describe, expect, it } from 'vitest';
import { bookingWithinBudget } from './standalone/booking-budget.mts';
describe('owner booking budget, 2026-12-27', () => {
  it('includes the exact 500 ms boundary without pre-rounding', () => {
    expect(bookingWithinBudget(500)).toBe(true);
    expect(bookingWithinBudget(500.0001)).toBe(false);
  });
  it('rejects invalid timings', () => {
    for (const value of [-1, Number.NaN, Infinity])
      expect(bookingWithinBudget(value)).toBe(false);
  });
});
