/** Source rectangle corresponding exactly to the centered visible cover preview. */
export function cameraCrop(
  sourceWidth: number,
  sourceHeight: number,
  width: number,
  height: number,
) {
  if (
    [sourceWidth, sourceHeight, width, height].some(
      (n) => !Number.isFinite(n) || n <= 0,
    )
  )
    return null;
  const scale = Math.max(width / sourceWidth, height / sourceHeight);
  const visibleWidth = width / scale,
    visibleHeight = height / scale;
  return {
    x: (sourceWidth - visibleWidth) / 2 + visibleWidth * 0.15,
    y: (sourceHeight - visibleHeight) / 2 + visibleHeight * 0.3,
    width: visibleWidth * 0.7,
    height: visibleHeight * 0.4,
  };
}
