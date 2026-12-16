/** Global cooldown AND observed absence. Synchronous latching precedes callbacks. */
export class ScanGate {
  private visible = new Map<string, { absent: number | null }>();
  private until = 0;
  private accepting = true;
  cooldown(at: number) {
    this.until = Math.max(this.until, at + 2000);
  }
  updateAccepting(value: boolean, at: number) {
    if (value && !this.accepting) this.cooldown(at);
    this.accepting = value;
  }
  remaining(at: number) {
    return Math.max(0, this.until - at);
  }
  observe(code: string | null, at: number, accepting: boolean): boolean {
    this.updateAccepting(accepting, at);
    for (const [key, state] of this.visible) {
      if (key === code) state.absent = null;
      else {
        state.absent ??= at;
        if (at - state.absent >= 350) this.visible.delete(key);
      }
    }
    if (!code || !accepting || at < this.until || this.visible.has(code))
      return false;
    this.cooldown(at);
    this.visible.set(code, { absent: null });
    return true;
  }
}
