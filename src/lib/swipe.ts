export interface Gesture {
  x: number;
  y: number;
  at: number;
  width: number;
  vertical: boolean;
}
export function beginGesture(
  x: number,
  y: number,
  width: number,
  at: number,
  blocked: boolean,
  interactive: boolean,
): Gesture | null {
  return blocked || interactive || x < 24 || x > width - 24
    ? null
    : { x, y, width, at, vertical: false };
}
export function moveGesture(g: Gesture, x: number, y: number) {
  if (Math.abs(y - g.y) > 12 && Math.abs(y - g.y) > Math.abs(x - g.x))
    g.vertical = true;
}
export function endGesture(
  g: Gesture | null,
  x: number,
  y: number,
  at: number,
  blocked: boolean,
): 'left' | 'right' | null {
  if (!g || blocked || g.vertical || at - g.at > 800) return null;
  const dx = x - g.x,
    dy = y - g.y;
  return Math.abs(dx) >= 64 &&
    Math.abs(dy) <= 48 &&
    Math.abs(dx) > Math.abs(dy) * 1.6
    ? dx < 0
      ? 'left'
      : 'right'
    : null;
}
