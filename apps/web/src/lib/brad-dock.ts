export const BRAD_ORB = 64;
export const BRAD_MARGIN = 12;
export const DRAG_THRESHOLD = 6;
let memoryPos: { x: number; y: number } | null = null;

export function clampBradPosition(
  x: number,
  y: number,
  vw: number,
  vh: number,
  size = BRAD_ORB,
  margin = BRAD_MARGIN,
) {
  const maxX = Math.max(margin, vw - size - margin);
  const maxY = Math.max(margin, vh - size - margin);
  return {
    x: Math.min(maxX, Math.max(margin, x)),
    y: Math.min(maxY, Math.max(margin, y)),
  };
}

export function defaultBradPosition(vw: number, vh: number) {
  return clampBradPosition(vw - BRAD_ORB - 16, vh - BRAD_ORB - 16, vw, vh);
}

export function panelPlacement(
  orb: { x: number; y: number },
  vw: number,
  vh: number,
  panelW: number,
  panelH: number,
) {
  let left = orb.x + BRAD_ORB - panelW;
  let top = orb.y - panelH - 12;
  if (top < BRAD_MARGIN) top = orb.y + BRAD_ORB + 12;
  left = Math.min(Math.max(BRAD_MARGIN, left), Math.max(BRAD_MARGIN, vw - panelW - BRAD_MARGIN));
  top = Math.min(Math.max(BRAD_MARGIN, top), Math.max(BRAD_MARGIN, vh - panelH - BRAD_MARGIN));
  return { left, top };
}

export function readBradPosition(vw: number, vh: number) {
  if (!memoryPos) return defaultBradPosition(vw, vh);
  return clampBradPosition(memoryPos.x, memoryPos.y, vw, vh);
}

export function saveBradPosition(pos: { x: number; y: number }) {
  memoryPos = pos;
}
