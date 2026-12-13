export type ScanFeedbackKind = 'detected' | 'success' | 'unknown' | 'error';
/** Optional audio only. Confirmation audio is invoked exclusively after persistence. */
export function playScanTone(
  audio: AudioContext | undefined,
  kind: ScanFeedbackKind,
) {
  try {
    if (!audio || audio.state !== 'running' || kind === 'detected') return;
    const pulses = kind === 'success' ? [0, 0.14] : [0];
    for (const offset of pulses) {
      const start = audio.currentTime + offset,
        end = start + (kind === 'success' ? 0.085 : 0.24);
      const oscillator = audio.createOscillator(),
        gain = audio.createGain();
      oscillator.connect(gain);
      gain.connect(audio.destination);
      oscillator.frequency.value =
        kind === 'success' ? 1450 : kind === 'unknown' ? 660 : 200;
      gain.gain.setValueAtTime(0.18, start);
      gain.gain.exponentialRampToValueAtTime(0.001, end);
      oscillator.start(start);
      oscillator.stop(end + 0.01);
    }
  } catch {
    /* Missing/blocked audio must never affect booking or visual feedback. */
  }
}
