import type { CopperLayer } from './board';
import { capsulePolygon, TESSELLATION_TOLERANCE_NM } from './contours';
import type { PolygonRegion } from './contours';
import type { BoardDrill, CopperFeature } from './copper';
import {
  isBoardPoint,
  pointInPolygon,
  samePoint,
  segmentsMeet,
} from './geometry';
import type { BoardPoint } from './geometry';
import type { PolygonKernel } from './polygonKernel';
import { bounds, near, segmentDistanceNm } from './regionDistances';

type Side = CopperLayer['id'];
export type RouteBend = 'straight-first' | 'diagonal-first';

export function manualRouteLeg(from: BoardPoint, to: BoardPoint, bend: RouteBend): BoardPoint[] {
  if (samePoint(from, to)) return [];
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (!dx || !dy || Math.abs(dx) === Math.abs(dy)) return [to];
  const diagonal = Math.min(Math.abs(dx), Math.abs(dy));
  const origin = bend === 'diagonal-first' ? from : to;
  const direction = bend === 'diagonal-first' ? 1 : -1;
  return [{
    x: origin.x + direction * Math.sign(dx) * diagonal,
    y: origin.y + direction * Math.sign(dy) * diagonal,
  }, to];
}

interface LayerPoint {
  readonly position: BoardPoint;
  readonly layer: Side;
}

export interface RouteRules {
  readonly minWidthNm: number;
  readonly preferredWidthNm?: number;
  readonly maxWidthNm?: number;
  readonly clearanceNm: number;
  readonly edgeClearanceNm: number;
  readonly minViaAnnulusNm: number;
}

export function trackWidthViolation(widthNm: number, rules: RouteRules) {
  if (!Number.isSafeInteger(widthNm) || widthNm < rules.minWidthNm)
    return { code: 'track-width', requiredNm: rules.minWidthNm, message: 'Track is narrower than the board minimum.' };
  if (rules.maxWidthNm !== undefined && widthNm > rules.maxWidthNm)
    return { code: 'track-width-maximum', requiredNm: rules.maxWidthNm, message: 'Track is wider than the board maximum.' };
}

export interface RouteRequest {
  readonly id: string;
  readonly netId: string;
  readonly start: LayerPoint;
  readonly goal: LayerPoint;
  readonly profile: PolygonRegion;
  readonly layers: readonly Side[];
  readonly obstacles: readonly CopperFeature[];
  readonly straightTrackObstacles?: readonly StraightTrackObstacle[];
  readonly clearanceFor?: (feature: CopperFeature) => number;
  readonly keepouts?: readonly { side: Side; copper: PolygonRegion }[];
  readonly drills: readonly BoardDrill[];
  readonly widthNm: number;
  readonly gridNm: number;
  readonly viaDiameterNm: number;
  readonly viaDrillNm: number;
  readonly rules: RouteRules;
  readonly maxVisits?: number;
  readonly signal?: AbortSignal;
  /** Anchor the grid at the exact source and check short exits to the exact goal. */
  readonly exactEndpoints?: boolean;
  readonly changeLayer?: (position: BoardPoint) => 'existing' | 'via' | false;
}

interface StraightTrackObstacle {
  readonly layerId: Side;
  readonly start: BoardPoint;
  readonly end: BoardPoint;
  readonly widthNm: number;
  readonly clearanceNm: number;
}

function segmentBounds(a: BoardPoint, b: BoardPoint) {
  return { minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y),
    maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) };
}

interface SearchNode extends LayerPoint {
  cost: number;
  priority: number;
  parent?: SearchNode;
}

interface RouteResult {
  status: 'routed' | 'blocked' | 'budget' | 'cancelled';
  visited: number;
  tracks: CopperFeature[];
  vias: CopperFeature[];
  drills: BoardDrill[];
  path?: readonly LayerPoint[];
}

const directions = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, 1],
  [-1, 1],
  [-1, -1],
  [1, -1],
];
const sideFeature = (
  id: string,
  node: LayerPoint,
  end: BoardPoint,
  width: number,
  netId: string,
  kind: 'track' | 'pad',
): CopperFeature => ({
  id,
  kind,
  netId,
  layerId: node.layer,
  region: { outer: capsulePolygon(node.position, end, width), holes: [] },
});

function alongBoundary(
  a: BoardPoint,
  b: BoardPoint,
  region: PolygonRegion,
): boolean {
  return [region.outer, ...region.holes].some((polygon) =>
    polygon.some((start, i) =>
      segmentsMeet(a, b, start, polygon[(i + 1) % polygon.length]),
    ),
  );
}

function inside(point: BoardPoint, region: PolygonRegion): boolean {
  return (
    pointInPolygon(point, region.outer) === 'inside' &&
    region.holes.every((hole) => pointInPolygon(point, hole) === 'outside')
  );
}

