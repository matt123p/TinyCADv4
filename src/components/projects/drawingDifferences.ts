import type { dsnDrawing, dsnSheet } from '../../model/dsnDrawing';
import { DocItem, DocItemTypes } from '../../model/dsnItem';
import { NetlistGenerator } from '../../io/netlists/netlistGenerator';
import { makeNetForDrawing } from '../../web-worker/netlist';
import { updateSymbol } from '../../manipulators/updateSymbol';

export type ChangeKind = 'added' | 'removed' | 'modified' | 'moved';
export type Difference = {
  kind: ChangeKind;
  title: string;
  before?: DocItem;
  after?: DocItem;
  category: 'Components' | 'Layout' | 'Connectivity' | 'Sheet';
};

export function center(item?: DocItem) {
  if (!item) return;
  if (item.NodeName === DocItemTypes.Symbol) {
    const b = new updateSymbol(item).getBoundingRect();
    return [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2];
  }
  if ('point' in item && item.point) return item.point;
  if ('d_points' in item && Array.isArray(item.d_points))
    return item.d_points[0];
}
function fields(item: DocItem) {
  return item.NodeName === DocItemTypes.Symbol
    ? new Map(item.text.map((t) => [t.description, t.value]))
    : new Map<string, string>();
}
function key(item: DocItem) {
  const ref = fields(item).get('Ref');
  if (item.NodeName === DocItemTypes.Symbol && ref && !ref.includes('?'))
    return ref + '#' + item.part;
  return JSON.stringify(item, (k, v) =>
    ['_id', 'textData', 'hints', '_symbol', '_hierarchicalDrawing'].includes(k)
      ? undefined
      : v,
  );
}
function describe(item: DocItem) {
  const f = fields(item);
  if (f.size) return [f.get('Ref'), f.get('Name')].filter(Boolean).join(' · ');
  return (
    item.NodeName +
    ('text' in item && typeof item.text === 'string' ? ' · ' + item.text : '')
  );
}
export function sheetDifferences(left?: dsnSheet, right?: dsnSheet) {
  const changes: Difference[] = [];
  const pending = new Map<string, DocItem[]>();
  for (const a of left?.items || []) {
    const id = key(a);
    if (!pending.has(id)) pending.set(id, []);
    pending.get(id).push(a);
  }
  const category = (item: DocItem) =>
    item.NodeName === DocItemTypes.Symbol ? 'Components' : 'Layout';
  for (const after of right?.items || []) {
    const candidates = pending.get(key(after));
    const before = candidates?.shift();
    if (!before) {
      changes.push({
        kind: 'added',
        category: category(after),
        title: describe(after),
        after,
      });
      continue;
    }
    if (
      before.NodeName !== DocItemTypes.Symbol ||
      after.NodeName !== DocItemTypes.Symbol
    )
      continue;
    const old = fields(before),
      next = fields(after);
    const values = [...new Set([...old.keys(), ...next.keys()])]
      .filter((k) => old.get(k) !== next.get(k))
      .map((k) => k + ' ' + (old.get(k) || '–') + ' → ' + (next.get(k) || '–'));
    const moved =
      String(before.point) !== String(after.point) ||
      before.rotation !== after.rotation;
    const styling = (item: typeof before) =>
      JSON.stringify(
        [
          item.scale_x,
          item.scale_y,
          item.show_power,
          item.text.map((t) => {
            const { value, ...rest } = t;
            return rest;
          }),
        ],
        (k, v) => (k === 'textData' || k === '_id' ? undefined : v),
      );
    if (values.length || moved || styling(before) !== styling(after))
      changes.push({
        kind: values.length ? 'modified' : 'moved',
        category: values.length ? 'Components' : 'Layout',
        before,
        after,
        title:
          old.get('Ref') +
          ' · ' +
          (values.join(', ') ||
            (moved ? 'Moved or rotated' : 'Appearance changed')),
      });
  }
  for (const items of pending.values())
    for (const before of items)
      changes.push({
        kind: 'removed',
        category: category(before),
        title: describe(before),
        before,
      });
  if (
    !left ||
    !right ||
    left.name !== right.name ||
    JSON.stringify(left.simulation) !== JSON.stringify(right.simulation)
  )
    changes.unshift({
      kind: !left ? 'added' : !right ? 'removed' : 'modified',
      category: 'Sheet',
      title: [left?.name, right?.name].filter(Boolean).join(' → '),
    });
  return changes;
}

// Compare pin sets, never generated net IDs or wire segment order.
export function drawingNets(drawing?: dsnDrawing) {
  const result = new Map<string, string>();
  if (!drawing) return result;
  const generator = new NetlistGenerator();
  makeNetForDrawing(drawing, generator);
  for (const net of Object.values(generator.nets)) {
    const pins = [
      ...new Set(
        net
          .filter((n) => n.reference && n.pin)
          .map((n) => n.reference + '.' + n.pin),
      ),
    ].sort();
    const names = [...new Set(net.map((n) => n.label).filter(Boolean))].sort();
    if (pins.length && (names.length || pins.length > 1))
      result.set(
        JSON.stringify([names, pins]),
        (names.length ? names.join(' / ') + ' · ' : '') + pins.join(', '),
      );
  }
  return result;
}
export function netDifferences(left?: dsnDrawing, right?: dsnDrawing) {
  const a = drawingNets(left),
    b = drawingNets(right);
  const changes: Difference[] = [];
  for (const [key, title] of a)
    if (!b.has(key))
      changes.push({ kind: 'removed', title, category: 'Connectivity' });
  for (const [key, title] of b)
    if (!a.has(key))
      changes.push({ kind: 'added', title, category: 'Connectivity' });
  return changes;
}
