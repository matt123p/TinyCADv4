import { DocItemTypes as T, dsnSymbol } from '../model/dsnItem';
import { ComposeIsland, ComposeProblem } from './composeProblem';
import { recognizeComposeGroups } from './composePatterns';
import { bodyRect, expand, intersects, pins, rect, refresh, snap, symbolArtwork, texts, union } from './geometry';
import { textCandidates } from './labels';
import { Point, Rect } from './types';

const inputName = /^(?:in(?:put)?|vin|signal[_ -]?in)(?:$|[_ -]|\d)/i;
const outputName = /^(?:out(?:put)?|vout|signal[_ -]?out)(?:$|[_ -]|\d)/i;
const returnName = /^(?:gnd|ground|vss|0)$/i;

const named = (island: ComposeIsland, pattern: RegExp) =>
  island.terminals.find((p) => p.kind === 'point' && pattern.test(p.name ?? ''));
const supply = (island: ComposeIsland) =>
  island.terminals.some((p) => p.kind === 'point' &&
    (p.power || /^(?:GND|GROUND|VSS|VCC|VDD|VEE|VBAT)$/i.test(p.name ?? '')));
const driven = (electrical: number) => [1, 2, 3, 12].includes(electrical);

export function placementObstacles(problem: ComposeProblem) {
  const result = problem.fixed.flatMap((item) =>
    item.NodeName === T.Wire
      ? item.d_points.slice(1).map((p, index) => expand(rect(item.d_points[index], p), problem.grid / 2))
      : [bodyRect(item), ...texts(item)].filter(Boolean),
  );
  if (problem.titleBlock)
    result.push({ x1: problem.page[0] - 420, y1: problem.page[1] - 182, x2: problem.page[0], y2: problem.page[1] });
  return result;
}

export function placementBounds(symbol: dsnSymbol) {
  return union([
    ...symbolArtwork(symbol).obstacles, ...texts(symbol), ...pins(symbol).map(({ p }) => rect(p, p)),
  ]);
}

export function placeComposeLettering(symbol: dsnSymbol, problem: ComposeProblem) {
  const artwork = symbolArtwork(symbol);
  const leadSpace = pins(symbol).map(({ p, direction }) =>
    expand(rect(p, [p[0] + direction[0] * problem.pinLead * 2, p[1] + direction[1] * problem.pinLead * 2]), 1),
  );
  const obstacles = [...artwork.obstacles, ...leadSpace];
  const clearance = problem.grid / 2;
  const fits = (candidate: dsnSymbol) => {
    const boxes = texts(candidate);
    return boxes.every((box, index) => {
      const envelope = expand(box, clearance / 2);
      return !obstacles.some((r) => intersects(r, envelope)) &&
        !boxes.slice(0, index).some((r) => intersects(r, envelope));
    });
  };
  return fits(symbol) ? symbol : textCandidates(symbol, { clearance }).find(fits) ?? symbol;
}

/** Collapse only directed cycles with native driver and receiver roles. */
export function composeSignalGroups(problem: ComposeProblem) {
  const nets = problem.islands.filter((island) => !supply(island));
  const components = problem.movable.map((symbol) => symbol._id);
  const vertices = new Map(components.map((id, index) => [id, index + 1]));
  const edges = new Map<number, number[]>();
  const add = (from: number, to: number) => {
    const neighbours = edges.get(from) ?? [];
    neighbours.push(to);
    edges.set(from, neighbours);
  };
  for (const [index, net] of nets.entries()) {
    const hub = -(index + 1);
    for (const terminal of net.terminals) {
      if (terminal.kind !== 'pin') continue;
      const vertex = vertices.get(terminal.id);
      if (!vertex) continue;
      if (driven(terminal.electrical)) add(vertex, hub);
      else if (terminal.electrical === 0) add(hub, vertex);
    }
  }
  const nodes = new Map<number, { order: number; low: number; active: boolean }>();
  const stack: number[] = [];
  const groups: { members: number[]; feedbackWireIds: number[] }[] = [];
  function visit(id: number) {
    const order = nodes.size;
    const current = { order, low: order, active: true };
    nodes.set(id, current);
    stack.push(id);
    for (const neighbour of edges.get(id) ?? []) {
      const other = nodes.get(neighbour);
      if (!other) {
        visit(neighbour);
        current.low = Math.min(current.low, nodes.get(neighbour).low);
      } else if (other.active) {
        current.low = Math.min(current.low, other.order);
      }
    }
    if (current.low !== current.order) return;
    const members: number[] = [], feedbackWireIds: number[] = [];
    do {
      const member = stack.pop();
      nodes.get(member).active = false;
      if (member > 0) members.push(components[member - 1]);
      else feedbackWireIds.push(...nets[-member - 1].wireIds);
      if (member === id) break;
    } while (stack.length);
    if (members.length > 1) groups.push({ members, feedbackWireIds });
  }
  for (const vertex of vertices.values()) if (!nodes.has(vertex)) visit(vertex);
  return groups;
}

