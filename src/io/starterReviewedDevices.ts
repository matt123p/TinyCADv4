import type { CircuitSnapshot } from '../pcb/circuitSnapshot';
import type { CircuitDeviceSelection } from '../pcb/circuitEco';
import { readStarterFootprints, readStarterDevices } from '../pcb/starterCatalogue';
import type { DeviceRevision } from '../pcb/deviceLibrary';
import { starterPcbLibrary } from './starterPcbLibrary';

let reviewed: Promise<DeviceRevision[]>;

export function starterReviewedDevices(): Promise<DeviceRevision[]> {
  reviewed ??= starterPcbLibrary()
    .then(readStarterDevices)
    .catch((error) => {
      reviewed = undefined;
      throw error;
    });
  return reviewed;
}

// Bind only an exact package with a bijection between numbered pads and schematic pins.
export async function matchStarterParts(snapshot: CircuitSnapshot) {
  const selected = new Map<string, CircuitDeviceSelection>();
  const devices = await starterReviewedDevices();
  const entries = readStarterFootprints(await starterPcbLibrary());
  for (const part of snapshot.components) {
    if (!part.packageHint || part.role === 'virtual' || part.role === 'off-board') continue;
    const entry = entries.find(e => e.id === part.packageHint);
    const matches = devices.filter(({ definition: d }) =>
      d.footprint.id === entry?.footprint.definition.id || d.packageNames.includes(part.packageHint));
    if (matches.length !== 1) continue;
    const [revision] = matches;
    const { terminals, footprint, assignments } = revision.definition;
    const bindings = terminals.flatMap(t => {
      const labels = assignments.flatMap(a => a.kind === 'signal' && a.signalId === t.id
        ? [footprint.pads.find(p => p.id === a.padId)?.label] : []);
      const signals = part.signals.filter(s => s.number && labels.includes(s.number));
      return signals.length === 1 ? [{ terminalId: t.id, signalId: signals[0].id }] : [];
    });
    if (bindings.length === terminals.length && new Set(bindings.map(b => b.signalId)).size === part.signals.length &&
        bindings.length === part.signals.length) selected.set(part.id, { revision, bindings });
  }
  return selected;
}
