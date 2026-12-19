import { drawingFirstEnabled } from './boardDrawingMode';
import { BoardHistory, createBoard } from '../pcb/board';
import type { BoardDocument, BoardOperation } from '../pcb/board';
import type { ProjectBoardCircuit } from './projectBoardWorkspace';
import type { ProjectCircuitInput } from '../pcb/boardParity';
import { decodeBoard, encodeBoard } from '../pcb/boardCodec';
import {
  movePlacedComponent,
  movePlacedGroup,
  placeUnplacedComponent,
} from '../pcb/boardPlacement';
import type { PlacementGroupOperation } from '../pcb/boardPlacement';
import type { CurrentFile } from '../state/stores/altStoreReducer';
import type { BoardWorkspaceProbe } from './projectPcbProbe';
import type { boardPadSources } from '../pcb/boardPadSources';
import { digest } from '../util/sha256';

export interface BoardWorkspaceDocument {
  session: BoardWorkspaceSession;
  projectRootId?: string;
  fileId?: string;
  folderId?: string;
  ancestorIds?: readonly string[];
  reloadProjectBoard?(): Promise<BoardWorkspaceDocument>;
  probe?: BoardWorkspaceProbe;
  onProbe?: (
    source: ReturnType<typeof boardPadSources>[number]['source'],
  ) => void;
}

export type BoardPlacementInput = Parameters<typeof placeUnplacedComponent>[2];
export interface BoardWorkspaceSession {
  readonly path: string;
  readonly file?: CurrentFile;
  readonly busy: boolean;
  readonly key?: string;
  readonly savedVersion?: string;
  readonly projectId?: string;
  readonly board: BoardDocument;
  readonly circuit?: import('../pcb/circuitSnapshot').CircuitSnapshot;
  readProjectCircuit?(board: BoardDocument, source?: 'saved'): Promise<ProjectCircuitInput>;
  readonly projectCircuit?: ProjectBoardCircuit;
  place(
    componentId: string,
    placement: BoardPlacementInput,
  ): Promise<BoardDocument>;
  moveGroup(
    componentIds: readonly string[],
    operation: PlacementGroupOperation,
  ): Promise<BoardDocument>;
  readonly dirty: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly canSaveAs: boolean;
  subscribeChange(listener: () => void): () => void;
  commit(candidate: BoardDocument): BoardDocument;
  apply(operations: readonly BoardOperation[]): BoardDocument;
  undo(): BoardDocument;
  redo(): BoardDocument;
  save(saveAs?: boolean): Promise<void>;
}

export async function validatedBoardPlacement(
  board: BoardDocument,
  componentId: string,
  placement: BoardPlacementInput,
) {
  const next = board.footprints?.some(
    ({ componentId: id }) => id === componentId,
  )
    ? movePlacedComponent(board, componentId, placement)
    : await placeUnplacedComponent(board, componentId, placement);
  return reviewPlacement(board, next);
}

async function reviewPlacement(board: BoardDocument, next: BoardDocument) {
  if (board === next) return board;
  const { reviewCircuitCopper } = await import('../pcb/circuitEcoCopper');
  const result = await reviewCircuitCopper(board, next, async () =>
    (await import('./projectPcbKernel')).projectPcbKernel(),
  );
  if (result.shorts.length || result.affected.length)
    throw new Error(
      'This placement affects existing copper. Review it before placing the component.',
    );
  return result.candidate;
}

interface BoardWorkspaceStorage {
  path(): string;
  file?(): CurrentFile;
  key?: string;
  version?(): string;
  projectId?: string;
  write(board: BoardDocument, saveAs?: boolean): Promise<void>;
  saved: boolean;
  canSaveAs?: boolean;
  circuit?: BoardWorkspaceSession['circuit'];
  readProjectCircuit?: BoardWorkspaceSession['readProjectCircuit'];
}

