import type { Coordinate, dsnPin, dsnSymbol } from '../model/dsnItem';
import { UtilityService } from '../util/utilityService';

export function symbolPinExit(symbol: dsnSymbol, at: Coordinate, pin: dsnPin,
  bounds: { x1: number; y1: number; x2: number; y2: number }): Coordinate {
  const inward = [[1, 0], [0, 1], [-1, 0], [0, -1]][pin.rotation & 3];
  const direction = UtilityService.rotateSymCordinate(symbol.rotation, [
    -inward[0] * Math.sign(symbol.scale_x), -inward[1] * Math.sign(symbol.scale_y),
  ]);
  if (pin.which !== 5 && pin.length > 0) return direction;
  const dx = at[0] - (bounds.x1 + bounds.x2) / 2;
  const dy = at[1] - (bounds.y1 + bounds.y2) / 2;
  const dot = dx * direction[0] + dy * direction[1];
  if (dot < 0) return [-direction[0] || 0, -direction[1] || 0];
  if (dot === 0 && (dx || dy))
    return Math.abs(dx) >= Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
  return direction;
}
