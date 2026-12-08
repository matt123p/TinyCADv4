import type { NetlistData } from '../io/netlists/netlistGenerator';
import { updateSymbol } from '../manipulators/updateSymbol';
import type { dsnDrawing } from '../model/dsnDrawing';
import { DocItemTypes, type Coordinate, type dsnSymbol } from '../model/dsnItem';
import { symbolField } from '../simulation/catalogBindings';
import { NetlistWorkerState } from '../web-worker/netlistState';
import { placedPins } from './circuit-tools';
import { drawingPlacements, placedReferences } from './placed-references';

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
function liveNetlist(drawing: dsnDrawing) {
  let netlist = netlists.get(drawing);
  if (!netlist) {
    netlist = new NetlistWorkerState().init({ ...drawing, sheets: drawing.sheets.filter((sheet) => sheet.kind !== 'simulation') });
    netlists.set(drawing, netlist);
  }
  return netlist;
}

function netLabels(netlist: NetlistData) {
  const labels = new Map<string, string[]>();
  for (const [label, id] of Object.entries(netlist.labels)) {
    if (!labels.has(id)) labels.set(id, []);
    labels.get(id)!.push(label);
  }
  return labels;
}

function netReferences(drawing: dsnDrawing, netlist: NetlistData) {
  return new Map([
    ...placedReferences(netlist.symbols.flatMap(([, symbol]) => symbol._id < 0 ? [symbol] : [])),
    ...placedReferences(drawingPlacements(drawing)),
  ]);
}

export function readSchematicNetlist(drawing: dsnDrawing) {
  const netlist = liveNetlist(drawing);
  const labels = netLabels(netlist);
  const references = netReferences(drawing, netlist);
  return { nets: Object.entries(netlist.nets).map(([id, nodes]) => ({
    id, names: labels.get(id) ?? [],
    nodes: nodes.map((node) => {
      const itemId = node.symbol?._id ?? (!node.drcSource ? node.hierarchicalPort?.symbolId : undefined);
      return { sheet: node.sheet, itemId, reference: references.get(itemId) ?? node.reference,
        pin: node.pin ?? node.hierarchicalPort?.name, label: node.label, position: node.a, electricalType: node.eprop };
    }),
  })) };
}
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
  if (reference?.includes('?'))
    throw new Error('Use the ID-based alias from the drawing overview to inspect an unannotated part.');

  const inside = (point: Coordinate | null) => !area || !!point &&
    point[0] >= area.left * scale && point[0] <= area.right * scale &&
    point[1] >= area.top * scale && point[1] <= area.bottom * scale;
  const netlist = liveNetlist(drawing);
  const references = netReferences(drawing, netlist);
  const parts = sheet.items.filter((item): item is dsnSymbol => {
    if (item.NodeName !== DocItemTypes.Symbol) return false;
    if (reference && references.get(item._id)?.toLowerCase() !== reference.toLowerCase()) return false;
    if (!area) return true;
    const { x1, x2, y1, y2 } = new updateSymbol(item).getBoundingRect();
    return x1 <= area.right * scale && x2 >= area.left * scale &&
      y1 <= area.bottom * scale && y2 >= area.top * scale;
  });
  const partIds = new Set(parts.map(({ _id }) => _id));
  const aliases = netLabels(netlist);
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
      const itemId = node.symbol?._id ?? (!node.drcSource ? node.hierarchicalPort?.symbolId : undefined);
      const pin = node.pin ?? node.hierarchicalPort?.name;
      if (itemId === undefined || pin === undefined) continue;
      if (node.sheet === sheet.name && partIds.has(itemId)) matchedPartIds.add(itemId);
      connections.push([id, null, preview(node.sheet), itemId, preview(references.get(itemId) ?? node.reference), preview(pin)]);
    }
  }

  const shownParts = parts.filter(({ _id }) => !net || matchedPartIds.has(_id));
  const componentRows = shownParts.map((part) => [
    part._id, preview(references.get(part._id)), preview(symbolField(part, 'Name')), preview(symbolField(part, 'Value')),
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
