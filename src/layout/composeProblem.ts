import { NetlistGenerator } from '../io/netlists/netlistGenerator';
import { updateSymbol } from '../manipulators/updateSymbol';
import { dsnSheet } from '../model/dsnDrawing';
import { Coordinate, DocItem, DocItemTypes as T, dsnSymbol, dsnSymbolHint, dsnWire } from '../model/dsnItem';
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
  readonly junctionBranches?: ReadonlyMap<string, number>;
}

export interface ComposeProblem {
  readonly movable: readonly dsnSymbol[];
  readonly fixed: readonly DocItem[];
  readonly islands: readonly ComposeIsland[];
  readonly page: Point;
  readonly titleBlock: boolean;
  readonly grid: number;
  readonly pinLead: number;
  readonly selectionOrigin?: Point;
}

const hasEnd = (wire: dsnWire, at: Coordinate) => wire.d_points.some((p) => same(p, at));
const onWire = (wire: dsnWire, at: Coordinate) => onSegment(at, wire.d_points[0], wire.d_points[1]);

function wireRays(wires: dsnWire[], at: Point) {
  return new Set(wires.filter((wire) => onWire(wire, at)).flatMap(({ d_points }) =>
    d_points.filter((p) => !same(p, at)).map(([x, y]) => [Math.sign(x - at[0]), Math.sign(y - at[1])].join(',')),
  )).size;
}

/** Split a mixed net at fixed sections so each editable branch can be routed. */
function editableSections(wires: dsnWire[], joins: Point[]): dsnWire[][] {
  const unseen = new Set(wires);
  const sections: dsnWire[][] = [];
  for (const start of unseen) {
    unseen.delete(start);
    const section = [start];
    for (const wire of section) {
      const taps = joins.filter((at) => onWire(wire, at));
      for (const next of unseen) {
        if (wire.d_points.some((p) => hasEnd(next, p)) || taps.some((p) => onWire(next, p))) {
          unseen.delete(next);
          section.push(next);
        }
      }
    }
    sections.push(section);
  }
  return sections;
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
    const wireItems = [...wires.values()];
    const editable = wireItems.filter(({ _id }) => canMove(_id));
    if (!editable.length || wireItems.some(({ d_points }) => d_points.length !== 2 ||
        !onSegment(d_points[0], d_points[0], d_points[1]))) {
      pinTerminals.forEach(({ id }) => immovable.add(id));
      islands.push({ terminals: [...terminals.keys()], wireIds: [...wires.keys()],
        dotIds: [...dots], frozen: true, boundaries: [] });
      continue;
    }

    const fixed = wireItems.filter(({ _id }) => !canMove(_id));
    const touchesFixed = (at: Coordinate) => fixed.some((wire) => onWire(wire, at));
    for (const [terminal, at] of terminals) {
      if (terminal.kind === 'pin' && touchesFixed(at)) immovable.add(terminal.id);
    }
    const joins = [...dotPoints.values(), ...terminals.values()];
    const sections = fixed.length ? editableSections(editable, joins) : [editable];
    for (const section of sections) {
      const touchesSection = (at: Coordinate) => section.some((wire) => onWire(wire, at));
      const sectionDots = [...dotPoints].filter(([, at]) => touchesSection(at));
      const keepDots = sectionDots.filter(([id, at]) => !canMove(id) || touchesFixed(at));
      const junctionBranches = new Map(keepDots.map(([, at]) => [at.join(','),
        Math.max(1, Math.min(wireRays(section, at), 3 - wireRays(fixed, at))),
      ]));
      const boundaryPoints = [
        ...keepDots.map(([, at]) => at),
        ...section.flatMap(({ d_points }) => d_points.filter(touchesFixed).map(point)),
        ...fixed.flatMap(({ d_points }) => d_points.filter(touchesSection).map(point)),
        ...joins.filter((at) => touchesFixed(at) && touchesSection(at)),
      ];
      const boundaries = new Map(boundaryPoints.map((at) => [at.join(','), at]));
      const sectionTerminals = [...terminals].filter(([, at]) => !fixed.length || touchesSection(at));
      const routeTerminals = sectionTerminals.map(([terminal]) => terminal);
      for (const at of boundaries.values()) {
        // A movable pin that coincides with a fixed dot needs a separate port at
        // the dot, while a stationary label or power terminal already serves as one.
        if (!sectionTerminals.some(([terminal, p]) => terminal.kind === 'point' && same(p, at)))
          routeTerminals.push({ kind: 'point', point: at });
      }
      const ends = new Map<string, { at: Point; count: number }>();
      for (const { d_points } of section) {
        for (const p of d_points) {
          const end = p.join(',');
          ends.set(end, { at: point(p), count: (ends.get(end)?.count ?? 0) + 1 });
        }
      }
      for (const [end, { at, count }] of ends) {
        if (count === 1 && !boundaries.has(end) && !joins.some((p) => same(p, at)))
          routeTerminals.push({ kind: 'point', point: at });
      }
      const frozen = !pinTerminals.length || routeTerminals.length < 2 ||
        new Set(section.map((wire) => wire.net_type)).size !== 1 || (fixed.length > 0 && !boundaries.size);
      if (frozen) {
        for (const [terminal] of sectionTerminals) {
          if (terminal.kind === 'pin') immovable.add(terminal.id);
        }
      } else {
        section.forEach(({ _id }) => routedWires.add(_id));
        const fixedIds = new Set(keepDots.map(([id]) => id));
        sectionDots.forEach(([id]) => { if (!fixedIds.has(id)) routedDots.add(id); });
      }
      islands.push({
        terminals: frozen ? sectionTerminals.map(([terminal]) => terminal) : routeTerminals,
        wireIds: section.map(({ _id }) => _id), dotIds: sectionDots.map(([id]) => id),
        frozen, netType: section[0].net_type, boundaries: [...boundaries.values()], junctionBranches,
      });
    }
  }

  const movable: dsnSymbol[] = [];
  const fixed: DocItem[] = [];
  const origins: Point[] = [];
  for (const item of sheet.items) {
    if (item.NodeName === T.Symbol && canMove(item._id) && !immovable.has(item._id)) {
      origins.push(point(item.point));
      movable.push(refresh({ ...item, point: [0, 0] }) as dsnSymbol);
    } else if (!routedWires.has(item._id) && !routedDots.has(item._id)) {
      fixed.push(item);
    }
  }
  const selectionOrigin: Point | undefined = selected && origins.length ? [
    Math.min(...origins.map(([x]) => x)), Math.min(...origins.map(([, y]) => y)),
  ] : undefined;
  return { movable, fixed, islands, page: point(sheet.details.page_size), titleBlock: sheet.details.show_details, grid, pinLead,
    selectionOrigin };
}
