import type { BoardDocument } from './board';
import type { BoardCheckReport } from './boardChecks';
import type { ProjectCircuitInput } from './boardParity';
import type { BoardCamPreview } from './boardCam';
import type { exportKicadBoard } from './kicadBoardExport';
import type { BoardInspection } from './boardInspection';
import type { OpenConnection } from './autoRoutePlan';
import type { RoutingRequest, RouteCandidate, RoutingProgress } from './autoRouteCandidate';
import { routingInput } from './autoRouteCandidate';
import type { BoardZoneGeometry } from './boardZoneGeometry';
import type { ManualTrackEdit } from './trackEdits';
import type { RouteCleanupChange, RouteCleanupResult } from './routeCleanup';
import type { ManualRoute } from './manualBoardRouting';
import { applyBoardRoutingEdit, applyRouteCleanupChange } from './boardRouting';
import type { BoardRoutingEdit } from './boardRouting';
import { unpackRouteClearance } from './routeClearanceTransfer';
import type { RouteClearanceTransfer } from './routeClearanceTransfer';

type BoardGeometryInput = Omit<BoardDocument, 'modelAssets'> & { modelAssets?: never };

function withoutModels(board: BoardDocument): BoardGeometryInput {
  const { modelAssets: _modelAssets, ...geometry } = board;
  return geometry;
}

type BoardWorkerInput =
  | { kind: 'auto-route'; board: BoardDocument; task: RoutingRequest }
  | { kind: 'stop-auto-route' }
  | { kind: 'route'; board: BoardDocument; route: ManualRoute }
  | { kind: 'route-clearance'; board: BoardGeometryInput; route: Pick<ManualRoute, 'netId' | 'widthNm' | 'replaceTrack'> }
  | { kind: 'track-edit'; board: BoardDocument; edit: ManualTrackEdit }
  | { kind: 'cleanup'; board: BoardDocument; netId: string }
  | { kind: 'geometry'; board: BoardGeometryInput }
  | { kind: 'inspect' | 'kicad'; board: BoardDocument }
  | {
      kind: 'check' | 'cam';
      board: BoardDocument;
      projectCircuit?: ProjectCircuitInput;
    };

type BoardWorkerRequest = BoardWorkerInput & { id: number; measureMemory?: boolean };

type BoardWorkerResponse =
  | { id: number; kind: 'routing-progress'; progress: RoutingProgress }
  | { id: number; kind: 'routing-result'; candidate: RouteCandidate }
  | { id: number; kind: 'routing-edit'; change: BoardRoutingEdit }
  | { id: number; kind: 'route-clearance'; geometry: RouteClearanceTransfer }
  | { id: number; kind: 'cleanup'; change: RouteCleanupChange }
  | {
      id: number;
      kind: 'geometry';
      airwires: OpenConnection[];
      zones: BoardZoneGeometry;
    }
  | { id: number; kind: 'check'; report: BoardCheckReport; wasmMemoryBytes?: number }
  | { id: number; kind: 'cam'; preview: BoardCamPreview }
  | { id: number; kind: 'inspect'; inspection: BoardInspection }
  | {
      id: number;
      kind: 'kicad';
      output: Awaited<ReturnType<typeof exportKicadBoard>>;
    }
  | { id: number; kind: 'error'; error: string };

export type { BoardWorkerRequest, BoardWorkerResponse };