function hits(a: BoardPoint, b: BoardPoint, region: PolygonRegion): boolean {
  return inside(a, region) || alongBoundary(a, b, region);
}

function add(queue: SearchNode[], node: SearchNode): void {
  let index = queue.length;
  queue.push(node);
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    if (queue[parent].priority <= node.priority) break;
    queue[index] = queue[parent];
    index = parent;
  }
  queue[index] = node;
}

function take(queue: SearchNode[]): SearchNode {
  const node = queue[0];
  const last = queue.pop();
  if (!queue.length) return node;
  let index = 0;
  for (;;) {
    const left = index * 2 + 1;
    if (left >= queue.length) break;
    const right = left + 1;
    const child =
      right < queue.length && queue[right].priority < queue[left].priority
        ? right
        : left;
    if (queue[child].priority >= last.priority) break;
    queue[index] = queue[child];
    index = child;
  }
  queue[index] = last;
  return node;
}

function expandRoutingObstacles(
  kernel: PolygonKernel,
  regions: readonly PolygonRegion[],
  deltaNm: number,
) {
  // A route is blocked by any expanded obstacle. Keeping batches separate avoids
  // a board-wide offset, with room for the extra vertices added by round joins.
  const vertexBudget = 20_000;
  const expanded: PolygonRegion[] = [];
  let batch: PolygonRegion[] = [];
  let vertices = 0;
  for (const region of regions) {
    const count = region.outer.length +
      region.holes.reduce((total, hole) => total + hole.length, 0);
    if (batch.length && vertices + count > vertexBudget) {
      expanded.push(...kernel.offset(batch, deltaNm));
      batch = [];
      vertices = 0;
    }
    batch.push(region);
    vertices += count;
  }
  if (batch.length) expanded.push(...kernel.offset(batch, deltaNm));
  return expanded;
}

export function prepareCentrelineClearance(
  kernel: PolygonKernel,
  {
    profile,
    rules,
    layers,
    netId,
    obstacles,
    straightTrackObstacles = [],
    clearanceFor = () => rules.clearanceNm,
    drills,
    keepouts = [],
  }: Pick<
    RouteRequest,
    'profile' | 'rules' | 'layers' | 'netId' | 'obstacles' | 'straightTrackObstacles' | 'drills' | 'keepouts' | 'clearanceFor'
  >,
  radius: number,
) {
  const marginNm = 2 * TESSELLATION_TOLERANCE_NM;
  const foreign = obstacles.filter((obstacle) => obstacle.netId !== netId);
  const allDrills = drills.map(
    (drill): PolygonRegion => ({
      outer: capsulePolygon(drill.start, drill.end, drill.widthNm),
      holes: [],
    }),
  );

  const area = kernel.offset(
    [profile],
    -(radius + rules.edgeClearanceNm + marginNm),
  );
  const holes = expandRoutingObstacles(kernel, allDrills, radius + rules.clearanceNm + marginNm);
  function expandedCopper(layer: Side) {
    const groups = new Map<number, PolygonRegion[]>();
    for (const feature of foreign) {
      if (feature.layerId !== layer) continue;
      const clearance = clearanceFor(feature);
      const regions = groups.get(clearance) ?? [];
      regions.push(feature.region);
      groups.set(clearance, regions);
    }
    return [...groups].flatMap(([clearance, regions]) =>
      expandRoutingObstacles(kernel, regions, radius + clearance + marginNm));
  }
  const keepoutCounts = new Map<Side, number>();
  const byLayer = new Map(layers.map((layer) => {
    const regions = expandRoutingObstacles(
      kernel,
      keepouts.filter(({ side }) => side === layer).map(({ copper }) => copper),
      radius + marginNm,
    );
    keepoutCounts.set(layer, regions.length);
    return [layer, [...regions, ...expandedCopper(layer)]];
  }));
  const withBounds = (regions: readonly PolygonRegion[]) =>
    regions.map((region) => ({ region, box: bounds(region) }));
  const straightTracksByLayer = new Map(layers.map((layer) => [layer,
    straightTrackObstacles.filter(({ layerId }) => layerId === layer)
      .map(({ start, end, widthNm, clearanceNm }) => ({
        start, end, box: segmentBounds(start, end),
        distanceNm: radius + widthNm / 2 + clearanceNm + marginNm,
        copperOffsetNm: radius + widthNm / 2,
        clearanceNm,
      })),
  ]));
  return {
    area,
    holes: withBounds(holes),
    keepoutCounts,
    straightTracksByLayer,
    byLayer: new Map([...byLayer].map(([layer, regions]) => [layer, withBounds(regions)])),
  };
}

