import { isProjectFile, validProjectName } from '../../shared/projectFiles';
import { isDrawingFile } from '../../shared/drawingFiles';
import { decodeProjectDrawing, encodeDrawing } from './dsnCodec';
import { decodeProjectSettings } from '../pcb/projectSettings';
import { childPath } from './hierarchyDrawing';
import { buildHierarchicalNetlist } from '../pcb/hierarchicalNetlist';
import { buildHierarchicalCircuitSnapshot } from '../pcb/hierarchicalSnapshot';
import type { BoardDocument } from '../pcb/board';
import { decodeBoard, encodeBoard } from '../pcb/boardCodec';
import { editableBoardWorkspace, newStandaloneBoard, newBoard } from './boardWorkspace';
import { reviewCircuitChanges } from './boardDrawingMode';
import type { BoardWorkspaceSession } from './boardWorkspace';
import { projectRequest } from './projects';
import { projectFilesChanged } from './projectStorage';
import { readProjectNetlist } from './boardCircuitSource';
import { applyCircuitEco, previewCircuitEco } from '../pcb/circuitEco';
import { applyBackAnnotation, previewBackAnnotation } from '../pcb/referenceEco';
import { projectPcbKernel } from './projectPcbKernel';
import type { dsnDrawing } from '../model/dsnDrawing';
import type { CircuitSnapshot } from '../pcb/circuitSnapshot';

type BoardFile = { id: string; name: string; folder: string; path: string };
type SyncContext = {
  active(): boolean;
  live?(id: string): { drawing: dsnDrawing; revision: number; dirty: boolean };
  canWriteSchematic(id: string): boolean;
  schematicWritten(id: string): void;
};
type Version = { id: string; version: string; live?: ReturnType<SyncContext['live']> };
type CircuitRead = {
  path: string;
  snapshot: CircuitSnapshot;
  files: Version[];
  schematic?: { drawing: dsnDrawing; location: Version };
};
type SyncResult = { message: string; review?: boolean; stamp?: string };

export interface ProjectBoardCircuit {
  source(board: BoardDocument): string | undefined;
  choices(): Promise<string[]>;
  read(board: BoardDocument, path: string): Promise<CircuitRead>;
  verify(read: CircuitRead): Promise<boolean>;
  refresh(force?: boolean): Promise<SyncResult | undefined>;
}

const isCircuitSource = (name: string) => isDrawingFile(name) || /\.net$/i.test(name);
const isNetlist = (name: string) => /\.net$/i.test(name);

