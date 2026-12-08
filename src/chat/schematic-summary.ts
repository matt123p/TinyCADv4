import type { NetlistData } from '../io/netlists/netlistGenerator';
import { updateSymbol } from '../manipulators/updateSymbol';
import type { dsnDrawing } from '../model/dsnDrawing';
import { DocItemTypes, type Coordinate, type dsnSymbol } from '../model/dsnItem';
import { symbolField } from '../simulation/catalogBindings';
import { NetlistWorkerState } from '../web-worker/netlistState';
import { placedPins } from './circuit-tools';

type Area = { left: number; top: number; right: number; bottom: number };
type Scope = {
  sheet?: number;
  area?: Area;
  reference?: string;
  net?: string;
  limit?: number;
  partOffset?: number;
  connectionOffset?: number;
  pinOffset?: number;
};

const scale = 5;
const netlists = new WeakMap<dsnDrawing, NetlistData>();
function preview(value: string | undefined) {
  if (!value) return null;
  return value.length > 100 ? value.slice(0, 99) + '…' : value;
}

function page<T>(fields: string[], rows: T[], offset: number, limit: number) {
  return { fields, rows: rows.slice(offset, offset + limit), total: rows.length,
    ...(offset + limit < rows.length ? { nextOffset: offset + limit } : {}) };
}

export function summarizeSchematic(drawing: dsnDrawing, activeSheet: number, scope: Scope) {
  const sheets = drawing.sheets.map((sheet, index) => ({
    sheet: index + 1, name: preview(sheet.name), kind: sheet.kind ?? 'schematic',
  }));
  const sheetNumber = scope.sheet ?? (sheets[activeSheet - 1]?.kind === 'schematic'
    ? activeSheet : sheets.find((sheet) => sheet.kind === 'schematic')?.sheet);
  if (sheetNumber === undefined) return { sheets };
  const sheet = drawing.sheets[sheetNumber - 1];
  if (!sheet || sheet.kind === 'simulation') throw new Error('Choose a schematic sheet.');
  const { area, reference, net, limit = 64, partOffset = 0, connectionOffset = 0, pinOffset = 0 } = scope;
  if (area && (area.left > area.right || area.top > area.bottom))
    throw new Error('Supply an ordered rectangle in XML drawing units.');

  const inside = (point: Coordinate | null) => !area || !!point &&
    point[0] >= area.left * scale && point[0] <= area.right * scale &&
    point[1] >= area.top * scale && point[1] <= area.bottom * scale;
  const parts = sheet.items.filter((item): item is dsnSymbol => {
    if (item.NodeName !== DocItemTypes.Symbol) return false;
    if (reference && symbolField(item, 'Ref')?.toLowerCase() !== reference.toLowerCase()) return false;
    if (!area) return true;
    const { x1, x2, y1, y2 } = new updateSymbol(item).getBoundingRect();
    return x1 <= area.right * scale && x2 >= area.left * scale &&
      y1 <= area.bottom * scale && y2 >= area.top * scale;
  });
  const partIds = new Set(parts.map(({ _id }) => _id));
  const ports = new Map(drawing.sheets.flatMap(({ items }) => items.flatMap((item) =>
    item.NodeName === DocItemTypes.Symbol && item.hierarchicalFile !== undefined ? [[item._id, item] as const] : [])));
  let netlist = netlists.get(drawing);
  if (!netlist) {
    netlist = new NetlistWorkerState().init({ ...drawing, sheets: drawing.sheets.filter((entry) => entry.kind !== 'simulation') });
    netlists.set(drawing, netlist);
  }
  const aliases = new Map<string, string[]>();
  for (const [label, id] of Object.entries(netlist.labels)) {
    if (!aliases.has(id)) aliases.set(id, []);
    aliases.get(id)!.push(label);
  }
  const requestedNet = net && (Object.hasOwn(netlist.labels, net) ? netlist.labels[net] : net);
  const connections: (string | number | null)[][] = [];
  const matchedPartIds = new Set<number>();
  for (const [id, nodes] of Object.entries(netlist.nets)) {
    if (requestedNet && requestedNet !== id) continue;
    if (!nodes.some((node) => node.sheet === sheet.name && !node.drcSource && (
      partIds.has(node.symbol?._id ?? node.hierarchicalPort?.symbolId) || (!reference && inside(node.a))
    ))) continue;

    for (const label of aliases.get(id) ?? []) connections.push([id, preview(label), null, null, null, null]);
    for (const node of nodes) {
      const port = node.hierarchicalPort && !node.drcSource ? ports.get(node.hierarchicalPort.symbolId) : undefined;
      const itemId = node.symbol?._id ?? port?._id;
      const pin = node.pin ?? (port && node.hierarchicalPort.name);
      if (itemId === undefined || pin === undefined) continue;
      if (node.sheet === sheet.name && partIds.has(itemId)) matchedPartIds.add(itemId);
      connections.push([id, null, preview(node.sheet), itemId, preview(node.reference ?? (port && symbolField(port, 'Ref'))), preview(pin)]);
    }
  }

  const shownParts = parts.filter(({ _id }) => !net || matchedPartIds.has(_id));
  const componentRows = shownParts.map((part) => [
    part._id, preview(symbolField(part, 'Ref')), preview(symbolField(part, 'Name')), preview(symbolField(part, 'Value')),
    part.point[0] / scale, part.point[1] / scale, part.part + 1,
  ]);
  return {
    sheet: sheetNumber, sheets, units: 'XML drawing units',
    components: page(['itemId', 'reference', 'name', 'value', 'x', 'y', 'unit'], componentRows, partOffset, limit),
    connectivity: page(['net', 'label', 'sheet', 'itemId', 'reference', 'pin'], connections, connectionOffset, limit),
    ...(reference ? { pins: page(['itemId', 'pin', 'name', 'x', 'y'], shownParts.flatMap((part) =>
      placedPins(part).map(({ number, name, x, y }) => [part._id, preview(number), preview(name), x, y])), pinOffset, limit) } : {}),
  };
}