type CentrelineBlock =
  | { kind: 'layer' | 'edge' | 'drill' | 'copper' | 'region' }
  | { kind: 'track'; gapNm: number; requiredNm: number };

export function centrelineBlock(
  { area, holes, byLayer, keepoutCounts, straightTracksByLayer }: ReturnType<typeof prepareCentrelineClearance>,
  a: BoardPoint,
  b: BoardPoint,
  layer: Side,
): CentrelineBlock | undefined {
  const obstacles = byLayer.get(layer);
  const box = segmentBounds(a, b);
  const blocked = (item: (typeof holes)[number]) =>
    near(box, item.box, 0) && hits(a, b, item.region);
  if (!obstacles) return { kind: 'layer' };
  if (!area.some(
    (region) => inside(a, region) && inside(b, region) && !alongBoundary(a, b, region),
  )) return { kind: 'edge' };
  if (holes.some(blocked)) return { kind: 'drill' };
  const obstacle = obstacles.findIndex(blocked);
  if (obstacle >= 0) return { kind: obstacle < (keepoutCounts?.get(layer) ?? 0) ? 'region' : 'copper' };
  for (const track of straightTracksByLayer.get(layer) ?? []) {
    if (!near(box, track.box, track.distanceNm)) continue;
    const distance = segmentDistanceNm(a, b, track.start, track.end);
    if (distance <= track.distanceNm) return {
      kind: 'track',
      gapNm: Math.max(0, Math.round(distance - track.copperOffsetNm)),
      requiredNm: track.clearanceNm,
    };
  }
}

export function isCentrelineClear(
  geometry: ReturnType<typeof prepareCentrelineClearance>,
  a: BoardPoint,
  b: BoardPoint,
  layer: Side,
): boolean {
  return centrelineBlock(geometry, a, b, layer) === undefined;
}

export function centrelineClearance(
  kernel: PolygonKernel,
  request: Parameters<typeof prepareCentrelineClearance>[1],
  radius: number,
) {
  const geometry = prepareCentrelineClearance(kernel, request, radius);
  return (a: BoardPoint, b: BoardPoint, layer: Side) =>
    isCentrelineClear(geometry, a, b, layer);
}

