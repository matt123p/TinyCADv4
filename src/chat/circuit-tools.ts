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

export function wireConnections(drawing: dsnDrawing, index: number, connections: Connection[]) {
  const original = circuitSheet(drawing, index);
  const references = placedReferences(drawingPlacements(drawing));
  let sheet = original;
  let segments = 0;
  const paths: Record<string, unknown>[] = [];
  for (const { from, to, power } of connections) {
    const start = endpoint(sheet, from, references);
    let items: DocItem[];
    if (power !== undefined && !to) {
      const text = power.trim();
      if (!text) throw new Error('Give the power net a name. Use 0 for SPICE ground.');
      const mark = new updatePower({
        NodeName: DocItemTypes.Power, _id: get_global_id(), which: text === '0' ? 4 : 0,
        rotation: 0, point: start, text, textData: null, font_name: 'Arial',
        font_colour: '#000000', font_bold: false, font_italic: false, font_size: 10,
        _magnetic: null, _no_show: false,
      }).post_construction();
      const exists = sheet.items.some((item) => item.NodeName === DocItemTypes.Power &&
        item.text === text && item.point[0] === start[0] && item.point[1] === start[1]);
      if (exists) continue;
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
      segments += items.length;
      paths.push({ from, to, segments: items.length });
    } else {
      throw new Error('Supply one destination pin or power net for each connection.');
    }
    sheet = { ...sheet, items: [...sheet.items, ...items] };
  }
  return { drawing: sheet === original ? drawing : replaceSheet(drawing, index, new updateView().tidy_wires(sheet)),
    receipt: { segments, connections: paths } };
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
