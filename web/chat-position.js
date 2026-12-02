export function centered() {
  const width = Math.min(760, window.innerWidth - 20);
  const height = Math.min(690, window.innerHeight - 24);
  return {
    x: (window.innerWidth - width) / 2,
    y: (window.innerHeight - height) / 2,
    width,
    height,
  };
}

export function positionBox(
  box,
  direction,
  dx,
  dy,
  viewport = { width: window.innerWidth, height: window.innerHeight },
) {
  const minW = Math.min(350, viewport.width - 20);
  const minH = Math.min(380, viewport.height - 20);
  const clamp = (v, min, max) => Math.min(Math.max(v, min), Math.max(max, min));
  let { x, y, width, height } = box;
  width = clamp(width, minW, viewport.width - 12);
  height = clamp(height, minH, viewport.height - 12);
  x = clamp(x, 6, viewport.width - width - 6);
  y = clamp(y, 6, viewport.height - height - 6);
  if (direction === "move")
    return {
      x: clamp(x + dx, 6, viewport.width - width - 6),
      y: clamp(y + dy, 6, viewport.height - height - 6),
      width,
      height,
    };
  if (direction.includes("e"))
    width = clamp(width + dx, minW, viewport.width - x - 6);
  if (direction.includes("s"))
    height = clamp(height + dy, minH, viewport.height - y - 6);
  if (direction.includes("w")) {
    const right = x + width;
    x = clamp(x + dx, 6, right - minW);
    width = right - x;
  }
  if (direction.includes("n")) {
    const bottom = y + height;
    y = clamp(y + dy, 6, bottom - minH);
    height = bottom - y;
  }
  return { x, y, width, height };
}
