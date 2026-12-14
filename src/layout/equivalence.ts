import { NetlistGenerator } from '../io/netlists/netlistGenerator';
import { updatePower } from '../manipulators/updatePower';
import { updateSymbol } from '../manipulators/updateSymbol';
import { updateWire } from '../manipulators/updateWire';
import { dsnSheet } from '../model/dsnDrawing';
import { Coordinate, DocItem, DocItemTypes as T, dsnWire } from '../model/dsnItem';
import { makeNetForSheet } from '../web-worker/netlist';
import { outlinePinIndices } from './geometry';

const key = (values: unknown[]) => JSON.stringify(values);
const pointKey = ([x, y]: Coordinate) => key([Math.round(x * 1e8), Math.round(y * 1e8)]);
export const layoutSymbolIds = (sheet: dsnSheet) =>
  sheet.items.flatMap((item) => item.NodeName === T.Symbol ? [item._id] : []);

/**
 * Native partitions keyed by component ID, independent of wire segmentation.
 * Native DSN writes symbols in drawing order and regenerates IDs on read.
 * Supply the source IDs in that order when checking a reloaded snapshot.
 * Named and physical partitions are separate because aliases can hide an open.
 */
export function nativeTopology(sheet: dsnSheet, lockLooseEnds = true, savedSymbolIds?: readonly number[]) {
  const instances = new Map<number, { identity: string; pins: ReturnType<typeof outlinePinIndices> }>();
  const instanceIds = new Set<number>();
  const ports = new Map<number, string>();
  const junctions = new Set<string>();
  const terminals: string[] = [];
  const items = sheet.items.flatMap<DocItem>((item) => {
    switch (item.NodeName) {
      case T.Symbol: {
        const id = savedSymbolIds ? savedSymbolIds[instances.size] : item._id;
        if (id === undefined || instances.has(item._id) || instanceIds.has(id))
          throw new Error('ambiguous-instances');
        instanceIds.add(id);
        const identity = key([id, item.part, item.hierarchicalFile ?? null]);
        instances.set(item._id, { identity, pins: outlinePinIndices(new updateSymbol(item).outline()) });
        const definition = item._symbol;
        const pinSpec = definition.outlines.map((outline) =>
          outline.active_points.map(({ part, power, pin }) =>
            key([part, power, pin.number, pin.name, pin.elec, pin.which]),
          ),
        );
        terminals.push(key([identity, definition.uid, item.show_power, pinSpec,
          item.text.map(({ description, value, show, display, font }) =>
            [description, value, show, display, font?.font_name, font?.font_size]),
        ]));
        return [{ ...item, _active_points: null, hints: [] }];
      }
      case T.Label:
      case T.Power:
      case T.NoConnect: {
        // TinyCAD stores these objects in drawing order. The transaction
        // preserves their order and rejects insertion or removal.
        const name = item.NodeName === T.Label ? item.text
          : item.NodeName === T.Power ? new updatePower(item).get_power_label() : null;
        const port = key([item.NodeName, ports.size, name]);
        ports.set(item._id, port);
        terminals.push(port);
        return [item];
      }
      case T.Junction:
        junctions.add(pointKey(item.point));
        return [item];
      case T.Wire:
        return item.d_points.slice(1).map((end, i) => ({
          ...item, d_points: [item.d_points[i], end],
        }));
      default:
        return [item];
    }
  });
  if (savedSymbolIds && savedSymbolIds.length !== instances.size)
    throw new Error('ambiguous-instances');

  const read = (physical: boolean) => {
    const builder = new NetlistGenerator();
    builder.sheet = sheet.name;
    makeNetForSheet({ ...sheet, items }, builder, !physical);
    const seenPins = new Set<string>();
    return Object.values(builder.nets).flatMap((nodes) => {
      const anchors = new Set<string>();
      const occupied = new Set<string>();
      const segments = new Set<dsnWire>();
      for (const node of nodes) {
        let anchor: string;
        let point = node.a;
        if (node.symbol || node.hierarchicalPort) {
          const instance = instances.get(node.hierarchicalPort?.symbolId ?? node.symbol._id);
          const index = node.parent?.NodeName === T.Pin ? instance?.pins.get(node.parent) : undefined;
          if (index === undefined) throw new Error('ambiguous-pins');
          anchor = key(['pin', instance.identity, index, node.eprop, node.a === null]);
          if (seenPins.has(anchor)) throw new Error('ambiguous-pins');
          seenPins.add(anchor);
        } else if (node.parent?.NodeName === T.Wire) {
          segments.add(node.parent);
        } else if (node.parent && '_id' in node.parent) {
          anchor = ports.get(node.parent._id);
          if ('point' in node.parent) point = node.parent.point;
        }
        if (anchor) {
          anchors.add(anchor);
          if (point) occupied.add(pointKey(point));
        }
      }
      const ends = new Map<string, number>();
      const types = new Set<string>();
      for (const wire of segments) {
        types.add(wire.net_type ?? '');
        for (const p of wire.d_points) {
          const end = pointKey(p);
          ends.set(end, (ends.get(end) ?? 0) + 1);
        }
      }
      const anchored = anchors.size > 0;
      let anonymousEnd = 0;
      for (const [end, count] of ends) {
        if (count !== 1 || occupied.has(end)) continue;
        if (junctions.has(end)) {
          const point = JSON.parse(end).map((v: number) => v / 1e8);
          if ([...segments].some((wire) => new updateWire(wire).is_touching(point))) continue;
        }
        // In Tidy, a named or pinned island identifies its own bare wire ends.
        // A wire-only island has no such identity, so keep its free ends fixed.
        anchors.add(key(['dangling', anchored && !lockLooseEnds ? anonymousEnd++ : end]));
      }
      if (!anchors.size && !segments.size) return [];
      // Without a physical anchor a closed wire-only island has no stable
      // identity. Freeze it, as well as islands with mixed wire attributes.
      const frozen = !anchors.size || types.size > 1
        ? [...segments].map((wire) => key([
            wire.d_points.map(pointKey).sort(), wire.net_type ?? '',
          ])).sort()
        : [];
      return [key([[...anchors].sort(), [...types].sort(), frozen])];
    }).sort();
  };
  return key([terminals.sort(), read(false), read(true)]);
}

/** These native objects have no complete membership model in the extractor. */
export function hasUnverifiedAttachments(sheet: dsnSheet) {
  return sheet.hierarchicalSymbol || sheet.items.some((item) =>
    item.NodeName === T.BusWire || item.NodeName === T.BusSlash ||
    item.NodeName === T.BusLabel || item.NodeName === T.Pin ||
    (item.NodeName === T.Symbol && item.hierarchicalFile !== undefined),
  );
}
