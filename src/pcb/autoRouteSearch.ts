import type { BoardDocument, CopperLayer } from './board';
import { validateBoard } from './board';
import { preferredTrackWidth, routeViaPresets } from './boardRules';
import { fabricationProfileFor } from './fabricationProfiles';
import type { BoardPoint } from './geometry';
import { samePoint } from './geometry';
import { existingLayerConnection, prepareManualRoute, routeClearance } from './manualBoardRouting';
import type { PolygonKernel } from './polygonKernel';
import { bounds, drillGapNm } from './regionDistances';
import { centrelineClearance, manualRouteLeg, routeBoard, trackWidthViolation } from './routing';

export interface AutoRouteSettings {
  layers?: readonly CopperLayer['id'][];
  allowVias?: boolean;
  widthNm?: number;
  maxVisits?: number;
}

export interface RouteContact {
  featureId: string;
  position: BoardPoint;
}

export function searchConnection(
  board: BoardDocument, kernel: PolygonKernel, netId: string,
  source: RouteContact, destination: RouteContact, settings: AutoRouteSettings = {},
) {
  validateBoard(board);
  const { existing, clearance, trackContext } = routeClearance(board, netId, kernel);
  const layers = settings.layers ?? clearance.layers;
  if (!layers.length || new Set(layers).size !== layers.length ||
      layers.some(layer => !clearance.layers.includes(layer)))
    throw new Error('Choose an available copper layer.');
  // Manual clearance omits track polygons when the faster segment checks suffice.
  function endpoint({ featureId, position }: RouteContact) {
    const land = existing.features.find(feature => feature.id === featureId);
    const track = board.tracks?.find(track => track.id === featureId);
    const layer = track?.layerId ?? land?.layerId;
    const valid = track ? track.netId === netId && !track.reviewRequired &&
        (samePoint(track.start, position) || samePoint(track.end, position)) :
      land?.netId === netId && land.anchor && samePoint(land.anchor, position);
    if (!netId || !valid || !layers.includes(layer))
      throw new Error('Choose two existing contacts on this net and the permitted layers.');
    return { position, layer };
  }
  const start = endpoint(source), goal = endpoint(destination);
  const rules = clearance.rules;
  const widthNm = settings.widthNm ?? preferredTrackWidth(rules, 500_000);
  const violation = trackWidthViolation(widthNm, rules);
  if (violation) throw new Error(violation.message);
  const via = routeViaPresets(board, rules).compact;
  const context = trackContext(widthNm);
  const commit = (path: readonly (typeof start)[], visited: number) => ({
    status: 'routed' as const, visited, path,
    ...prepareManualRoute(board, { netId, path, widthNm, ...via }, kernel),
  });
  if (start.layer === goal.layer) {
    const clear = centrelineClearance(kernel, context, Math.ceil(widthNm / 2));
    for (const bend of ['straight-first', 'diagonal-first'] as const) {
      const points = manualRouteLeg(start.position, goal.position, bend);
      if (points.length && points.every((point, i) => clear(i ? points[i - 1] : start.position, point, start.layer)))
        return commit([start, ...points.map(position => ({ position, layer: start.layer }))], 0);
    }
  }

  const process = fabricationProfileFor(board)?.limits;
  const vias = new Set(board.vias?.map(item => item.id));
  const viaClear = layers.length === 2 && settings.allowVias !== false &&
    centrelineClearance(kernel, clearance, Math.ceil(via.viaDiameterNm / 2));
  const plated = existing.features.filter(f => f.netId === netId && f.anchor && f.layerId === 'top')
    .map(f => bounds(f.region));
  function changeLayer(position: BoardPoint) {
    if (plated.some(b => b.minX <= position.x && position.x <= b.maxX && b.minY <= position.y && position.y <= b.maxY) &&
        existingLayerConnection(existing, position, netId, layers, kernel)) return 'existing' as const;
    if (!viaClear || !layers.every(layer => viaClear(position, position, layer))) return false;
    const drill = { id: '', start: position, end: position, widthNm: via.viaDrillNm, plated: true };
    if (process && existing.drills.some(other => drillGapNm(drill, other) <
      (vias.has(other.id) ? process.minViaGapNm : process.minHoleGapNm))) return false;
    return 'via' as const;
  }
  const result = routeBoard(kernel, {
    ...context, ...via, id: 'suggestion', start, goal, layers, widthNm,
    gridNm: 250_000, exactEndpoints: true, changeLayer, maxVisits: settings.maxVisits,
  });
  if (result.status !== 'routed') return { status: result.status, visited: result.visited };
  return commit(result.path, result.visited);
}