function layers(problem: ComposeProblem) {
  const signals = problem.islands.filter((island) => !supply(island));
  const incident = new Map<number, ComposeIsland[]>();
  const receivers = new Set<number>();
  const drivers = new Set<number>();
  for (const island of signals) {
    const ports = island.terminals.filter((p) => p.kind === 'pin');
    const from = ports.filter((p) => driven(p.electrical));
    for (const pin of from) drivers.add(pin.id);
    for (const pin of ports) {
      const list = incident.get(pin.id) ?? [];
      list.push(island);
      incident.set(pin.id, list);
      if (!driven(pin.electrical) && from.some((p) => p.id !== pin.id))
        receivers.add(pin.id);
    }
  }
  const order = [...problem.movable].sort((a, b) =>
    a._symbol.name.value.localeCompare(b._symbol.name.value) || a._id - b._id);
  const rank = new Map<number, number>();
  const traversed = new Set<ComposeIsland>();
  const walk = (roots: number[]) => {
    const queue = roots.map((id) => ({ id, column: 0 }));
    const queued = new Set(roots);
    for (let index = 0; index < queue.length; index++) {
      const { id, column } = queue[index];
      if (rank.has(id)) continue;
      rank.set(id, column);
      for (const island of incident.get(id) ?? []) {
        if (traversed.has(island)) continue;
        if (island.terminals.some((p) => p.kind === 'pin' && driven(p.electrical)) &&
            !island.terminals.some((p) => p.kind === 'pin' && p.id === id && driven(p.electrical))) continue;
        traversed.add(island);
        for (const pin of island.terminals) {
          if (pin.kind !== 'pin' || rank.has(pin.id) || queued.has(pin.id)) continue;
          queue.push({ id: pin.id, column: column + 1 });
          queued.add(pin.id);
        }
      }
    }
  };
  const inputs = signals.filter((net) => named(net, inputName)).flatMap((net) =>
    net.terminals.flatMap((port) => port.kind === 'pin' ? [port.id] : []),
  );
  walk(inputs);
  walk(order.filter((symbol) => drivers.has(symbol._id) && !receivers.has(symbol._id)).map((s) => s._id));
  order.forEach(({ _id }) => walk([_id]));
  for (const { members } of composeSignalGroups(problem)) {
    const column = Math.min(...members.map((id) => rank.get(id)));
    members.forEach((id) => rank.set(id, column));
  }
  return { order, rank };
}

export function rcPair(problem: ComposeProblem) {
  const byKind = (type: string) => problem.movable.filter(
    (s) => s._symbol.ref.value.replace(/\?/g, '') === type && pins(s).length === 2,
  );
  for (const resistor of byKind('R')) {
    const signalIn = problem.islands.find((island) =>
      named(island, inputName) && island.terminals.some((p) => p.kind === 'pin' && p.id === resistor._id),
    );
    if (!signalIn || signalIn.terminals.length !== 2) continue;
    for (const capacitor of byKind('C')) {
      const pin = (net: ComposeIsland, symbol: dsnSymbol) => net.terminals.find(
        (p) => p.kind === 'pin' && p.id === symbol._id,
      );
      const signalOut = problem.islands.find((net) =>
        named(net, outputName) && pin(net, resistor) && pin(net, capacitor),
      );
      const ground = problem.islands.find((net) => named(net, returnName) && pin(net, capacitor));
      if (signalOut?.terminals.length !== 3 || ground?.terminals.length !== 2) continue;
      const rPin = pin(signalIn, resistor), cPin = pin(signalOut, capacitor);
      const face = (symbol: dsnSymbol, pinIndex: number, direction: Point) => {
        for (let rotation = 0; rotation < 8; rotation++) {
          const candidate = refresh({ ...symbol, rotation }) as dsnSymbol;
          const port = pins(candidate).find((p) => p.pinIndex === pinIndex);
          if (port && port.direction[0] === direction[0] && port.direction[1] === direction[1]) return candidate;
        }
      };
      if (rPin?.kind !== 'pin' || cPin?.kind !== 'pin') continue;
      const series = face(resistor, rPin.pinIndex, [-1, 0]);
      const shunt = face(capacitor, cPin.pinIndex, [0, -1]);
      if (series && shunt) return { series, shunt };
    }
  }
}

