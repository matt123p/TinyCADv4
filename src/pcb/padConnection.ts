import type { BoardDocument } from './board';
import { addStandaloneNet, assignStandaloneSignal } from './standaloneCircuit';

export interface PadSignal {
  componentId: string;
  signalId: string;
  netId?: string;
}

export function padSignal(board: BoardDocument, componentId: string, padId: string): PadSignal {
  const component = board.components?.find(c => c.id === componentId);
  const device = board.deviceDefinitions?.find(d => d.id === component?.deviceId);
  const assignment = device?.assignments.find(a => a.padId === padId);
  if (assignment?.kind !== 'signal') throw new Error('Choose an electrical pad.');
  const signalId = assignment.signalId;
  const netId = component.signals?.find(s => s.signalId === signalId)?.netId;
  if (!netId && (board.sourceCircuit || board.appliedCircuit))
    throw new Error('This pin has no connection in the circuit. Edit the schematic first.');
  return { componentId, signalId, netId };
}

// Never change a signal on the actual document before copper has been checked.
export function startPadConnection(board: BoardDocument, source: PadSignal) {
  if (source.netId) return { board, netId: source.netId };
  const names = new Set(board.nets?.flatMap(net => [net.name, ...net.aliases ?? []].map(name => name.toUpperCase())));
  let next = 1;
  while (names.has('N' + next)) next++;
  const draft = addStandaloneNet(board, 'N' + next);
  const netId = draft.nets.at(-1).id;
  return { board: assignStandaloneSignal(draft, source.componentId, source.signalId, netId), netId };
}

export function completePadConnection(
  board: BoardDocument, draft: BoardDocument, netId: string, source?: PadSignal,
  target?: PadSignal, destinationNet = target?.netId,
) {
  if (target && source?.componentId === target.componentId && source.signalId === target.signalId)
    throw new Error('Choose another electrical signal.');
  if (destinationNet && destinationNet !== netId) {
    if (!source || source.netId) throw new Error('These pads belong to different nets. Choose a matching pad.');
    return { board: assignStandaloneSignal(board, source.componentId, source.signalId, destinationNet), netId: destinationNet };
  }
  if (!netId) throw new Error('Choose a starting pad.');
  return { board: target && !target.netId
    ? assignStandaloneSignal(draft, target.componentId, target.signalId, netId) : draft, netId };
}
