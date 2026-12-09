import { dsnLabel, dsnSymbol } from '../model/dsnItem';
import { LayoutSettings } from './types';
import { point, refresh, symbolArtwork, texts } from './geometry';

/** Follow the supporting span, retaining an already parallel reading direction. */
export function labelAlongWire(label: dsnLabel, horizontal: boolean): dsnLabel {
  const axis = horizontal ? 0 : 1;
  return label.rotation % 2 === axis
    ? label
    : (refresh({ ...label, rotation: axis }) as dsnLabel);
}

export function labelSpanLength(
  label: dsnLabel,
  horizontal: boolean,
  clearance: number,
) {
  const l = labelAlongWire(label, horizontal),
    r = texts(l)[0];
  if (!r) return 0;
  const axis = horizontal ? 0 : 1;
  const low = (horizontal ? r.x1 : r.y1) - l.point[axis];
  const high = (horizontal ? r.x2 : r.y2) - l.point[axis];
  // The electrical anchor must fit too; rotated renderer offsets can put it
  // outside a span that fits the visible text alone.
  return Math.max(0, high + clearance) - Math.min(0, low - clearance);
}

/** Text bounds, not the anchor, are centred or inset from an end. Text anchors
 * may be off grid: rounding them can make a perfectly adequate span unusable. */
export function labelPositions(
  label: dsnLabel,
  a: number[],
  b: number[],
  o: LayoutSettings,
) {
  const horizontal = a[1] === b[1],
    axis = horizontal ? 0 : 1;
  if (!horizontal && a[0] !== b[0]) return [];
  const l = labelAlongWire(label, horizontal);
  const r = texts(l)[0];
  if (!r) return [];
  const low = Math.min(a[axis], b[axis]),
    high = Math.max(a[axis], b[axis]);
  const length = horizontal ? r.x2 - r.x1 : r.y2 - r.y1;
  const offset = horizontal ? r.x1 - l.point[0] : r.y1 - l.point[1];
  const first = Math.max(low, low + o.clearance - offset),
    last = Math.min(high, high - o.clearance - length - offset);
  if (last < first - 1e-7) return [];
  return [0.5, 0, 1].map((fraction) => {
    const p = point(a);
    p[axis] = Math.max(
      first,
      Math.min(
        last,
        low +
          o.clearance +
          (high - low - length - 2 * o.clearance) * fraction -
          offset,
      ),
    );
    return refresh({ ...l, point: p }) as dsnLabel;
  });
}

export function labelPositionCost(
  label: dsnLabel,
  a: number[],
  b: number[],
  o: LayoutSettings,
) {
  return Math.min(
    ...labelPositions(label, a, b, o).map(
      (l, index) =>
        Math.abs(l.point[0] - label.point[0]) +
        Math.abs(l.point[1] - label.point[1]) +
        (index ? o.grid * 0.25 : 0),
    ),
  );
}

export function textCandidates(s: dsnSymbol, o: Pick<LayoutSettings, 'clearance'>): dsnSymbol[] {
  const visible = (s.textData || [])
    .map((t, i) => (t ? i : -1))
    .filter((i) => i >= 0);
  if (!visible.length) return [];
  visible.sort(
    (a, b) =>
      (s.text[a].description === 'Ref' ? -1 : 0) -
        (s.text[b].description === 'Ref' ? -1 : 0) || a - b,
  );
  const rs = visible.map((i) => textsForIndex(s, i)),
    w = Math.max(...rs.map((r) => r.x2 - r.x1));
  const heights = rs.map(
    (r) => Math.max(r.y2 - r.y1, s.font_size) + o.clearance,
  );
  const h = heights.reduce((a, b) => a + b, 0) - o.clearance,
    b = symbolArtwork(s).body,
    cx = (b.x1 + b.x2) / 2,
    cy = (b.y1 + b.y2) / 2;
  const result: dsnSymbol[] = [];
  // A small visual margin beyond collision clearance keeps labels readable.
  for (const gap of [o.clearance + 2, o.clearance * 2 + 2]) {
    const positions = [
      [cx - w / 2, b.y1 - gap - h],
      [cx - w / 2, b.y2 + gap],
      [b.x2 + gap, cy - h / 2],
      [b.x1 - gap - w, cy - h / 2],
      [b.x1 - w - gap, b.y1 - h - gap],
      [b.x2 + gap, b.y1 - h - gap],
      [b.x1 - w - gap, b.y2 + gap],
      [b.x2 + gap, b.y2 + gap],
      [b.x1, b.y1 - gap - h],
      [b.x2 - w, b.y1 - gap - h],
      [b.x1, b.y2 + gap],
      [b.x2 - w, b.y2 + gap],
    ];
    for (const [x, y] of positions) {
      let top = y;
      const text = s.text.map((t) => ({ ...t, position: [...t.position] }));
      visible.forEach((index, j) => {
        const r = rs[j];
        const width = r.x2 - r.x1;
        // Align each line towards the body, not all fields to the longest line's
        // left edge. This keeps both C1 and 100n visibly attached to the plates.
        const lineX =
          x + w <= b.x1 ? x + w - width : x >= b.x2 ? x : x + (w - width) / 2;
        text[index].position = [
          text[index].position[0] + lineX - r.x1,
          text[index].position[1] + top - r.y1,
        ];
        top += heights[j];
      });
      result.push(refresh({ ...s, text }) as dsnSymbol);
    }
  }
  return result;
}
function textsForIndex(s: dsnSymbol, index: number) {
  return texts({
    ...s,
    textData: s.textData.map((d, i) => (i === index ? d : null)),
  })[0];
}