export function placeCompose(problem: ComposeProblem, gap: number, circuitRules: boolean, feedbackSide = 1) {
  const { order, rank } = layers(problem);
  const pair = circuitRules ? rcPair(problem) : undefined;
  const groups = circuitRules ? recognizeComposeGroups(problem) : [];
  const outputs = new Map<number, { pinIndex: number; order: number; y: number }>();
  for (const island of problem.islands) {
    const port = island.terminals.find((terminal) => terminal.kind === 'point' &&
      /^OUT[_ -]?\d+$/i.test(terminal.name ?? ''));
    const pin = island.terminals.find((terminal) => terminal.kind === 'pin' && driven(terminal.electrical));
    if (port?.kind === 'point' && pin?.kind === 'pin') {
      outputs.set(pin.id, { pinIndex: pin.pinIndex, order: Number(port.name.match(/\d+$/)[0]), y: port.point[1] });
    }
  }
  const lanes = new Map<number, number>();
  const channelOrder = new Map<number, number>();
  for (const group of groups) {
    const start = Math.min(...group.members.map((id) => rank.get(id)));
    for (const [id, column] of group.columns) rank.set(id, start + column);
    for (const [id, lane] of group.lanes) lanes.set(id, lane * feedbackSide);
    if (group.kind === 'channels') group.members.forEach((id, index) => channelOrder.set(id, index));
  }
  const columns = new Map<number, dsnSymbol[]>();
  for (let symbol of order) {
    let column = rank.get(symbol._id);
    if (pair?.series._id === symbol._id) symbol = pair.series;
    if (pair?.shunt._id === symbol._id) {
      column = rank.get(pair.series._id) + 1;
      symbol = pair.shunt;
    }
    const items = columns.get(column) ?? [];
    items.push(placeComposeLettering(symbol, problem));
    columns.set(column, items);
  }
  const result: dsnSymbol[] = [];
  const blocked = placementObstacles(problem);
  const margin = Math.max(22, 3 * problem.grid);
  const origin = placementOrigin(problem, gap);
  let x = origin[0];
  const y = origin[1];
  for (const [, column] of [...columns].sort(([a], [b]) => a - b)) {
    let top = y;
    let right = x;
    const alignOutputs = circuitRules && column.filter((symbol) => outputs.has(symbol._id)).length > 1;
    column.sort((a, b) => (lanes.get(a._id) ?? 0) - (lanes.get(b._id) ?? 0) ||
      (alignOutputs ? (outputs.get(a._id)?.order ?? Number.MAX_SAFE_INTEGER) -
        (outputs.get(b._id)?.order ?? Number.MAX_SAFE_INTEGER) : 0) ||
      (channelOrder.get(a._id) ?? 0) - (channelOrder.get(b._id) ?? 0));
    for (const symbol of column) {
      const local = placementBounds(symbol);
      const shunt = pair?.shunt._id === symbol._id;
      const series = shunt && result.find((s) => s._id === pair.series._id);
      if (series) top = Math.max(top, placementBounds(series).y2 + gap);
      const lane = lanes.get(symbol._id) ?? 0;
      let nextTop = Math.max(margin, top + lane * gap);
      const output = alignOutputs && outputs.get(symbol._id);
      if (output) {
        const port = pins(symbol).find(({ pinIndex }) => pinIndex === output.pinIndex);
        if (port) nextTop = Math.max(nextTop, output.y - port.p[1] + local.y1 - problem.grid / 2);
      }
      while (true) {
        const tx = Math.ceil((x - local.x1) / problem.grid) * problem.grid;
        const ty = snap(nextTop - local.y1 + problem.grid / 2, problem.grid);
        const bounds: Rect = {
          x1: local.x1 + tx, x2: local.x2 + tx, y1: local.y1 + ty, y2: local.y2 + ty,
        };
        if (bounds.x2 > problem.page[0] - margin || bounds.y2 > problem.page[1] - margin)
          return null;
        const collision = blocked.find((r) => intersects(expand(bounds, problem.grid), r));
        if (collision) {
          nextTop = collision.y2 + gap;
          continue;
        }
        result.push(refresh({ ...symbol, point: [tx, ty] }) as dsnSymbol);
        blocked.push(bounds);
        right = Math.max(right, bounds.x2);
        top = bounds.y2 + (output ? problem.grid : gap);
        break;
      }
    }
    x = right + gap;
  }
  return result;
}

export function placementOrigin(problem: ComposeProblem, gap: number): Point {
  const margin = Math.max(22, 3 * problem.grid);
  if (problem.selectionOrigin) return [
    Math.max(margin, problem.selectionOrigin[0]), Math.max(margin, problem.selectionOrigin[1]),
  ];
  const input = problem.islands.map((net) => named(net, inputName)).find((p) => p?.kind === 'point');
  return input?.kind === 'point' ? [
    Math.max(margin, input.point[0] + gap),
    Math.max(margin, Math.min(problem.page[1] / 3, input.point[1] - gap / 3)),
  ] : [margin, margin];
}
