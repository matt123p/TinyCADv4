import { DocItemTypes as T, dsnSymbol, dsnWire } from '../model/dsnItem';
import { ComposeIsland, ComposeProblem } from './composeProblem';
import {
  bodyRect, clean, distance, expand, onSegment, pins, point, same,
  segmentIntersectsRect, segments, snap, symbolArtwork, texts,
} from './geometry';
import { Point, Rect } from './types';
import { ObstructedRouter, RouteEdge as Edge, visibilityRoute } from './visibilityRoute';

interface Port { at: Point; lead: Point }
interface Obstacle { bounds: Rect; contact?: Point }
const atEnd = (p: Point, edge: Edge) => same(p, edge.a) || same(p, edge.b);
const horizontal = ({ a, b }: Edge) => a[1] === b[1];

function wireContact(first: Edge, second: Edge, forbidCrossing = false, join?: Point) {
  if (horizontal(first) === horizontal(second)) {
    const axis = horizontal(first) ? 0 : 1;
    if (first.a[1 - axis] !== second.a[1 - axis]) return false;
    const start = Math.max(Math.min(first.a[axis], first.b[axis]), Math.min(second.a[axis], second.b[axis]));
    const end = Math.min(Math.max(first.a[axis], first.b[axis]), Math.max(second.a[axis], second.b[axis]));
    return start <= end && !(start === end && join && join[axis] === start &&
      join[1 - axis] === first.a[1 - axis]);
  }
  const [h, v] = horizontal(first) ? [first, second] : [second, first];
  const p: Point = [v.a[0], h.a[1]];
  if (!onSegment(p, h.a, h.b) || !onSegment(p, v.a, v.b)) return false;
  if (join && same(p, join)) return false;
  return forbidCrossing || atEnd(p, first) || atEnd(p, second);
}

function toEdges(path: Point[]): Edge[] {
  const simplified = clean(path);
  return simplified.slice(1).map((b, i) => ({ a: point(simplified[i]), b: point(b) }));
}

