import { describe, it, expect } from 'vitest';
import { ScanGate } from '../src/lib/scan-gate';
describe('continuous checkout observations', () => {
  it('books a continuously visible code only once, regardless of elapsed time', () => {
    const gate = new ScanGate();
    expect(gate.observe('one', 0, true)).toBe(true);
    for (let t = 100; t < 10000; t += 100)
      expect(gate.observe('one', t, true)).toBe(false);
  });
  it('rearms five intentional identical scans after observed absence', () => {
    const gate = new ScanGate();
    for (let i = 0; i < 5; i++) {
      const t = i * 600;
      expect(gate.observe('one', t, true)).toBe(true);
      gate.observe(null, t + 100, true);
      gate.observe(null, t + 450, true);
    }
  });
  it('accepts a different barcode immediately without a global cooldown', () => {
    const gate = new ScanGate();
    expect(gate.observe('one', 0, true)).toBe(true);
    expect(gate.observe('two', 100, true)).toBe(true);
    expect(gate.observe('one', 200, true)).toBe(false);
  });
  it('does not silently accept or latch scans during backpressure', () => {
    const gate = new ScanGate();
    expect(gate.observe('two', 0, false)).toBe(false);
    expect(gate.observe('two', 100, true)).toBe(true);
  });
  it('brief decoding gaps cannot create duplicate bookings', () => {
    const gate = new ScanGate();
    gate.observe('one', 0, true);
    gate.observe(null, 100, true);
    expect(gate.observe('one', 300, true)).toBe(false);
  });
});
