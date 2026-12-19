import { NetlistData } from '../io/netlists/netlistGenerator';
import { dsnDrawing, dsnSheet } from '../model/dsnDrawing';
import { NetlistWorkerState } from './netlistState';

type WorkerCommand =
  | 'netlist-init'
  | 'netlist-update'
  | 'netlist-get'
  | 'netlist-calculate'
  | 'netlist';

interface WorkerRequest {
  id: number;
  command: WorkerCommand;
  payload?: any;
}

interface WorkerResponse {
  id: number;
  ok: boolean;
  data?: any;
  error?: string;
}

class WorkerTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkerTransportError';
  }
}

class WorkerWatchdogError extends Error {
  constructor() {
    super('Netlist calculation timed out.');
    this.name = 'WorkerWatchdogError';
  }
}

const watchdogMs = 30_000;
type WorkerRecovery = { drawing: dsnDrawing; netlist: NetlistData };
let myWorker: Worker | null = null;
let requestId = 1;
let netlistInitialized = false;
let preferLocalRunner = false;
let localRunnerWarningShown = false;
let lastDrawingSnapshot: dsnDrawing | null = null;
let localState: NetlistWorkerState | null = null;
let localNetlistInitialized = false;
let recovery: Promise<WorkerRecovery | undefined> | undefined;
const pending = new Map<
  number,
  { resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
>();

let schematicHidden = false;

// Let an in-flight save or netlist calculation finish before releasing the
// worker. A later background request can still compile from the snapshot.
function releaseIfIdle() {
  if (!schematicHidden || !myWorker || pending.size || recovery) return;
  myWorker.terminate();
  myWorker = null;
  netlistInitialized = false;
}

export function setSchematicHidden(hidden: boolean) {
  if (schematicHidden === hidden) return;
  schematicHidden = hidden;
  if (hidden) releaseIfIdle();
  else if (!preferLocalRunner && !myWorker && lastDrawingSnapshot)
    void restartWorker().catch(error => console.warn('[netlist-worker] Resume failed.', error));
}

function cloneDrawingSnapshot(drawing: dsnDrawing): dsnDrawing {
  return {
    ...drawing,
    sheets: drawing.sheets.slice(),
  };
}

function applySheetDeltaToSnapshot(
  sheets: dsnSheet[],
  removedSheets: string[],
) {
  if (!lastDrawingSnapshot) {
    return;
  }

  const nextSheets = lastDrawingSnapshot.sheets.filter(
    (sheet) => !removedSheets.includes(sheet.name),
  );

  for (let index = 0; index < sheets.length; ++index) {
    const sheet = sheets[index];
    const existingIndex = nextSheets.findIndex((entry) => entry.name === sheet.name);
    if (existingIndex >= 0) {
      nextSheets[existingIndex] = sheet;
    } else {
      nextSheets.push(sheet);
    }
  }

  lastDrawingSnapshot = {
    ...lastDrawingSnapshot,
    sheets: nextSheets,
  };
}

function getLocalState(): NetlistWorkerState {
  if (!localState) {
    localState = new NetlistWorkerState();
  }

  return localState;
}

function ensureLocalStateInitialized() {
  if (localNetlistInitialized || !lastDrawingSnapshot) {
    return;
  }

  getLocalState().init(lastDrawingSnapshot);
  localNetlistInitialized = true;
}

function runLocal(command: WorkerCommand, payload?: any) {
  const state = getLocalState();

  switch (command) {
    case 'netlist-init':
      localNetlistInitialized = true;
      return Promise.resolve(state.init(payload.drawing));
    case 'netlist-update':
      if (!localNetlistInitialized) {
        ensureLocalStateInitialized();
        return Promise.resolve(state.get());
      }
      return Promise.resolve(
        state.update(payload.sheets || [], payload.removedSheets || []),
      );
    case 'netlist-get':
      ensureLocalStateInitialized();
      return Promise.resolve(state.get());
    case 'netlist-calculate':
      return Promise.resolve(new NetlistWorkerState().init(payload.drawing));
    case 'netlist':
      localNetlistInitialized = true;
      return Promise.resolve(state.init(payload));
  }
}

function activateLocalRunner(error: Error) {
  preferLocalRunner = true;
  myWorker = null;

  if (!localRunnerWarningShown) {
    console.warn(
      '[netlist-worker] Falling back to in-process netlist runner.',
      error,
    );
    localRunnerWarningShown = true;
  }
}

function stopWorker(worker: Worker, error: Error) {
  if (worker !== myWorker) return;
  myWorker = null;
  netlistInitialized = false;
  worker.terminate();
  for (const { reject, timer } of pending.values()) {
    clearTimeout(timer);
    reject(error);
  }
  pending.clear();
}

function getWorker(): Worker {
  if (!myWorker) {
    try {
      myWorker = new Worker(new URL('./main.ts', import.meta.url), {
        type: 'module', name: 'tinycad-schematic-netlist',
      });
    } catch (error) {
      throw new WorkerTransportError(
        error instanceof Error ? error.message : 'Failed to create netlist worker',
      );
    }

    const worker = myWorker;
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      if (worker !== myWorker) return;
      const response = event.data;
      if (!response || !Number.isInteger(response.id) || typeof response.ok !== 'boolean') {
        return;
      }
      const waiter = pending.get(response.id);
      if (!waiter) {
        return;
      }
      pending.delete(response.id);
      clearTimeout(waiter.timer);
      if (response.ok) {
        waiter.resolve(response.data);
      } else {
        waiter.reject(new Error(response.error || 'Worker request failed'));
      }
      if (schematicHidden) setTimeout(releaseIfIdle, 0);
    };

    worker.onerror = (event: ErrorEvent) =>
      stopWorker(worker, new WorkerTransportError(event.message || 'Netlist worker crashed'));
    worker.onmessageerror = () =>
      stopWorker(worker, new WorkerTransportError('Could not read the netlist worker response.'));
  }
  return myWorker;
}

