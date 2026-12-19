import { dsnSymbol } from '../model/dsnItem';
import { ComposeIsland, ComposeProblem, ComposeTerminal } from './composeProblem';
import { pins } from './geometry';

type TerminalPin = Extract<ComposeTerminal, { kind: 'pin' }>;
const terminals = (net: ComposeIsland) => net.terminals.filter((port) => port.kind === 'pin');
const named = (net: ComposeIsland, regex: RegExp) =>
  net.terminals.some((port) => port.kind === 'point' && regex.test(port.name ?? ''));
const isPart = (item: dsnSymbol, prefix: string) => item._symbol.ref.value.replace(/\?/g, '') === prefix;
const input = /^(?:in(?:put)?|vin|signal[_ -]?in)(?:$|[_ -]|\d)/i;
const returnNet = /^(?:gnd|ground|vss|0)$/i;

export interface ComposeGroup {
  kind: 'feedback' | 'common-emitter' | 'channels';
  members: number[];
  /** Offsets relative to a stage's signal-path column. */
  columns: Map<number, number>;
  /** Vertical lanes in drawing coordinates, measured in routing gaps. */
  lanes: Map<number, number>;
}

export function recognizeComposeGroups(problem: ComposeProblem): ComposeGroup[] {
  const movable = new Map(problem.movable.map((symbol) => [symbol._id, symbol]));
  const nets = problem.islands.filter((net) => !net.frozen && net.boundaries.length === 0);
  const pinNets = new Map<number, { pin: TerminalPin; net: ComposeIsland }[]>();
  for (const net of nets) for (const pin of terminals(net)) {
    const existing = pinNets.get(pin.id) ?? [];
    existing.push({ pin, net });
    pinNets.set(pin.id, existing);
  }
  const resistors = (net: ComposeIsland, except = -1) => terminals(net)
    .map(({ id }) => movable.get(id))
    .filter((item) => item && item._id !== except && isPart(item, 'R') && pins(item).length === 2);

  const groups: ComposeGroup[] = [];
  const claimed = new Set<number>();
  const addGroup = (group: ComposeGroup) => {
    if (group.members.some((id) => claimed.has(id))) return;
    group.members.forEach((id) => claimed.add(id));
    groups.push(group);
  };
  for (const [id, connections] of pinNets) {
    if (!movable.has(id)) continue;
    for (const { pin: inv, net: summing } of connections) {
      if (inv.electrical !== 0 || !/^(?:\d*IN[-−]|[-−]IN|[-−]|INV(?:ERTING)?)$/i.test(inv.name.trim())) continue;
      const returns = connections.filter(({ pin }) => pin.electrical === 1)
        .flatMap(({ net }) => resistors(summing).filter((r) =>
          net !== summing && terminals(net).some((p) => p.id === r._id)));
      if (returns.length !== 1) continue;
      const [feedback] = returns;
      const series = resistors(summing, feedback._id).filter((r) =>
        pinNets.get(r._id)?.some(({ net }) => net !== summing && named(net, input)));
      if (series.length !== 1) continue;
      addGroup({ kind: 'feedback', members: [id, series[0]._id, feedback._id],
        columns: new Map([[id, 1], [series[0]._id, 0], [feedback._id, 1]]),
        lanes: new Map([[feedback._id, -1]]),
      });
    }
  }
  for (const [id, connections] of pinNets) {
    const item = movable.get(id);
    if (!item || !isPart(item, 'Q') || !/\b(?:NPN|2N3904|2N2222|BC547)\b/i.test(item._symbol.name.value)) continue;
    const at = (regex: RegExp) => connections.find(({ pin }) => regex.test(pin.name.trim()))?.net;
    const base = at(/^(?:B|BASE)$/i), collector = at(/^(?:C|COLLECTOR)$/i), emitter = at(/^(?:E|EMITTER)$/i);
    if (!base || !collector || !emitter || new Set([base, collector, emitter]).size !== 3) continue;
    if (!named(emitter, returnNet)) continue;
    const load = resistors(collector).filter((r) => pinNets.get(r._id)?.some(
      ({ net }) => net !== collector && net.terminals.some((port) => port.kind === 'point' && port.power) && !named(net, returnNet),
    ));
    const bias = resistors(base).filter((r) => pinNets.get(r._id)?.some(({ net }) => net !== base && named(net, input)));
    if (load.length !== 1 || bias.length !== 1 || load[0]._id === bias[0]._id) continue;
    addGroup({ kind: 'common-emitter', members: [id, bias[0]._id, load[0]._id],
      columns: new Map([[id, 1], [bias[0]._id, 0], [load[0]._id, 1]]),
      lanes: new Map([[load[0]._id, -1]]),
    });
  }
  const channels: { id: number; number: number; definition: string }[] = [];
  for (const [id, connections] of pinNets) {
    if (!movable.has(id) || claimed.has(id)) continue;
    const names = connections.flatMap(({ net }) =>
      net.terminals.flatMap((port) => port.kind === 'point' ? [port.name ?? ''] : []));
    const entry = names.map((name) => /^IN[_ -]?(\d+)$/i.exec(name)?.[1]).filter(Boolean);
    if (entry.length !== 1 || !names.some((name) => new RegExp(`^OUT[_ -]?${entry[0]}$`, 'i').test(name))) continue;
    channels.push({ id, number: Number(entry[0]), definition: movable.get(id)._symbol.uid });
  }
  const channelGroups = new Map<string, typeof channels>();
  for (const channel of channels) {
    const matching = channelGroups.get(channel.definition) ?? [];
    matching.push(channel);
    channelGroups.set(channel.definition, matching);
  }
  for (const matching of channelGroups.values()) {
    if (matching.length < 2 || new Set(matching.map(({ number }) => number)).size !== matching.length) continue;
    const members = matching.sort((a, b) => a.number - b.number).map(({ id }) => id);
    addGroup({ kind: 'channels', members, columns: new Map(members.map((id) => [id, 0])), lanes: new Map() });
  }
  return groups;
}