export async function openProjectBoardFile(file: BoardFile, root: string, context: SyncContext, draftSource?: string) {
  const separator = root.includes('\\') ? '\\' : '/';
  const prefix = root.replace(/[\\/]$/, '') + separator;
  function idFor(path: string) {
    const segments = path.split('/');
    if (!segments.every(validProjectName)) throw new Error('The circuit source must be inside the current project.');
    return prefix + segments.join(separator);
  }
  const boardPath = file.path.replaceAll('\\', '/');
  if (idFor(boardPath) !== file.id) throw new Error('The PCB must be inside the current project.');
  const saved = draftSource ? undefined : await projectRequest({ operation: 'read', id: file.id });
  let version = saved?.version;
  const initial = saved ? await decodeBoard(saved.data) : { ...newBoard(), circuitLink: draftSource };

  // Existing project settings can still identify a schematic for older boards.
  let project: ReturnType<typeof decodeProjectSettings> | undefined;
  const markers = await projectRequest({ operation: 'list', folder: root, tree: true });
  for (const marker of markers.filter(({ name, folder, unsupported }) => !folder && !unsupported && isProjectFile(name))) {
    const { data } = await projectRequest({ operation: 'read', id: marker.id });
    if (!/<SETTINGS[\s>]/.test(new TextDecoder().decode(data))) continue;
    const settings = decodeProjectSettings(data);
    if (settings.entries.some(({ kind, id, path }) =>
        kind === 'board' && id === initial.boardId && path.toLowerCase() === boardPath.toLowerCase())) {
      project = settings;
      break;
    }
  }
  const association = project?.associations?.find(({ board }) => board === initial.boardId);
  const schematics = project?.entries.filter(({ kind }) => kind === 'schematic') ?? [];
  const legacySource = schematics.find(({ id }) => id === (association?.schematic ?? initial.sourceCircuit?.documentId));
  const source = (board: BoardDocument) => board.circuitLink ?? legacySource?.path ??
    (reviewCircuitChanges() ? Object.values(board.appliedCircuit?.sources ?? {})
      .find(s => s.documentId === board.sourceCircuit?.documentId && s.instancePath.length === 0)?.documentPath : undefined);

  async function verify(read: CircuitRead) {
    const versions = await Promise.all(read.files.map(({ id }) => projectRequest({ operation: 'fingerprint', id })));
    return read.files.every(({ version, live, id }, index) => {
      if (version !== versions[index]) return false;
      if (!reviewCircuitChanges() || !isDrawingFile(id)) return true;
      const current = context.live?.(id);
      return current?.revision === live?.revision && current?.drawing === live?.drawing;
    });
  }

  async function read(board: BoardDocument, path: string): Promise<CircuitRead> {
    if (!isCircuitSource(path)) throw new Error('Choose a project schematic or Protel netlist.');
    const previous = board.appliedCircuit;
    const id = idFor(path);
    const files: Version[] = [];
    async function readFile(id: string) {
      const entry = await projectRequest({ operation: 'read', id });
      files.push({ id, version: entry.version, live: reviewCircuitChanges() ? context.live?.(id) : undefined });
      return entry.data;
    }
    if (isNetlist(path)) {
      const snapshot = await readProjectNetlist(new TextDecoder().decode(await readFile(id)), path, previous);
      return { path, snapshot, files };
    }

    async function readDrawing(path: string, documentId?: string) {
      const bytes = await readFile(idFor(path));
      const original = files.at(-1).live?.drawing ?? await decodeProjectDrawing(bytes, path);
      return { path, drawing: documentId ? { ...original, documentId } : original };
    }

    const top = await readDrawing(path, legacySource?.path === path ? legacySource.id : undefined);
    const graph = await buildHierarchicalNetlist(top, (parent, link) => {
      const target = link.documentId && schematics.find(({ id }) => id === link.documentId);
      return target ? readDrawing(target.path, target.id) : readDrawing(childPath(link, parent.path));
    });
    const { snapshot } = await buildHierarchicalCircuitSnapshot(graph, {
      documentId: top.drawing.documentId,
      revision: (previous?.revision ?? 0) + 1,
      previous: previous?.nets,
    });
    return { path, snapshot, files, schematic: { drawing: top.drawing, location: files[0] } };
  }

  async function choices() {
    const paths: string[] = [];
    const pending = [root];
    while (pending.length) {
      const folder = pending.pop();
      for (const item of await projectRequest({ operation: 'list', folder, tree: true })) {
        if (item.unsupported || item.name.startsWith('.') || !item.id.startsWith(prefix)) continue;
        if (item.folder) pending.push(item.id);
        else if (isCircuitSource(item.name))
          paths.push(item.id.slice(prefix.length).replaceAll('\\', '/'));
      }
    }
    return paths.sort((first, second) => first.localeCompare(second));
  }

  const session = draftSource ? newStandaloneBoard(initial) : editableBoardWorkspace(initial, {
    key: JSON.stringify(['pcb-project-file', file.id, initial.boardId]),
    projectId: project?.projectId,
    path: () => file.path,
    version: () => version,
    saved: true,
    async write(candidate) {
      const data = await encodeBoard(candidate);
      const next = await projectRequest({
        operation: 'write', id: file.id, name: file.name, folder: file.folder, data, version,
      });
      version = next.version;
      window.dispatchEvent(new Event(projectFilesChanged));
    },
    async readProjectCircuit(board) {
      const path = source(board);
      if (!path) return { state: 'unlinked' };
      try {
        const circuit = await read(board, path);
        if (!await verify(circuit)) throw new Error('The circuit source changed while it was being read. Refresh again.');
        return { state: 'resolved', snapshot: circuit.snapshot, applied: board.appliedCircuit };
      } catch (error) {
        return { state: 'unavailable', detail: error instanceof Error ? error.message : String(error) };
      }
    },
  });

  let running: Promise<SyncResult | undefined> | undefined;
  let checked: { board: BoardDocument; circuit: CircuitRead; result: SyncResult } | undefined;
  async function sync(force: boolean): Promise<SyncResult | undefined> {
    const board = session.board;
    const path = source(board);
    if (!path || session.busy || !context.active()) return;
    if (!force && checked?.board === board && !!checked.result.stamp === reviewCircuitChanges() &&
        await verify(checked.circuit)) return checked.result;

    let circuit = await read(board, path);
    if (!await verify(circuit) || !context.active() || session.board !== board || session.busy) return;
    if (board.appliedCircuit && board.appliedCircuit.documentId !== circuit.snapshot.documentId)
      return { message: 'The linked source has a different circuit identity. Review it to update the link.', review: true };
    if (reviewCircuitChanges()) {
      const review = await previewCircuitEco(board, board.appliedCircuit, circuit.snapshot, {
        loadKernel: projectPcbKernel, allowBackAnnotation: false,
      });
      const stamp = JSON.stringify(circuit.files.map(f => [f.id, f.version, f.live?.revision]));
      const result = review.unchanged ? { stamp, message: 'Linked circuit is up to date.' } :
        { stamp, message: 'Circuit changes available', review: true };
      checked = { board, circuit, result };
      return result;
    }
    const schematic = circuit.schematic;
    if (schematic && board.appliedCircuit?.documentId === circuit.snapshot.documentId) {
      const applied = board.appliedCircuit;
      const references = new Map(applied.components.map(({ id, reference }) => [id, reference]));
      const referenceChanged = board.components?.some(({ id, logicalId, reference }) => {
        const prior = references.get(logicalId ?? id);
        return prior !== undefined && reference !== prior;
      });
      if (referenceChanged) {
        const preview = previewBackAnnotation(schematic.drawing, board, applied, circuit.snapshot);
        if (!preview.canApply)
          return { message: preview.errors.join(' ') || 'PCB and schematic references conflict. Resolve the references before refreshing.' };
        const { id, version } = schematic.location;
        if (preview.changes.some(({ schematic, result }) => schematic !== result)) {
          if (!context.canWriteSchematic(id))
            return { message: 'Save or close the schematic before applying PCB reference changes.' };
          const annotation = applyBackAnnotation(schematic.drawing, board, applied, circuit.snapshot);
          const data = await encodeDrawing(annotation.drawing, /\.dzn$/i.test(path) ? 'zip-v1' : 'xml');
          if (!await verify(circuit) || reviewCircuitChanges() || !context.active() || !context.canWriteSchematic(id) ||
              session.board !== board || session.busy) return;
          await projectRequest({
            operation: 'write', id, name: path.split('/').pop(),
            folder: id.slice(0, id.lastIndexOf(separator)), data, version,
          });
          context.schematicWritten(id);
          if (!context.active() || session.board !== board || session.busy) return;
          circuit = await read(board, path);
        }
      }
    }

    const review = await previewCircuitEco(board, board.appliedCircuit, circuit.snapshot, {
      loadKernel: projectPcbKernel,
      allowBackAnnotation: !isNetlist(path),
    });
    if (review.conflicts.length || review.duplicateReferences.length || review.affectedCopper.length ||
        review.shorts.length || review.opens.length || review.unresolved.some(({ id }) =>
          review.candidate.components?.some((part) => part.logicalId === id && part.deviceId))) {
      const result = { message: 'Circuit changes are ready for review. Choose Refresh linked circuit to review them.', review: true };
      checked = { board, circuit, result };
      return result;
    }
    if (!await verify(circuit) || reviewCircuitChanges() || !context.active() || session.board !== board || session.busy) return;
    const updated = applyCircuitEco(board, review, { allowUnassigned: true });
    if (updated !== board) {
      const saveAutomatically = !session.dirty && !!board.circuitLink;
      session.commit({ ...updated, circuitLink: path, revision: board.revision });
      if (saveAutomatically) await session.save();
    }
    const result = { message: updated === board ? 'Linked circuit is up to date.' : 'PCB updated from its linked circuit.' };
    checked = { board: session.board, circuit, result };
    return result;
  }

  if (draftSource) {
    const proposed = await read(initial, draftSource);
    const { matchStarterParts } = await import('./starterReviewedDevices');
    const selectedDevices = await matchStarterParts(proposed.snapshot);
    const review = await previewCircuitEco(initial, undefined, proposed.snapshot, {
      selectedDevices, loadKernel: projectPcbKernel, allowBackAnnotation: false,
    });
    if (!await verify(proposed)) throw new Error('The circuit changed. Open the PCB again.');
    session.commit({ ...applyCircuitEco(initial, review, { allowUnassigned: true }), revision: initial.revision });
  }

  return Object.assign(session, {
    projectCircuit: {
      source, choices, read, verify,
      async refresh(force = false) {
        if (force && running) await running;
        running ??= sync(force).catch((error) => ({
          message: (reviewCircuitChanges() ? 'Snapshot · ' : '') + (error instanceof Error ? error.message : String(error)),
        })).finally(() => { running = undefined; });
        return running;
      },
    } satisfies ProjectBoardCircuit,
  });
}
