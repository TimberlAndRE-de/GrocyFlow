import { describe, it, expect, vi } from 'vitest';
import { playScanTone } from '../src/lib/scanner-feedback';
function audio() {
  const oscillators: Array<{
    frequency: { value: number };
    connect: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  }> = [];
  const context = {
    state: 'running',
    currentTime: 3,
    destination: {},
    createGain: () => ({
      connect: vi.fn(),
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
    }),
    createOscillator: () => {
      const o = {
        frequency: { value: 0 },
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      oscillators.push(o);
      return o;
    },
  };
  return { context: context as unknown as AudioContext, oscillators };
}
describe('optional scanner sound', () => {
  it('uses a short distinct double beep for confirmed persistence', () => {
    const a = audio();
    playScanTone(a.context, 'success');
    expect(a.oscillators).toHaveLength(2);
    expect(a.oscillators[0].start).toHaveBeenCalledWith(3);
    expect(a.oscillators[1].start).toHaveBeenCalledWith(3.14);
  });
  it('does not signal a successful booking on mere recognition', () => {
    const a = audio();
    playScanTone(a.context, 'detected');
    expect(a.oscillators).toHaveLength(0);
  });
  it('distinguishes unknown and error signals', () => {
    const a = audio();
    playScanTone(a.context, 'unknown');
    playScanTone(a.context, 'error');
    expect(a.oscillators.map((o) => o.frequency.value)).toEqual([660, 200]);
  });
  it('missing, blocked and throwing audio cannot break booking', () => {
    expect(() => playScanTone(undefined, 'success')).not.toThrow();
    expect(() =>
      playScanTone({ state: 'suspended' } as AudioContext, 'success'),
    ).not.toThrow();
    expect(() =>
      playScanTone(
        {
          state: 'running',
          createOscillator: () => {
            throw Error('blocked');
          },
        } as unknown as AudioContext,
        'success',
      ),
    ).not.toThrow();
  });
});
