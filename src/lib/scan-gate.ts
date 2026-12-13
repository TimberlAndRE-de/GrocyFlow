/** Decode observations, never a timer-only cooldown. Only accepted detections latch. */
export class ScanGate {
  private visible = new Map<string, { absent: number | null }>();
  observe(code: string | null, at: number, accepting: boolean): boolean {
    for (const [key, state] of this.visible) {
      if (key === code) state.absent = null;
      else {
        state.absent ??= at;
        if (at - state.absent >= 350) this.visible.delete(key);
      }
    }
    if (!code || !accepting || this.visible.has(code)) return false;
    this.visible.set(code, { absent: null });
    return true;
  }
}
