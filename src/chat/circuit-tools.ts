import type { dsnDrawing, dsnSheet } from '../model/dsnDrawing';
import { Coordinate, DocItem, DocItemTypes, dsnSymbol, dsnWire } from '../model/dsnItem';
import { PointToPointWireRouter } from '../manipulators/pointToPointWireRouter';
import { updateSymbol } from '../manipulators/updateSymbol';
import { updatePower } from '../manipulators/updatePower';
import { updateView } from '../manipulators/updateView';
import { get_global_id } from '../util/global_id';
import { createControl, updateControl } from '../simulation/controlSymbols';
import { defaultSource, SourceConfig } from '../simulation/controls';
import { drawingPlacements, drawingReference as reference, matchPlacedReference, placedReferences } from './placed-references';
import { bodyRect, expand, intersects, onSegment, pins, powerRotations, same, segments, snap, symbols, texts, translate, union, wires } from '../layout/geometry';
import { wirePaths } from '../layout/bundles';
import { NetlistWorkerState } from '../web-worker/netlistState';
import { compassCells } from './placement-zones';

export function placedPins(symbol: dsnSymbol) {
  return new updateSymbol(symbol).active_points().map(([x, y, pin]) => ({
    number: pin.number, name: pin.name, x: x / 5, y: y / 5,
  }));
}

function circuitSheet(drawing: dsnDrawing, index: number) {
  const sheet = drawing.sheets[index - 1];
  if (!sheet || sheet.kind === 'simulation') throw new Error('Choose a schematic sheet.');
  return sheet;
}

const replaceSheet = (drawing: dsnDrawing, index: number, sheet: dsnSheet) => ({
  ...drawing, sheets: drawing.sheets.map((entry, i) => i === index - 1 ? sheet : entry),
});
type Endpoint = { reference?: string; pin?: string; x?: number; y?: number };
type Connection = { from: Endpoint; to?: Endpoint; power?: string };
const scale = 5;

function endpoint(sheet: dsnSheet, end: Endpoint, references: Map<number, string>): Coordinate {
  if (end.reference !== undefined && end.pin !== undefined && end.x === undefined && end.y === undefined) {
    const symbols = sheet.items.filter((item): item is dsnSymbol => item.NodeName === DocItemTypes.Symbol);
    const parts = matchPlacedReference(symbols, end.reference, references);
    const pins = parts.length === 1 ? placedPins(parts[0]).filter(({ number }) => number === end.pin) : [];
    if (pins.length === 1) return [pins[0].x * scale, pins[0].y * scale];
    throw new Error(`Expected one pin ${end.pin} on ${end.reference}. Use the reference or ID-based alias from read_drawing.`);
  }
  if (end.reference === undefined && end.pin === undefined && Number.isFinite(end.x) && Number.isFinite(end.y))
    return [end.x * scale, end.y * scale];
  throw new Error('Specify a reference and physical pin number, or an x/y connection point.');
}

export function wireConnections(drawing: dsnDrawing, index: number, connections: Connection[],
  isolatedParts?: ReadonlySet<number>) {
  const original = circuitSheet(drawing, index);
  const references = placedReferences(drawingPlacements(drawing));
  let sheet = original;
  let routedSegments = 0;
  const paths: Record<string, unknown>[] = [];
  for (const { from, to, power } of connections) {
    const start = endpoint(sheet, from, references);
    let items: DocItem[];
    if (power !== undefined && !to) {
      const text = power.trim();
      if (!text) throw new Error('Give the power net a name. Use 0 for SPICE ground.');
      const rotations = powerRotations(start, wires(sheet).flatMap(segments), symbols(sheet).flatMap(pins));
      const existing = sheet.items.find(item => item.NodeName === DocItemTypes.Power &&
        item.text === text && same(item.point, start));
      if (existing?.NodeName === DocItemTypes.Power) {
        if (rotations.length && !rotations.includes(existing.rotation)) {
          const rotated = new updatePower({ ...existing, rotation: rotations[0] }).post_construction();
          sheet = { ...sheet, items: sheet.items.map(item => item === existing ? rotated : item) };
          paths.push({ from, power: text });
        }
        continue;
      }
      const mark = new updatePower({
        NodeName: DocItemTypes.Power, _id: get_global_id(), which: text === '0' ? 4 : 0,
        rotation: rotations[0] ?? 0, point: start, text, textData: null, font_name: 'Arial',
        font_colour: '#000000', font_bold: false, font_italic: false, font_size: 10,
        _magnetic: null, _no_show: false,
      }).post_construction();
      items = [mark];
      paths.push({ from, power: text });
    } else if (to && power === undefined) {
      const end = endpoint(sheet, to, references);
      if (start[0] === end[0] && start[1] === end[1]) {
        paths.push({ from, to, segments: 0 });
        continue;
      }
      const route = new PointToPointWireRouter(sheet).route(start, end, null, true);
      if (route.length < 2 || route.at(-1)[0] !== end[0] || route.at(-1)[1] !== end[1])
        throw new Error('Auto-routing could not reach an endpoint. Try moving the components apart.');
      items = route.slice(1).map((point, i): dsnWire => ({
        NodeName: DocItemTypes.Wire, _id: get_global_id(), _magnetic: null,
        d_points: [route[i], point],
      }));
      routedSegments += items.length;
      paths.push({ from, to, segments: items.length });
    } else {
      throw new Error('Supply one destination pin or power net for each connection.');
    }
    sheet = { ...sheet, items: [...sheet.items, ...items] };
  }
  if (sheet !== original) {
    const updater = new updateView();
    if (isolatedParts) {
      const existing = original.items.filter(({ _id }) => !isolatedParts.has(_id));
      const fixed = new Set(existing.map(({ _id }) => _id));
      const routed = updater.tidy_wires({ ...sheet, items: sheet.items.filter(({ _id }) => !fixed.has(_id)) });
      sheet = { ...routed, items: [...existing, ...routed.items] };
    } else {
      sheet = updater.tidy_wires(sheet);
    }
  }
  return { drawing: sheet === original ? drawing : replaceSheet(drawing, index, sheet),
    receipt: { segments: routedSegments, connections: paths } };
}

