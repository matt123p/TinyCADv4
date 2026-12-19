import { workspaceNative } from '../io/workspace/capabilities';
import { startWorkspaceEngine } from './workspaceEngine';
import { EngineEvent, EngineRequest } from './contracts';
export interface EngineJob {
  stop(): void;
  dispose(): void;
}

export function startEngine(
  request: EngineRequest,
  receive: (event: EngineEvent) => void,
): EngineJob {
  if (process.env.TARGET_SYSTEM === 'electron') {
    let terminal: Extract<EngineEvent, { type: 'finished' }>;
    let cleanedUp = false,
      delivered = false,
      disposed = false;
    const complete = () => {
      // Invoke replies and streamed events use separate IPC messages. A fast
      // helper can finish cleanup before its final data reaches the renderer.
      if (!disposed && !delivered && cleanedUp && terminal) {
        delivered = true;
        receive(terminal);
      }
    };
    const unsubscribe = window.electronAPI.onSimulation((id, event) => {
      if (id !== request.runId || disposed || delivered) return;
      if (event.type === 'finished') {
        terminal ||= event;
        // Wait for helper cleanup before enabling another native acquisition.
        // Also stop a solver that reports a callback limit before returning.
        window.electronAPI.stopSimulation(request.runId);
        complete();
      } else receive(event);
    });
    window.electronAPI
      .startSimulation(request)
      .then(() => {
        cleanedUp = true;
        complete();
      })
      .catch((error) => {
        if (!disposed && !delivered) {
          delivered = true;
          receive({ type: 'finished', state: 'failed', error: String(error) });
        }
      });
    return {
      stop: () => window.electronAPI.stopSimulation(request.runId),
      dispose: () => {
        disposed = true;
        unsubscribe();
        window.electronAPI.stopSimulation(request.runId);
      },
    };
  }
  if (workspaceNative) return startWorkspaceEngine(request, receive);
  const worker = new Worker(new URL('./engine.worker.ts', import.meta.url), {
    type: 'module',
    name: 'tinycad-simulation',
  });
  worker.onmessage = (event) => receive(event.data);
  worker.onerror = (event) =>
    receive({
      type: 'finished',
      state: 'failed',
      error: event.message || 'Simulation worker failed.',
    });
  worker.postMessage({
    ...request,
    moduleUrl: new URL('engines/ngspice/ngspice.js', document.baseURI).href,
  });
  return {
    stop() {
      worker.terminate();
      receive({ type: 'finished', state: 'stopped' });
    },
    dispose() {
      worker.terminate();
    },
  };
}