export function routeCompose(
  problem: ComposeProblem,
  placed: dsnSymbol[],
  islands: readonly ComposeIsland[],
  available: () => boolean,
  obstructed: ObstructedRouter = visibilityRoute,
) {
  const items = [...problem.fixed, ...placed];
  const hotspots: Point[] = [];
  const obstacles: Obstacle[] = [];
  const symbolPins = new Map<number, ReturnType<typeof pins>>();
  for (const item of items) {
    if (item.NodeName === T.Wire) continue;
    if (item.NodeName === T.Symbol) {
      const ports = pins(item);
      symbolPins.set(item._id, ports);
      hotspots.push(...ports.map(({ p }) => p));
      const { body, pinStems } = symbolArtwork(item);
      obstacles.push({ bounds: body }, ...pinStems.map(({ bounds }) => ({ bounds })));
    } else if (item.NodeName === T.NoConnect || item.NodeName === T.Power || item.NodeName === T.Label ||
        item.NodeName === T.Junction) {
      const contact = point(item.point);
      hotspots.push(contact);
      const bounds = bodyRect(item);
      if (bounds) obstacles.push({ bounds, contact });
    } else {
      const bounds = bodyRect(item);
      if (bounds) obstacles.push({ bounds });
    }
    obstacles.push(...texts(item).map((bounds) => ({
      bounds: expand(bounds, problem.grid / 4),
      contact: item.NodeName === T.Label || item.NodeName === T.Power ? point(item.point) : undefined,
    })));
  }
  if (problem.titleBlock)
    obstacles.push({ bounds: { x1: problem.page[0] - 420, y1: problem.page[1] - 182, x2: problem.page[0], y2: problem.page[1] } });
  const foreign = problem.fixed.flatMap((item) =>
    item.NodeName === T.Wire ? segments(item).map(({ a, b }) => ({ a: point(a), b: point(b) })) : [],
  );
  const all: { island: ComposeIsland; edges: Edge[]; dots: Point[] }[] = [];
  const width = problem.page[0], height = problem.page[1];
  const grid = problem.grid;

  for (const island of islands) {
    if (island.frozen) continue;
    if (!available()) return null;
    const sourcePorts = island.terminals.map((terminal): Port | null => {
      if (terminal.kind === 'point') {
        const [x, y] = terminal.point;
        const [dx, dy] = terminal.direction ?? [0, 0];
        return { at: terminal.point, lead: [x + dx * problem.pinLead, y + dy * problem.pinLead] };
      }
      const pin = symbolPins.get(terminal.id)?.find((p) => p.pinIndex === terminal.pinIndex);
      return pin ? { at: pin.p, lead: [
        pin.p[0] + pin.direction[0] * problem.pinLead,
        pin.p[1] + pin.direction[1] * problem.pinLead,
      ] } : null;
    });
    if (sourcePorts.some((p) => p === null)) return null;
    const minimumDegree = (at: Point) => island.junctionBranches?.get(at.join(',')) ?? 0;
    const ports = [...new Map(sourcePorts.map((p) => [p.at.join(','), p])).values()]
      .sort((a, b) => minimumDegree(b.at) - minimumDegree(a.at) || a.at[0] - b.at[0] || a.at[1] - b.at[1]);
    if (ports.length < 2) return null;
    const root = ports.shift();
    const tree: Edge[] = [];
    const attached = new Set<string>();
    const branchCount = (at: Point) => tree.filter((edge) => atEnd(at, edge)).length;
    const needsBranch = (at: Point) => {
      const minimum = minimumDegree(at);
      return Number(minimum > 0 && branchCount(at) < minimum);
    };

    while (ports.length) {
      if (!available()) return null;
      const goals = new Map<string, { port: Port; split?: Edge }>();
      const next = ports.shift();
      const addGoal = (at: Point, split?: Edge) => {
        if (attached.has(at.join(',')) && !needsBranch(at)) return;
        if (!goals.has(at.join(',')) && branchCount(at) < 3) goals.set(at.join(','), { port: { at, lead: at }, split });
      };
      if (!tree.length) goals.set(root.at.join(','), { port: root });
      for (const edge of tree) {
        addGoal(edge.a);
        addGoal(edge.b);
        const projected: Point = horizontal(edge) ? [next.lead[0], edge.a[1]] : [edge.a[0], next.lead[1]];
        if (!atEnd(projected, edge) && onSegment(projected, edge.a, edge.b))
          addGoal(projected, edge);
        const mid: Point = [snap((edge.a[0] + edge.b[0]) / 2, grid), snap((edge.a[1] + edge.b[1]) / 2, grid)];
        if (!atEnd(mid, edge) && onSegment(mid, edge.a, edge.b)) addGoal(mid, edge);
      }
      let best: { edges: Edge[]; cost: number; priority: number; split?: Edge; at: Point };
      const clear = (edge: Edge, target: Point, last: boolean) =>
        onSegment(edge.a, edge.a, edge.b) &&
        ![edge.a, edge.b].some(([x, y]) => x < 17 || y < 17 || x > width - 17 || y > height - 17) &&
        !tree.some((existing) => wireContact(edge, existing, true, last ? target : undefined)) &&
        !foreign.some((existing) => {
          const boundary = island.boundaries.find((at) => atEnd(at, edge) &&
            (same(at, next.at) || same(at, target)) && onSegment(at, existing.a, existing.b));
          return wireContact(edge, existing, false, boundary);
        }) &&
        !hotspots.some((p) => !same(p, next.at) && !same(p, target) && onSegment(p, edge.a, edge.b)) &&
        !obstacles.some(({ bounds, contact }) =>
          !(contact && atEnd(contact, edge) && (same(contact, next.at) || same(contact, target))) &&
          segmentIntersectsRect(edge.a, edge.b, expand(bounds, -0.05)),
        );
      const compare = (path: Point[], goal: { port: Port; split?: Edge }) => {
        const end = goal.port;
        const edges = toEdges([next.at, ...path, end.at]);
        if (!edges.length || distance(next.at, edges[0].b) < distance(next.at, next.lead)
            || distance(end.at, edges[edges.length - 1].a) < distance(end.at, end.lead)) return;
        if (!onSegment(next.lead, edges[0].a, edges[0].b) ||
            !onSegment(end.lead, edges[edges.length - 1].a, edges[edges.length - 1].b)) return;
        if (edges.some((edge, i) => !clear(edge, end.at, i === edges.length - 1) ||
          (i > 1 && edges.slice(0, i - 1).some((previous) => wireContact(edge, previous, true))))) return;
        const cost = edges.reduce((length, { a, b }) => length + distance(a, b), 0) + edges.length * grid * 2;
        const priority = needsBranch(end.at);
        if (!best || priority > best.priority || (priority === best.priority && cost < best.cost))
          best = { edges, cost, priority, split: goal.split, at: end.at };
      };
      const nearest = [...goals.values()].sort((a, b) =>
        needsBranch(b.port.at) - needsBranch(a.port.at) || distance(next.lead, a.port.lead) - distance(next.lead, b.port.lead),
      ).slice(0, 16);
      for (const goal of nearest) {
        const a = next.lead, b = goal.port.lead;
        compare([a, [b[0], a[1]], b], goal);
        compare([a, [a[0], b[1]], b], goal);
        for (const offset of [0, -1, 1, -2, 2, -4, 4]) {
          const x = snap((a[0] + b[0]) / 2, grid) + offset * grid;
          const y = snap((a[1] + b[1]) / 2, grid) + offset * grid;
          compare([a, [x, a[1]], [x, b[1]], b], goal);
          compare([a, [a[0], y], [b[0], y], b], goal);
        }
      }
      if (!best) {
        for (const goal of nearest.slice(0, 2)) {
          if (!available()) return null;
          const end = goal.port;
          const path = obstructed({
            start: next.lead, end: end.lead, page: problem.page, grid, available,
            obstacles: obstacles.map(({ bounds }) => bounds),
            clear: (edge) => clear(edge, end.at, atEnd(end.at, edge)),
          });
          if (path) compare(path, goal);
        }
      }
      if (!best) return null;
      if (best.split) {
        tree.splice(tree.indexOf(best.split), 1, { a: best.split.a, b: best.at }, { a: best.at, b: best.split.b });
      }
      tree.push(...best.edges);
      attached.add(root.at.join(','));
      attached.add(next.at.join(','));
    }
    if (sourcePorts.some(({ at }) => needsBranch(at))) return null;
    const degree = new Map<string, { p: Point; n: number }>();
    for (const { a, b } of tree) for (const p of [a, b]) {
      const k = p.join(',');
      degree.set(k, { p, n: (degree.get(k)?.n ?? 0) + 1 });
    }
    all.push({ island, edges: tree, dots: [...degree.values()].filter(({ n }) => n > 2).map(({ p }) => p) });
    foreign.push(...tree);
  }
  return all;
}

export const composedWire = (id: number, edge: Edge, netType?: string): dsnWire => ({
  _id: id, NodeName: T.Wire, d_points: [edge.a, edge.b], _magnetic: null, net_type: netType,
});