function requestWorker(command: WorkerCommand, payload?: any, timeoutMs = watchdogMs) {
  return new Promise<any>((resolve, reject) => {
    let worker: Worker;
    try {
      const id = requestId++;
      worker = getWorker();
      const timer = setTimeout(() => {
        // Do not repeat a potentially stuck calculation on the editor thread.
        stopWorker(worker, new WorkerWatchdogError());
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      const request: WorkerRequest = { id, command, payload };
      worker.postMessage(request);
    } catch (error) {
      const failure = error instanceof WorkerTransportError ? error : new WorkerTransportError(
        error instanceof Error ? error.message : 'Failed to dispatch netlist worker request',
      );
      if (worker) stopWorker(worker, failure);
      reject(failure);
    }
  });
}

function restartWorker(): Promise<WorkerRecovery | undefined> {
  if (recovery) return recovery;
  const drawing = lastDrawingSnapshot;
  if (!drawing) return Promise.resolve(undefined);
  recovery = requestWorker('netlist-init', { drawing }).then((netlist) => {
    netlistInitialized = true;
    return { drawing, netlist };
  }).finally(() => {
    recovery = undefined;
  });
  return recovery;
}

async function runWorker(command: WorkerCommand, payload?: any, saving = false) {
  if (preferLocalRunner) return runLocal(command, payload);
  if (saving && recovery) throw new Error('Netlist worker is restarting.');

  const snapshot = lastDrawingSnapshot;
  const repairing = recovery;
  try {
    return await requestWorker(command, payload, saving ? 15_000 : watchdogMs);
  } catch (error) {
    if (error instanceof WorkerWatchdogError) {
      const restarted = repairing ? repairing.then(restartWorker) : restartWorker();
      if (saving) {
        // Saving only needs optional net hints. Let it complete while the live
        // worker recovers in the background.
        void restarted.catch((failure) => console.warn('[netlist-worker] Restart failed.', failure));
        throw error;
      }
      const restored = await restarted;
      if (command !== 'netlist-calculate' && restored) {
        if (snapshot === restored.drawing) return restored.netlist;
        // Another edit changed the snapshot during recovery. The original
        // caller still needs the result for its own drawing.
        if (snapshot) return requestWorker('netlist-calculate', { drawing: snapshot });
      }
      // Retry at most once. A second stall must stay off the editor thread.
      return requestWorker(command, payload);
    }
    if (!(error instanceof WorkerTransportError)) throw error;
    activateLocalRunner(error);
    return runLocal(command, payload);
  }
}

export async function wkrInitNetlist(drawing: dsnDrawing): Promise<NetlistData> {
  lastDrawingSnapshot = cloneDrawingSnapshot(drawing);
  const data = await runWorker('netlist-init', { drawing });
  netlistInitialized = true;
  return data as NetlistData;
}

export async function wkrUpdateNetlistSheets(
  sheets: dsnSheet[],
  removedSheets: string[],
): Promise<NetlistData> {
  applySheetDeltaToSnapshot(sheets, removedSheets);
  if (!netlistInitialized) {
    return wkrGetNetlist();
  }
  return runWorker('netlist-update', {
    sheets,
    removedSheets,
  });
}

export async function wkrGetNetlist(): Promise<NetlistData> {
  if (!netlistInitialized && lastDrawingSnapshot) return wkrInitNetlist(lastDrawingSnapshot);
  return runWorker('netlist-get');
}

export function wkrGenerateNetlist(drawing: dsnDrawing, fresh = false): Promise<NetlistData> {
  if (fresh) return runWorker('netlist-calculate', { drawing });
  if (!netlistInitialized) {
    return wkrInitNetlist(drawing);
  }
  return wkrGetNetlist();
}

export function wkrGenerateNetlistForSave(drawing: dsnDrawing): Promise<NetlistData> {
  return runWorker('netlist-calculate', { drawing }, true);
}
