import type { BoardDocument, CopperLayer } from './board';
import type { BoardAirwire } from './boardAirwires';
import { boardCopperGeometry } from './boardCopperGeometry';
import { type BoardZoneGeometry, boardZoneGeometry } from './boardZoneGeometry';
import { connectedCopperIslands } from './copper';
import type { BoardPoint } from './geometry';
import type { PolygonKernel } from './polygonKernel';
import type { RouteContact } from './autoRouteSearch';

type Contact = RouteContact & { layer: CopperLayer['id']; terminal?: string };
export interface OpenConnection extends BoardAirwire {
  id: string;
  from: string;
  to: string;
}
export interface ConnectionGroup {
  netId: string;
  contacts: Contact[];
  terminals: string[];
}

const distance = (a: BoardPoint, b: BoardPoint) => Math.hypot(a.x - b.x, a.y - b.y);
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

// Keep distinct physical pads of one logical signal distinct until copper joins them.
export function routeGroups(board: BoardDocument, kernel: PolygonKernel,
  geometry = boardCopperGeometry(board, { includeApertures: false }),
  zones: Pick<BoardZoneGeometry, 'fills'> = boardZoneGeometry(board, kernel, geometry)) {
  const islands = connectedCopperIslands(kernel, [...geometry.features, ...zones.fills], geometry.drills);
  const tracks = new Map(board.tracks?.map(t => [t.id, t]));
  const groups: ConnectionGroup[] = [];
  for (const island of islands) {
    const nets = new Map<string, ConnectionGroup>();
    const seen = new Set<string>();
    for (const { feature: f } of island) {
      if (!f.netId || seen.has(f.id)) continue;
      seen.add(f.id);
      const group = nets.get(f.netId) ?? { netId: f.netId, contacts: [], terminals: [] } as ConnectionGroup;
      nets.set(f.netId, group);
      const terminal = f.terminalId && f.id.slice(0, f.id.lastIndexOf(':'));
      if (terminal && !group.terminals.includes(terminal)) group.terminals.push(terminal);
      if (f.anchor && (terminal || f.kind === 'via'))
        group.contacts.push({ featureId: f.id, position: f.anchor, layer: f.layerId, terminal });
      const track = tracks.get(f.id);
      if (track && !track.reviewRequired) for (const position of [track.start, track.end])
        group.contacts.push({ featureId: track.id, position, layer: track.layerId });
    }
    for (const group of nets.values()) if (group.terminals.length) groups.push(group);
  }
  for (const link of geometry.assemblyLinks) {
    if (!link.fitted) continue;
    const [a,b] = link.terminals.map(key => groups.find(g => g.terminals.includes(key)));
    if (a && b && a !== b && a.netId === b.netId) {
      a.contacts.push(...b.contacts);
      a.terminals.push(...b.terminals);
      groups.splice(groups.indexOf(b), 1);
    }
  }
  for (const g of groups) g.terminals.sort();
  return groups.sort((a,b) => compare(a.terminals[0], b.terminals[0]));
}

export function openConnections(groups: readonly ConnectionGroup[]) {
  const nets = new Map<string, ConnectionGroup[]>();
  for (const group of groups) {
    if (!nets.has(group.netId)) nets.set(group.netId, []);
    nets.get(group.netId).push(group);
  }
  const connections: OpenConnection[] = [];
  for (const [netId, list] of nets) {
    if (list.length < 2) continue;
    const nearest = new Map<ConnectionGroup, { wire: OpenConnection; length: number }>();
    let current = list[0];
    const remaining = new Set(list.slice(1));
    while (remaining.size) {
      for (const group of remaining) {
        for (const a of current.contacts) {
          if (!a.terminal) continue;
          for (const b of group.contacts) {
            if (!b.terminal) continue;
            const length = distance(a.position, b.position);
            if (length >= (nearest.get(group)?.length ?? Infinity)) continue;
            nearest.set(group, { length, wire: { netId, from: a.terminal, to: b.terminal,
              start: a.position, end: b.position, id: [a.terminal, b.terminal].sort().join('/') } });
          }
        }
      }
      if (!nearest.size) break;
      const [next, best] = [...nearest].reduce((a,b) => a[1].length <= b[1].length ? a : b);
      connections.push(best.wire);
      current = next;
      remaining.delete(next);
      nearest.delete(next);
    }
  }
  return connections.sort((a,b) => distance(a.start, a.end) - distance(b.start, b.end) || compare(a.id, b.id));
}

export function connectionPairs(groups: readonly ConnectionGroup[], connection: OpenConnection,
  layers: readonly CopperLayer['id'][]) {
  const contacts = (key: string) => groups.find(g => g.netId === connection.netId && g.terminals.includes(key))
    ?.contacts.filter(c => layers.includes(c.layer)) ?? [];
  const from = contacts(connection.from), to = contacts(connection.to);
  const rank = (a: Contact, b: Contact) => distance(a.position, b.position) +
    (a.layer === b.layer ? 0 : 3e6) + (a.layer === 'top' ? 0 : 1);
  // Keep only a small set even on nets with thousands of segments.
  const pairs: { start: Contact; end: Contact; score: number }[] = [];
  for (const start of from) for (const end of to) {
    const score = rank(start, end);
    if (pairs.length === 6 && score >= pairs[5].score) continue;
    pairs.push({ start, end, score });
    pairs.sort((a,b) => a.score - b.score);
    if (pairs.length > 6) pairs.pop();
  }
  return pairs;
}
