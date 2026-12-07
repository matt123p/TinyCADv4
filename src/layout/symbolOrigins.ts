import type { dsnSheet, libSymbol, libSymbolPart } from '../model/dsnDrawing';
import { DocItemTypes, type dsnSymbol } from '../model/dsnItem';
import { Snap } from '../manipulators/snap';
import { updateFactory } from '../manipulators/updateFactory';
import { updatePin } from '../manipulators/updatePin';
import { updateSymbol } from '../manipulators/updateSymbol';
import { UtilityService } from '../util/utilityService';
import { union } from './geometry';
import type { LayoutSettings, Point, Rect } from './types';

function outlineBounds(outline: libSymbolPart, heterogeneous: boolean): Rect | undefined {
  const bounds = outline.items.flatMap((item) => {
    if (item.NodeName === DocItemTypes.Pin && !new updatePin(item).shown(false, false, heterogeneous)) return [];
    const rect = updateFactory(item)?.getBoundingRect();
    return rect && [rect.x1, rect.y1, rect.x2, rect.y2].every(Number.isFinite) ? [rect] : [];
  });
  return bounds.length ? union(bounds) : undefined;
}

function originCorrection(symbol: libSymbol, grid: number): Point | undefined {
  const bounds = symbol.outlines.map((outline) => outlineBounds(outline, symbol.heterogeneous));
  if (!bounds.length || bounds.some((bound) => !bound)) return;
  const origin = symbol.outlines[0].ref_point;
  if (!origin.every(Number.isFinite) ||
      symbol.outlines.some(({ ref_point }) => ref_point[0] !== origin[0] || ref_point[1] !== origin[1])) return;

  // A definition shares one native REF_POINT across all parts. Repair only
  // when that point is well outside the artwork envelope on either axis.
  const area = union(bounds);
  const marginX = Math.max(area.x2 - area.x1, grid * 2);
  const marginY = Math.max(area.y2 - area.y1, grid * 2);
  if (origin[0] >= area.x1 - marginX && origin[0] <= area.x2 + marginX &&
      origin[1] >= area.y1 - marginY && origin[1] <= area.y2 + marginY) return;

  // A whole-grid shift keeps the outline's snapped dimensions unchanged
  // when TinyCAD reads the saved definition again.
  const [dx, dy] = new Snap(grid, grid > 0).snap_positive([area.x2 - origin[0], area.y2 - origin[1]]);
  return [dx, dy];
}

function reanchor(item: dsnSymbol, definition: libSymbol, offset: Point): dsnSymbol {
  const [dx, dy] = UtilityService.rotateSymCordinate(item.rotation,
    [offset[0] * item.scale_x, offset[1] * item.scale_y]);
  return new updateSymbol({
    ...item,
    _symbol: definition,
    _active_points: null,
    point: [item.point[0] + dx, item.point[1] + dy],
    text: item.text.map((field) => ({
      ...field, position: [field.position[0] - dx, field.position[1] - dy],
    })),
  }).post_construction();
}

function samePinPositions(before: dsnSymbol, after: dsnSymbol) {
  const coords = (symbol: dsnSymbol) => {
    const update = new updateSymbol({ ...symbol, _active_points: null });
    return [...update.active_points(), ...update.power_pins()].map(([x, y]) => [x, y]);
  };
  const previous = coords(before);
  const next = coords(after);
  return previous.length === next.length &&
    previous.every(([x, y], index) => x === next[index][0] && y === next[index][1]);
}

export function repairSymbolOrigins(sheet: dsnSheet, options: LayoutSettings): dsnSheet {
  const byDefinition = new Map<libSymbol, dsnSymbol[]>();
  const definitionUses = new Map<number, number>();
  let nextId = Object.keys(sheet.symbols).reduce((max, id) => Math.max(max, Number(id) || 0), 0);
  for (const item of sheet.items) {
    if (item.NodeName !== DocItemTypes.Symbol || !item._symbol) continue;
    const id = item._symbol.id;
    nextId = Math.max(nextId, id || 0);
    definitionUses.set(id, (definitionUses.get(id) ?? 0) + 1);
    const instances = byDefinition.get(item._symbol) ?? [];
    instances.push(item);
    byDefinition.set(item._symbol, instances);
  }
  const replacements = new Map<number, dsnSymbol>();
  const definitions: dsnSheet['symbols'] = {};
  const grid = sheet.details.grid_snap && sheet.details.grid > 0 ? sheet.details.grid : 0;
  for (const [original, instances] of byDefinition) {
    // Hierarchical artwork is supplied by the linked file.
    if (instances.some((item) => item.hierarchicalFile !== undefined)) continue;
    const candidates = instances.filter((item) =>
      (!options.selectedIds || options.selectedIds.includes(item._id)) &&
      !options.lockedIds?.includes(item._id));
    if (!candidates.length) continue;
    const offset = originCorrection(original, grid);
    if (!offset?.some(Boolean)) continue;
    // Worker edits can leave distinct in-memory copies of one native definition.
    const split = candidates.length !== definitionUses.get(original.id);
    const id = split ? ++nextId : original.id;
    const definition: libSymbol = {
      ...original,
      id,
      uid: split ? `${original.uid || 'symbol'}-layout-${id}` : original.uid,
      outlines: original.outlines.map((outline) => ({
        ...outline,
        ref_point: [outline.ref_point[0] + offset[0], outline.ref_point[1] + offset[1]],
        active_points: outline.active_points.map((pin) => ({
          ...pin, pos: [pin.pos[0] - offset[0], pin.pos[1] - offset[1]],
        })),
      })),
    };
    const repaired = candidates.map((item) => reanchor(item, definition, offset));
    if (!repaired.every((item, index) => samePinPositions(candidates[index], item))) continue;
    for (const item of repaired) replacements.set(item._id, item);
    definitions[id] = definition;
  }
  return replacements.size ? {
    ...sheet,
    symbols: { ...sheet.symbols, ...definitions },
    items: sheet.items.map((item) => replacements.get(item._id) ?? item),
  } : sheet;
}
