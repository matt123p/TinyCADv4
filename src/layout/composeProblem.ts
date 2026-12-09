import { NetlistGenerator } from '../io/netlists/netlistGenerator';
import { updateSymbol } from '../manipulators/updateSymbol';
import { dsnSheet } from '../model/dsnDrawing';
import { DocItem, DocItemTypes as T, dsnSymbol, dsnSymbolHint, dsnWire } from '../model/dsnItem';
import { makeNetForSheet } from '../web-worker/netlist';
import { UtilityService } from '../util/utilityService';
import { hasUnverifiedAttachments } from './equivalence';
import { onSegment, outlinePinIndices, point, refresh, same, settings } from './geometry';
import { LayoutOptions, Point } from './types';

export type ComposeTerminal =
  | { readonly kind: 'pin'; readonly id: number; readonly pinIndex: number; readonly pin: string; readonly name: string; readonly electrical: number }
  | { readonly kind: 'point'; readonly point: Point; readonly name?: string; readonly power?: boolean; readonly direction?: Point };

export interface ComposeIsland {
  readonly terminals: readonly ComposeTerminal[];
  readonly wireIds: readonly number[];
  readonly dotIds: readonly number[];
  readonly netType?: string;
  readonly frozen: boolean;
  readonly boundaries: readonly Point[];
}

export interface ComposeProblem {
  readonly movable: readonly dsnSymbol[];
  readonly fixed: readonly DocItem[];
  readonly islands: readonly ComposeIsland[];
  readonly page: Point;
  readonly titleBlock: boolean;
  readonly grid: number;
  readonly pinLead: number;
}

