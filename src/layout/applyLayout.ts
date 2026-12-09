import { dsnDrawing, dsnSheet } from '../model/dsnDrawing';
import { DocItemTypes as T } from '../model/dsnItem';
import { LayoutChange } from './types';

/**
 * Compile a sheet-local patch using the same ID allocation rules in preview and
 * in the reducer. The only inserted native objects are wires and junctions.
 */
export function applyLayoutChanges(
  drawing: dsnDrawing,
  sheet: dsnSheet,
  changes: LayoutChange[],
  symbols: dsnSheet['symbols'] | undefined,
  nextId: () => number,
): dsnSheet | null {
  const existing = new Map(sheet.items.map((item) => [item._id, item]));
  const patch = new Map(changes.map((change) => [change.id, change]));
  if (patch.size !== changes.length || existing.size !== sheet.items.length) return null;
  for (const { id, before, after } of changes) {
    const original = existing.get(id);
    if (before?._id !== original?._id || (after && after._id !== id)) return null;
    if (original && after && original.NodeName !== after.NodeName) return null;
    if (original && after) {
      if (![T.Symbol, T.Wire, T.Junction, T.Label, T.Power, T.NoConnect].includes(original.NodeName)) return null;
      continue;
    }
    const type = (original ?? after)?.NodeName;
    if (type !== T.Wire && type !== T.Junction) return null;
  }
  const items = sheet.items.flatMap((item) => {
    const change = patch.get(item._id);
    return change ? (change.after ? [change.after] : []) : [item];
  });
  const usedIds = new Set(drawing.sheets.flatMap(({ items }) => items.map(({ _id }) => _id)));
  for (const { id, after } of changes) {
    if (existing.has(id) || !after) continue;
    let editorId = nextId();
    while (usedIds.has(editorId)) editorId = nextId();
    usedIds.add(editorId);
    items.push({ ...after, _id: editorId });
  }
  return { ...sheet, items, symbols: symbols ? { ...sheet.symbols, ...symbols } : sheet.symbols };
}