export function layoutSelection(sheet: dsnSheet, references: ReadonlySet<string>) {
  const placed = symbols(sheet).filter((item) => references.has(reference(item)?.toLowerCase()));
  const selected = new Set(placed.map(({ _id }) => _id));
  const terminals = placed.flatMap(pins).map(({ p }) => p);
  const routeSegments = wirePaths(sheet).filter(({ members }) => members.some((wire) =>
    segments(wire).some(({ a, b }) => terminals.some((pin) => onSegment(pin, a, b)))))
    .flatMap(({ members }) => members);
  routeSegments.forEach(({ _id }) => selected.add(_id));
  const spans = routeSegments.flatMap(segments);
  for (const item of sheet.items) {
    if (item.NodeName !== DocItemTypes.Power && item.NodeName !== DocItemTypes.Label &&
        item.NodeName !== DocItemTypes.NoConnect && item.NodeName !== DocItemTypes.Junction) continue;
    if (terminals.some((pin) => same(pin, item.point)) ||
        spans.some(({ a, b }) => onSegment(item.point, a, b))) selected.add(item._id);
  }
  return sheet.items.flatMap((item, index) => selected.has(item._id) ? [index] : []);
}

type Net = { pins: { reference: string; pin: string }[]; power?: string };

/** Pack the real rotated symbol extents into compass cells before routing. */
export function buildCircuit(drawing: dsnDrawing, index: number, components: {
  reference: string; position: keyof typeof compassCells;
}[], nets: Net[]) {
  const sheet = circuitSheet(drawing, index);
  const parts = symbols(sheet);
  const grid = Math.max(sheet.details.grid || 10, 1);
  const gap = grid * 6;
  const group = components.map(({ reference: ref, position }) => {
    const part = parts.find((item) => reference(item)?.toLowerCase() === ref.toLowerCase());
    if (!part) throw new Error(`The placed symbol ${ref} is missing.`);
    const [col, row] = compassCells[position];
    const bounds = union([bodyRect(part), ...texts(part)]);
    return { part, bounds, col, row, offset: 0 };
  });
  const selected = new Set(group.map(({ part }) => part._id));
  const existing = sheet.items.filter(({ _id }) => !selected.has(_id));
  const occupied = existing.flatMap((item) => [
    bodyRect(item), ...texts(item),
    ...(item.NodeName === DocItemTypes.Wire ? [union(item.d_points.map(([x, y]) => ({ x1: x, x2: x, y1: y, y2: y })))] : []),
  ].filter(Boolean));
  const origin = occupied.length ? union(occupied) : undefined;
  const startX = origin ? Math.max(grid * 4, Math.ceil((origin.x2 + gap) / grid) * grid) : grid * 4;
  const startY = origin ? Math.max(grid * 4, snap(origin.y1, grid)) : grid * 4;
  const widths = [0, 0, 0], heights = [0, 0, 0], cellHeights = new Map<string, number>();
  for (const entry of group) {
    const { col, row, bounds } = entry;
    const key = `${col},${row}`;
    entry.offset = cellHeights.get(key) ?? 0;
    const height = entry.offset + Math.ceil((bounds.y2 - bounds.y1) / grid) * grid + gap;
    cellHeights.set(key, height);
    widths[col] = Math.max(widths[col], Math.ceil((bounds.x2 - bounds.x1) / grid) * grid + gap);
    heights[row] = Math.max(heights[row], height);
  }
  const packed = group.map(({ part, bounds, col, row, offset }): dsnSymbol => {
    const x = startX + widths.slice(0, col).reduce((a, b) => a + b, 0);
    const y = startY + heights.slice(0, row).reduce((a, b) => a + b, 0) + offset;
    return translate(part, Math.ceil((x - bounds.x1) / grid) * grid,
      Math.ceil((y - bounds.y1) / grid) * grid) as dsnSymbol;
  });
  const placed = replaceSheet(drawing, index, { ...sheet, items: [...existing, ...packed] });
  if (packed.some((part, i) => packed.slice(0, i).some((other) =>
      intersects(expand(bodyRect(part), grid), bodyRect(other)))))
    throw new Error('The component group could not be placed without overlap.');
  const names = new Set(packed.map((part) => reference(part).toLowerCase()));
  const used = new Set<string>();
  for (const net of nets) {
    if (net.pins.length < 2 && !net.power?.trim()) throw new Error('Each net needs two terminals or a power name.');
    for (const terminal of net.pins) {
      const key = JSON.stringify([terminal.reference.toLowerCase(), terminal.pin]);
      if (!names.has(terminal.reference.toLowerCase()) || used.has(key))
        throw new Error('Each net terminal must identify a newly placed pin and appear only once.');
      used.add(key);
    }
  }
  const routed = wireConnections(placed, index, nets.flatMap(({ pins: [from, ...rest], power }) => [
    ...rest.map((to) => ({ from, to })), ...(power ? [{ from, power }] : []),
  ]), selected);
  const verified = new NetlistWorkerState().init({
    ...routed.drawing, sheets: routed.drawing.sheets.filter((entry) => entry.kind !== 'simulation'),
  });
  const terminals = new Map<string, string>();
  for (const [id, nodes] of Object.entries(verified.nets))
    for (const { reference: ref, pin } of nodes)
      if (ref && pin !== undefined) terminals.set(JSON.stringify([ref.toLowerCase(), pin]), id);
  const seen = new Map<string, string>();
  const existingIds = new Set(existing.map(({ _id }) => _id));
  for (const { pins: terminalsInNet, power } of nets) {
    const ids = new Set(terminalsInNet.map(({ reference, pin }) =>
      terminals.get(JSON.stringify([reference.toLowerCase(), pin]))));
    const [id] = ids;
    const last = seen.get(id);
    const touchesExisting = id && verified.nets[id].some(({ symbol, parent }) =>
      existingIds.has(symbol?._id ?? parent?._id));
    if (!id || ids.size !== 1 || (power && verified.labels[power.trim()] !== id) || (!power && touchesExisting) ||
        (last !== undefined && (!power || last !== power.trim())))
      throw new Error('Auto-routing could not preserve the requested netlist.');
    seen.set(id, power?.trim() ?? '');
  }
  return routed;
}

