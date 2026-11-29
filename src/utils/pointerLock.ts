export interface ScaledPointerDelta {
  deltaX: number;
  deltaY: number;
  remX: number;
  remY: number;
}

/**
 * Scales pointer lock movement deltas from client CSS pixels to VM viewport pixels
 * while carrying forward sub-pixel remainders so slow mouse motion never stalls.
 */
export function scalePointerDelta(
  movementX: number,
  movementY: number,
  accumX: number,
  accumY: number,
  displayWidth: number,
  displayHeight: number,
  vmWidth: number,
  vmHeight: number
): ScaledPointerDelta {
  const scaleX = vmWidth / Math.max(1, displayWidth);
  const scaleY = vmHeight / Math.max(1, displayHeight);

  const totalX = accumX + (Number.isFinite(movementX) ? movementX : 0) * scaleX;
  const totalY = accumY + (Number.isFinite(movementY) ? movementY : 0) * scaleY;

  const deltaX = Math.trunc(totalX);
  const deltaY = Math.trunc(totalY);

  return {
    deltaX,
    deltaY,
    remX: totalX - deltaX,
    remY: totalY - deltaY,
  };
}

/**
 * Advances a virtual crosshair position inside the VM viewport bounds while keeping
 * relative deltas unbounded for 3D cameras and PointerLockControls.
 */
export function advanceVirtualCursor(
  cursor: { x: number; y: number },
  deltaX: number,
  deltaY: number,
  vmWidth: number,
  vmHeight: number
): { x: number; y: number } {
  const maxW = Math.max(1, vmWidth);
  const maxH = Math.max(1, vmHeight);
  return {
    x: Math.max(0, Math.min(maxW, Math.round(cursor.x + deltaX))),
    y: Math.max(0, Math.min(maxH, Math.round(cursor.y + deltaY))),
  };
}
