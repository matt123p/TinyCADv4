import type { BoardDocument } from './board';
import type { BoardPoint } from './geometry';
import { boardCopperGeometry } from './boardCopperGeometry';
import { boardRuleResolver } from './boardRules';

// This handle is only for simple rectangles. Preserve cutouts and authored profiles.
export function boardRectangle(board: BoardDocument) {
  const points = board.outline;
  if (points?.length !== 4) return;
  const xs = points.map(p => p.x);
  const ys = points.map(p => p.y);
  if (new Set(xs).size !== 2 || new Set(ys).size !== 2 ||
    points.some((p, i) => p.x !== xs[(i + 1) % 4] && p.y !== ys[(i + 1) % 4])) return;
  const left = Math.min(...xs), top = Math.max(...ys);
  const right = Math.max(...xs), bottom = Math.min(...ys);
  return { left, right, top, bottom, width: right - left, height: top - bottom };
}

export function resizeBoardRectangle(board: BoardDocument, corner: BoardPoint) {
  const previous = boardRectangle(board);
  if (!previous || corner.x <= previous.left || corner.y >= previous.top)
    throw new Error('Drag the handle below and to the right of the fixed corner.');
  const geometry = boardCopperGeometry(board, { includeApertures: false });
  const rules = boardRuleResolver(board);
  function guard(point: BoardPoint, gap: number, object: string) {
    if ((corner.x < previous.right && point.x + gap > corner.x) ||
        (corner.y > previous.bottom && point.y - gap < corner.y))
      throw new Error('Move ' + object + ' away from this edge before resizing.');
  }
  for (const component of board.footprints ?? [])
    guard(component.positionNm, 1, board.components?.find(c => c.id === component.componentId)?.reference ?? 'the footprint');
  for (const feature of geometry.features)
    for (const point of feature.region.outer)
      guard(point, rules.net(feature.netId).edgeClearanceNm, 'the ' + feature.kind);
  for (const drill of geometry.drills) {
    const gap = Math.ceil(drill.widthNm / 2) + (board.mechanicalHoles?.find(h => h.id === drill.id)?.clearanceNm ?? 0);
    guard(drill.start, gap, 'the hole or slot');
    guard(drill.end, gap, 'the hole or slot');
  }
  for (const region of [...board.zones ?? [], ...board.routingRegions ?? [], ...board.placementAreas ?? []])
    for (const point of region.outline) guard(point, 0, 'the zone or region');
  return board.outline.map(p => ({
    x: p.x === previous.right ? corner.x : p.x,
    y: p.y === previous.bottom ? corner.y : p.y,
  }));
}
