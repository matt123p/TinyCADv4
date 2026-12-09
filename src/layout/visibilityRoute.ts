import { MinPriorityQueue } from '../util/minPriorityQueue';
import { distance, same } from './geometry';
import { Point, Rect } from './types';

export interface RouteEdge { a: Point; b: Point }
export interface RouteRequest {
  start: Point;
  end: Point;
  obstacles: readonly Rect[];
  page: Point;
  grid: number;
  clear: (edge: RouteEdge) => boolean;
  available: () => boolean;
}

export type ObstructedRouter = (request: RouteRequest) => Point[] | null;

interface State {
  x: number;
  y: number;
  axis: number;
  g: number;
  f: number;
  parent?: State;
}

/**
 * Orthogonal visibility coordinates come from lead ends and obstacle edges.
 * Generate neighbours lazily and keep the incoming axis in the A* state so
 * bends can be priced separately from wire length.
 */
export function visibilityRoute({ start, end, obstacles, page, grid, clear, available }: RouteRequest) {
  if (same(start, end)) return [start];
  const padding = grid * 14;
  const corridor = {
    x1: Math.min(start[0], end[0]) - padding,
    y1: Math.min(start[1], end[1]) - padding,
    x2: Math.max(start[0], end[0]) + padding,
    y2: Math.max(start[1], end[1]) + padding,
  };
  const axes = [[start[0], end[0]], [start[1], end[1]]];
  for (const r of obstacles) {
    if (r.x2 < corridor.x1 || r.x1 > corridor.x2 || r.y2 < corridor.y1 || r.y1 > corridor.y2) continue;
    axes[0].push(Math.floor(r.x1 - grid / 2), Math.ceil(r.x2 + grid / 2));
    axes[1].push(Math.floor(r.y1 - grid / 2), Math.ceil(r.y2 + grid / 2));
  }
  const lines = axes.map((values, axis) => {
    const preference = (v: number) => Math.abs(v - start[axis]) + Math.abs(v - end[axis]);
    const nearby = [...new Set(values)].filter((value) => value >= 17 && value <= page[axis] - 17)
      .sort((a, b) => preference(a) - preference(b));
    return [...new Set([start[axis], end[axis], ...nearby.slice(0, 46)])].sort((a, b) => a - b);
  });
  const [xs, ys] = lines;
  const startX = xs.indexOf(start[0]), startY = ys.indexOf(start[1]);
  const endX = xs.indexOf(end[0]), endY = ys.indexOf(end[1]);
  const key = (x: number, y: number, axis: number) => (x * ys.length + y) * 3 + axis;
  const queue = new MinPriorityQueue<State>();
  const best = new Map<number, number>([[key(startX, startY, 2), 0]]);
  queue.push({ x: startX, y: startY, axis: 2, g: 0, f: distance(start, end) });
  for (let steps = 0; queue.length && steps < 2200; steps++) {
    if (steps % 32 === 0 && !available()) return null;
    const current = queue.pop();
    const { x, y, axis, g } = current;
    if (g > best.get(key(x, y, axis))) continue;
    if (x === endX && y === endY) {
      const points: Point[] = [];
      for (let s = current; s; s = s.parent) points.push([xs[s.x], ys[s.y]]);
      return points.reverse();
    }
    const a: Point = [xs[x], ys[y]];
    for (const [nx, ny, nextAxis] of [[x - 1, y, 0], [x + 1, y, 0], [x, y - 1, 1], [x, y + 1, 1]]) {
      if (nx < 0 || ny < 0 || nx >= xs.length || ny >= ys.length) continue;
      const b: Point = [xs[nx], ys[ny]];
      const cost = g + distance(a, b) + (axis !== 2 && axis !== nextAxis ? grid * 2 : 0);
      const next = key(nx, ny, nextAxis);
      if (cost >= (best.get(next) ?? Infinity) || !clear({ a, b })) continue;
      best.set(next, cost);
      queue.push({ x: nx, y: ny, axis: nextAxis, g: cost, f: cost + distance(b, end), parent: current });
    }
  }
  return null;
}