export function extractComposeProblem(sheet: dsnSheet, options: LayoutOptions): ComposeProblem | null {
  if (sheet.kind === 'simulation' || hasUnverifiedAttachments(sheet)) return null;
  const { grid, pinLead } = settings(sheet, options);
  const selected = options.selectedIds && new Set(options.selectedIds);
  const locked = new Set(options.lockedIds);
  const canMove = (id: number) => !locked.has(id) && (!selected || selected.has(id));
  const builder = new NetlistGenerator();
  builder.sheet = sheet.name;
  const pinIndices = new Map<number, ReturnType<typeof outlinePinIndices>>();
  const items = sheet.items.map((item) => {
    if (item.NodeName !== T.Symbol) return item;
    pinIndices.set(item._id, outlinePinIndices(new updateSymbol(item).outline()));
    return { ...item, hints: [] as dsnSymbolHint[], _active_points: null as dsnSymbol['_active_points'] };
  });
  makeNetForSheet({
    ...sheet,
    items,
  }, builder, false);

  const immovable = new Set<number>();
  const frozenDots = new Set<number>();
  const routedWires = new Set<number>();
  const routedDots = new Set<number>();
  const islands: ComposeIsland[] = [];
  for (const nodes of Object.values(builder.nets)) {
    const wires = new Map<number, dsnWire>();
    const dots = new Set<number>();
    const terminals = new Map<ComposeTerminal, Point>();
    const dotPoints = new Map<number, Point>();
    for (const node of nodes) {
      const item = node.parent;
      if (node.symbol && node.a) {
        const pinIndex = item?.NodeName === T.Pin ? pinIndices.get(node.symbol._id)?.get(item) : undefined;
        if (pinIndex === undefined) throw new Error('ambiguous-pins');
        terminals.set({
          kind: 'pin', id: node.symbol._id, pinIndex, pin: node.pin,
          name: item?.NodeName === T.Pin ? item.name : '', electrical: node.eprop,
        }, point(node.a));
      }
      switch (item?.NodeName) {
        case T.Wire:
          wires.set(item._id, item);
          break;
        case T.Junction:
          dots.add(item._id);
          dotPoints.set(item._id, point(item.point));
          break;
        case T.Label:
        case T.Power:
        case T.NoConnect:
          terminals.set({
            kind: 'point', point: point(item.point), name: 'text' in item ? item.text : undefined,
            power: item.NodeName === T.Power,
            direction: item.NodeName === T.Power && !item._no_show
              ? point(UtilityService.rotateSymCordinate(item.rotation, [0, -1])) : undefined,
          }, point(item.point));
          break;
      }
    }
    const pinTerminals = [...terminals.keys()].filter((terminal) => terminal.kind === 'pin');
    if (!wires.size) {
      // Direct contacts have no recoverable wire geometry to use as a boundary.
      if (terminals.size > 1 || dots.size) pinTerminals.forEach(({ id }) => immovable.add(id));
      continue;
    }
    const wireIds = [...wires.keys()];
    const dotIds = [...dots];
    const wireItems = [...wires.values()];
    const editable = wireItems.filter(({ _id }) => canMove(_id));
    const unselected = wireItems.filter(({ _id }) => !canMove(_id));
    const contains = (wire: dsnWire, at: Point) => onSegment(at, wire.d_points[0], wire.d_points[1]);
    const onWire = (list: dsnWire[], at: Point) => list.some((wire) => contains(wire, at));
    const boundaryDots = [...dotPoints].filter(([, at]) => onWire(unselected, at));
    const keepDots = new Set(boundaryDots.map(([id]) => id));
    const boundaries = new Map<string, Point>();
    const anchors = [
      ...unselected.flatMap(({ d_points }) => d_points.map(point)),
      ...editable.flatMap(({ d_points }) => d_points.map(point)),
    ];
    for (const at of anchors) {
      const endsOn = (list: dsnWire[]) => list.some(({ d_points }) => d_points.some((p) => same(p, at)));
      if (endsOn(unselected) && endsOn(editable)) boundaries.set(at.join(','), at);
    }
    for (const [, at] of boundaryDots) {
      if (onWire(editable, at)) boundaries.set(at.join(','), at);
    }
    const reachable = editable.slice(0, 1);
    const unseen = new Set(unselected.length ? editable.slice(1) : []);
    for (let i = 0; i < reachable.length; i++) {
      const wire = reachable[i];
      for (const other of unseen) {
        const connected = wire.d_points.some((p) => other.d_points.some((q) => same(p, q))) ||
          [...dotPoints.values()].some((at) => contains(wire, at) && contains(other, at));
        if (connected) {
          reachable.push(other);
          unseen.delete(other);
        }
      }
    }
    const routeTerminals: ComposeTerminal[] = [];
    for (const [terminal, at] of terminals) {
      if (terminal.kind === 'pin' && onWire(unselected, at)) immovable.add(terminal.id);
      if (!unselected.length || onWire(editable, at)) routeTerminals.push(terminal);
    }
    for (const at of boundaries.values()) {
      if (![...terminals.values()].some((p) => same(p, at))) routeTerminals.push({ kind: 'point', point: at });
    }
    const types = new Set(editable.map((wire) => wire.net_type));
    const ends = new Map<string, { at: Point; count: number }>();
    for (const wire of editable) {
      for (const p of wire.d_points) {
        const entry = ends.get(p.join(',')) ?? { at: point(p), count: 0 };
        ends.set(p.join(','), { at: entry.at, count: entry.count + 1 });
      }
    }
    for (const { at, count } of ends.values()) {
      if (count === 1 && !boundaries.has(at.join(',')) &&
          ![...terminals.values(), ...dotPoints.values()].some((p) => same(p, at)))
        routeTerminals.push({ kind: 'point', point: at });
    }
    const frozen = !pinTerminals.length || routeTerminals.length < 2 || types.size !== 1 ||
      wireItems.some(({ d_points }) => d_points.length !== 2 ||
        !onSegment(d_points[0], d_points[0], d_points[1])) ||
      unseen.size > 0 || (unselected.length > 0 && !boundaries.size) ||
      dotIds.some((id) => !canMove(id) && !keepDots.has(id));
    if (frozen) {
      pinTerminals.forEach(({ id }) => immovable.add(id));
      dotIds.forEach((id) => frozenDots.add(id));
    } else {
      editable.forEach(({ _id }) => routedWires.add(_id));
      dotIds.filter((id) => !keepDots.has(id)).forEach((id) => routedDots.add(id));
    }
    islands.push({
      terminals: frozen ? [...terminals.keys()] : routeTerminals,
      wireIds, dotIds, frozen, netType: editable[0]?.net_type, boundaries: [...boundaries.values()],
    });
  }

  const movable: dsnSymbol[] = [];
  const fixed: DocItem[] = [];
  for (const item of sheet.items) {
    if (item.NodeName === T.Symbol && canMove(item._id) && !immovable.has(item._id)) {
      movable.push(refresh({ ...item, point: [0, 0] }) as dsnSymbol);
    } else if (!routedWires.has(item._id) && (!routedDots.has(item._id) || frozenDots.has(item._id))) {
      fixed.push(item);
    }
  }
  return { movable, fixed, islands, page: point(sheet.details.page_size), titleBlock: sheet.details.show_details, grid, pinLead };
}