export function editableBoardWorkspace(
  initial: BoardDocument,
  storage: BoardWorkspaceStorage,
): BoardWorkspaceSession {
  const history = new BoardHistory(initial);
  let savedEdit = storage.saved ? history.editId : undefined;
  let writing = false;
  const changeListeners = new Set<() => void>();
  const notifyChange = () => changeListeners.forEach((listener) => listener());

  function changed(board: BoardDocument) {
    if (!writing) notifyChange();
    return board;
  }

  function assertIdle() {
    if (writing)
      throw new Error('Wait for the current PCB operation to finish.');
  }

  return {
    get file() { return storage.file?.(); },
    get busy() { return writing; },
    get key() {
      return storage.key;
    },
    projectId: storage.projectId,
    readProjectCircuit: storage.readProjectCircuit,
    subscribeChange(listener) {
      changeListeners.add(listener);
      return () => {
        changeListeners.delete(listener);
      };
    },
    get savedVersion() {
      return storage.version?.();
    },
    get path() {
      return storage.path();
    },
    get board() {
      return history.board;
    },
    get circuit() {
      return history.board.appliedCircuit ?? storage.circuit;
    },
    get dirty() {
      return savedEdit !== history.editId;
    },
    get canUndo() {
      return history.canUndo;
    },
    get canRedo() {
      return history.canRedo;
    },
    canSaveAs: !!storage.canSaveAs,
    commit(candidate) {
      assertIdle();
      if (candidate.revision !== history.board.revision)
        throw new Error(
          'The PCB changed while editing. Review the edit again.',
        );
      return changed(history.commit(candidate));
    },
    apply(operations) {
      assertIdle();
      return changed(
        history.apply({
          apiVersion: 1,
          boardId: history.board.boardId,
          expectedRevision: history.board.revision,
          operations,
        }),
      );
    },
    undo() {
      assertIdle();
      return changed(history.undo(history.board.revision));
    },
    redo() {
      assertIdle();
      return changed(history.redo(history.board.revision));
    },
    async place(componentId, placement) {
      assertIdle();
      writing = true;
      try {
        const next = await validatedBoardPlacement(
          history.board,
          componentId,
          placement,
        );
        return next === history.board ? next : changed(history.commit(next));
      } finally {
        writing = false;
        notifyChange();
      }
    },
    async moveGroup(componentIds, operation) {
      assertIdle();
      writing = true;
      try {
        const before = history.board;
        const next = await reviewPlacement(
          before,
          movePlacedGroup(before, componentIds, operation),
        );
        if (next === before) return before;
        return changed(history.commit(next));
      } finally {
        writing = false;
        notifyChange();
      }
    },
    async save(saveAs) {
      assertIdle();
      writing = true;
      try {
        const board = history.board;
        await storage.write(board, saveAs);
        savedEdit = history.editId;
      } finally {
        writing = false;
        notifyChange();
      }
    },
  };
}

export function newBoard() {
  const preview = drawingFirstEnabled();
  const [width, height] = preview ? [40e6, 22e6] : [100e6, 80e6];
  const board = createBoard('Untitled PCB', 2, [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ]);
  if (!preview) return board;
  return {
    ...board, requiredFeatures: [...board.requiredFeatures, 'fabrication-settings' as const],
    fabrication: { profileId: 'classroom-v1' as const, thicknessNm: 1_600_000 },
  };
}

export function newBoardFile() {
  return encodeBoard(newBoard());
}

// Keep the desktop file digest distinct from the opaque version supplied by a workspace provider.
function standaloneBoard(board: BoardDocument, initialFile: CurrentFile, initialVersion?: string) {
  let file = initialFile;
  let version = initialVersion;
  return editableBoardWorkspace(board, {
    path: () => file.name,
    file: () => file,
    version: () => version,
    get key() {
      return file.id ? JSON.stringify(['pcb-file', typeof file.id === 'string' ? file.id : file.name, board.boardId]) : undefined;
    },
    saved: initialVersion !== undefined,
    canSaveAs: true,
    async write(next, saveAs) {
      const bytes = await encodeBoard(next);
      const hash = await digest(bytes);
      const target = saveAs ? { ...file, id: null, projectVersion: undefined } : file;
      if (process.env.TARGET_SYSTEM === 'workspace' ||
          (process.env.TARGET_SYSTEM === 'web' && typeof file.id === 'string')) {
        const { saveWorkspaceFile } = await import('./workspace/workspaceFiles');
        const result = await saveWorkspaceFile(bytes, target);
        file = { ...result, projectVersion: result.version };
        version = result.version;
      } else {
        const { userManager } = await import('./files');
        const saved = await userManager.saveFile(bytes, target, target.id ? version : undefined);
        file = { ...target, ...saved };
        version = hash;
      }
    },
  });
}

export async function openStandaloneBoard(bytes: ArrayBuffer | Uint8Array, file: CurrentFile) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const [board, version] = await Promise.all([decodeBoard(data), file.projectVersion ?? digest(data)]);
  return standaloneBoard(board, file, version);
}

export function newStandaloneBoard(board = newBoard()) {
  return standaloneBoard(board, { name: 'Untitled.dpn', id: null });
}