/** Bounded H/V/45° grid search with explicit through-via transitions. */
export function routeBoard(
  kernel: PolygonKernel,
  request: RouteRequest,
): RouteResult {
  const {
    id,
    start,
    goal,
    profile,
    rules,
    layers,
    gridNm,
    widthNm,
    viaDiameterNm,
    viaDrillNm,
    netId,
    signal,
  } = request;
  const maxVisits = request.maxVisits ?? 10_000;
  const dimensions = [
    gridNm,
    widthNm,
    viaDiameterNm,
    viaDrillNm,
    rules.minWidthNm,
    rules.clearanceNm,
    rules.edgeClearanceNm,
    rules.minViaAnnulusNm,
  ];
  if (
    !id ||
    id.includes('/') ||
    !netId ||
    !isBoardPoint(start.position) ||
    !isBoardPoint(goal.position) ||
    !layers.includes(start.layer) ||
    !layers.includes(goal.layer) ||
    layers.length > 2 ||
    new Set(layers).size !== layers.length ||
    layers.some((side) => side !== 'top' && side !== 'bottom') ||
    !dimensions.every(
      (value) =>
        Number.isSafeInteger(value) && value >= 0 && value <= 500_000_000,
    ) ||
    gridNm < 2 ||
    (widthNm < 2 || trackWidthViolation(widthNm, rules)) ||
    viaDrillNm < 2 ||
    viaDiameterNm < viaDrillNm + 2 * Math.max(1, rules.minViaAnnulusNm) ||
    (!request.exactEndpoints && ((goal.position.x - start.position.x) % gridNm ||
      (goal.position.y - start.position.y) % gridNm)) ||
    !Number.isSafeInteger(maxVisits) ||
    maxVisits < 1 ||
    maxVisits > 100_000
  )
    throw new Error('Invalid routing grid, endpoint, stack or dimensions.');
  const empty = (
    status: 'blocked' | 'budget' | 'cancelled',
    visited = 0,
  ): RouteResult => ({ status, visited, tracks: [], vias: [], drills: [] });
  if (signal?.aborted) return empty('cancelled');

  const prepare = (radius: number) =>
    centrelineClearance(kernel, request, radius);
  const clear = prepare(Math.ceil(widthNm / 2));
  const viaClear = !request.changeLayer && layers.length === 2 ? prepare(Math.ceil(viaDiameterNm / 2)) : null;
  const changeLayer = request.changeLayer ?? ((point: BoardPoint) =>
    viaClear && layers.every(layer => viaClear(point, point, layer)) ? 'via' : false);
  if (
    !clear(start.position, start.position, start.layer) ||
    !clear(goal.position, goal.position, goal.layer)
  )
    return empty('blocked');

  const queue: SearchNode[] = [];
  const best = new Map<string, number>();
  const key = ({ position, layer }: LayerPoint) =>
    `${position.x},${position.y}:${layer}`;
  const viaCost = (request.exactEndpoints ? 12 : 4) * gridNm;
  function legCost(node: SearchNode, to: BoardPoint) {
    const dx = to.x - node.position.x, dy = to.y - node.position.y;
    const previous = node.parent;
    const turn = request.exactEndpoints && previous?.layer === node.layer &&
      (Math.sign(node.position.x - previous.position.x) !== Math.sign(dx) ||
       Math.sign(node.position.y - previous.position.y) !== Math.sign(dy));
    return node.cost + Math.hypot(dx, dy) + (turn ? gridNm : 0);
  }
  const offer = (point: LayerPoint, cost: number, parent?: SearchNode) => {
    const id = key(point);
    if (cost >= (best.get(id) ?? Infinity)) return;
    best.set(id, cost);
    const distance = Math.hypot(
      point.position.x - goal.position.x,
      point.position.y - goal.position.y,
    );
    add(queue, {
      ...point,
      cost,
      priority: cost + distance + (point.layer === goal.layer ? 0 : viaCost),
      parent,
    });
  };
  offer(start, 0);
  let visited = 0;
  while (queue.length) {
    if (signal?.aborted) return empty('cancelled', visited);
    const node = take(queue);
    if (node.cost !== best.get(key(node))) continue;
    if (visited === maxVisits) return empty('budget', visited);
    visited++;
    if (samePoint(node.position, goal.position) && node.layer === goal.layer) {
      const path: SearchNode[] = [];
      for (let step = node; step; step = step.parent) path.push(step);
      path.reverse();
      const tracks: CopperFeature[] = [],
        vias: CopperFeature[] = [],
        drills: BoardDrill[] = [];
      let begin = path[0];
      for (let i = 1; i < path.length; i++) {
        const before = path[i - 1];
        const after = path[i];
        if (after.layer !== before.layer) {
          if (begin !== before)
            tracks.push(
              sideFeature(
                `${id}-track-${i}`,
                begin,
                before.position,
                widthNm,
                netId,
                'track',
              ),
            );
          begin = after;
          if (changeLayer(after.position) === 'existing') continue;
          for (const layer of layers)
            vias.push(
              sideFeature(
                `${id}-via-${i}-${layer}`,
                { position: after.position, layer },
                after.position,
                viaDiameterNm,
                netId,
                'pad',
              ),
            );
          drills.push({
            id: `${id}-via-${i}`,
            start: after.position,
            end: after.position,
            widthNm: viaDrillNm,
            plated: true,
          });
          continue;
        }
        const next = path[i + 1];
        if (
          !next ||
          next.layer !== after.layer ||
          next.position.x - after.position.x !==
            after.position.x - before.position.x ||
          next.position.y - after.position.y !==
            after.position.y - before.position.y
        ) {
          tracks.push(
            sideFeature(
              `${id}-track-${i}`,
              begin,
              after.position,
              widthNm,
              netId,
              'track',
            ),
          );
          begin = after;
        }
      }
      return { status: 'routed', visited, tracks, vias, drills,
        path: path.map(({ position, layer }) => ({ position, layer })) };
    }
    // Regular neighbours stay on the source grid. A checked one- or two-segment
    // exit reaches a destination with an arbitrary nanometre offset.
    if (request.exactEndpoints && node.layer === goal.layer &&
        Math.max(Math.abs(node.position.x - goal.position.x), Math.abs(node.position.y - goal.position.y)) <= 2 * gridNm) {
      for (const bend of ['straight-first', 'diagonal-first'] as const) {
        let from = node;
        for (const position of manualRouteLeg(node.position, goal.position, bend)) {
          if (!clear(from.position, position, node.layer)) break;
          const cost = legCost(from, position);
          if (samePoint(position, goal.position)) offer(goal, cost, from);
          else from = { position, layer: node.layer, cost, priority: cost, parent: from };
        }
      }
    }
    for (const [dx, dy] of directions) {
      const position = {
        x: node.position.x + dx * gridNm,
        y: node.position.y + dy * gridNm,
      };
      if (
        isBoardPoint(position) &&
        clear(node.position, position, node.layer)
      ) {
        offer(
          { position, layer: node.layer },
          legCost(node, position),
          node,
        );
      }
    }
    const transition = layers.length === 2 && changeLayer(node.position);
    if (transition) {
      offer(
        {
          position: node.position,
          layer: layers.find((layer) => layer !== node.layer),
        },
        node.cost + (transition === 'existing' ? gridNm : viaCost),
        node,
      );
    }
  }
  return empty('blocked', visited);
}