export function createBoardWorker() {
  const worker = new Worker(new URL('./board.worker.ts', import.meta.url), {
    type: 'module',
    name: 'tinycad-pcb',
  });
  let sequence = 0;
  const pending = new Map<
    number,
    {
      resolve(data: Exclude<BoardWorkerResponse, { kind: 'error' }>): void;
      reject(error: Error): void;
      progress?(event: RoutingProgress): void;
    }
  >();
  let closed = false;

  function close(message: string) {
    if (closed) return;
    closed = true;
    worker.terminate();
    for (const request of pending.values()) request.reject(new Error(message));
    pending.clear();
  }

  worker.onmessage = ({ data }: MessageEvent<BoardWorkerResponse>) => {
    const request = pending.get(data.id);
    if (!request) return;
    if (data.kind === 'routing-progress') {
      request.progress?.(data.progress);
      return;
    }
    pending.delete(data.id);
    if (data.kind === 'error') request.reject(new Error(data.error));
    else request.resolve(data);
  };
  worker.onerror = (event) => close(event.message || 'PCB worker failed.');
  worker.onmessageerror = () => close('Could not read the PCB worker result.');

  async function request(input: BoardWorkerInput, progress?: (event: RoutingProgress) => void) {
    if (closed) throw new Error('The PCB worker is closed.');
    return new Promise<Exclude<BoardWorkerResponse, { kind: 'error' }>>(
      (resolve, reject) => {
        const id = ++sequence;
        pending.set(id, { resolve, reject, progress });
        try {
          worker.postMessage({ id, ...input } satisfies BoardWorkerRequest);
        } catch (error) {
          pending.delete(id);
          reject(error);
        }
      },
    );
  }

  return {
    get closed() { return closed; },
    async autoRoute(board: BoardDocument, task: RoutingRequest, progress: (event: RoutingProgress) => void) {
      const result = await request({ kind: 'auto-route', board: routingInput(board), task }, progress);
      if (result.kind !== 'routing-result' || result.candidate.request.job !== task.job ||
          result.candidate.request.session !== task.session) throw new Error('Unexpected PCB routing result.');
      return result.candidate;
    },
    stopAfterCurrent() {
      if (!closed) worker.postMessage({ id: sequence, kind: 'stop-auto-route' } satisfies BoardWorkerRequest);
    },
    async routeClearance(board: BoardDocument, route: Pick<ManualRoute, 'netId' | 'widthNm' | 'replaceTrack'>) {
      const result = await request({ kind: 'route-clearance', board: withoutModels(board), route });
      if (result.kind !== 'route-clearance')
        throw new Error('Unexpected response to PCB route clearance.');
      return unpackRouteClearance(result.geometry);
    },
    async route(
      board: BoardDocument,
      route: ManualRoute,
    ): Promise<BoardDocument> {
      const result = await request({ kind: 'route', board, route });
      if (result.kind !== 'routing-edit' || result.change.kind !== 'route')
        throw new Error('Unexpected response to PCB route.');
      return applyBoardRoutingEdit(board, result.change);
    },
    async editTrack(board: BoardDocument, edit: ManualTrackEdit): Promise<BoardDocument> {
      const result = await request({ kind: 'track-edit', board, edit });
      if (result.kind !== 'routing-edit' || result.change.kind !== 'track-edit')
        throw new Error('Unexpected response to PCB track edit.');
      return applyBoardRoutingEdit(board, result.change);
    },
    async cleanup(board: BoardDocument, netId: string): Promise<RouteCleanupResult> {
      const result = await request({ kind: 'cleanup', board, netId });
      if (result.kind !== 'cleanup') throw new Error('Unexpected response to PCB route cleanup.');
      const { merged, duplicates, loops } = result.change;
      return { board: applyRouteCleanupChange(board, result.change), merged, duplicates, loops };
    },
    async geometry(board: BoardDocument) {
      const result = await request({ kind: 'geometry', board: withoutModels(board) });
      if (result.kind !== 'geometry')
        throw new Error('Unexpected response to PCB geometry request.');
      return result;
    },
    async check(board: BoardDocument, projectCircuit?: ProjectCircuitInput) {
      const result = await request({ kind: 'check', board, projectCircuit });
      if (result.kind !== 'check')
        throw new Error('Unexpected response to PCB checks.');
      return result.report;
    },
    async cam(board: BoardDocument, projectCircuit?: ProjectCircuitInput) {
      const result = await request({ kind: 'cam', board, projectCircuit });
      if (result.kind !== 'cam')
        throw new Error('Unexpected response to PCB CAM preview.');
      return result.preview;
    },
    async inspect(board: BoardDocument) {
      const result = await request({ kind: 'inspect', board });
      if (result.kind !== 'inspect')
        throw new Error('Unexpected response to PCB inspection.');
      return result.inspection;
    },
    async kicad(board: BoardDocument) {
      const result = await request({ kind: 'kicad', board });
      if (result.kind !== 'kicad')
        throw new Error('Unexpected response to KiCad export.');
      return result.output;
    },
    dispose: () => close('The PCB workspace was closed.'),
  };
}
