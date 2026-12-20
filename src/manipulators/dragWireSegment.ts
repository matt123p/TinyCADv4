import type { Coordinate } from '../model/dsnItem';

// Keep the unsnapped anchor between incremental moves. A drag measured from
// pointer-down can instead supply the original endpoints and total delta.
export function dragWirePoint(
  start: Coordinate, delta: Coordinate, snap: (point: Coordinate) => Coordinate,
  anchor: Coordinate = start,
) {
  const raw = [anchor[0] + delta[0], anchor[1] + delta[1]];
  const point = snap([...raw]);
  return { raw, point, r: [start[0] - point[0], start[1] - point[1]] };
}

export function dragWireSegment(
  start: Coordinate, end: Coordinate, delta: Coordinate,
  snap: (point: Coordinate) => Coordinate, anchor: Coordinate = start,
) {
  const { raw, point, r } = dragWirePoint(start, delta, snap, anchor);
  return { raw, start: point, end: [end[0] - r[0], end[1] - r[1]], r };
}