export function placeSpiceControl(drawing: dsnDrawing, index: number, args: {
  control: 'voltage' | 'current' | 'voltage-probe' | 'current-probe' | 'differential-probe';
  x: number; y: number; rotate?: number; reference?: string; source?: Partial<SourceConfig>;
}) {
  const original = circuitSheet(drawing, index);
  const isSource = args.control === 'voltage' || args.control === 'current';
  if (!isSource && args.source) throw new Error('Waveform settings apply only to sources.');
  const tool = isSource ? 'source' : args.control === 'voltage-probe' ? 'probe' : args.control;
  const placed = createControl(tool as Parameters<typeof createControl>[0], original, drawing);
  let symbol = isSource ? updateControl(placed.symbol, {
    ...defaultSource(), ...args.source, kind: 'source', type: args.control as 'voltage' | 'current',
  }, drawing) : placed.symbol;
  if (args.reference && drawing.sheets.some((sheet) => sheet.items.some((item) =>
      item.NodeName === DocItemTypes.Symbol && reference(item)?.toLowerCase() === args.reference.toLowerCase())))
    throw new Error('Reference already exists. Choose a unique reference.');
  if (args.reference && !/^[A-Za-z][A-Za-z0-9_-]*$/.test(args.reference))
    throw new Error('Use a distinct SPICE reference such as V1 or I1.');
  const refIndex = symbol.text.findIndex((field) => field.description === 'Ref');
  symbol = new updateSymbol({
    ...symbol, point: [args.x * scale, args.y * scale], rotation: args.rotate ?? 0,
    _active_points: null,
  }).showValue(refIndex, args.reference || symbol.text[refIndex].value);
  const sheet = { ...placed.sheet, items: [...original.items, symbol],
    symbols: { ...placed.sheet.symbols, [symbol._symbol.id]: symbol._symbol } };
  return { drawing: replaceSheet(drawing, index, sheet),
    receipt: { reference: reference(symbol), pins: placedPins(symbol) } };
}
