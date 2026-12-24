import { createNativeSolver, verifiedRuntime } from '../electron/nativeSimulation.js';

// Each server is one private workspace. Disconnecting the stream cancels the
// owning request. A second tab cannot stop or replace another tab's solver.
export async function workspaceSolver(directory, timeout = 120_000) {
  const runtime = () => verifiedRuntime(directory);
  await runtime();
  const solver = createNativeSolver(runtime);
  let busy = false;
  return async (input, response) => {
    if (busy) throw new Error('A simulation is already running.');
    busy = true;
    const owner = Symbol('request');
    let terminal;
    let timedOut = false;
    const cancel = () => solver.stop(owner);
    const timer = setTimeout(() => {
      timedOut = true;
      cancel();
    }, timeout);
    response.once('close', cancel);
    response.setHeader('Content-Type', 'application/x-ndjson');
    response.setHeader('X-Accel-Buffering', 'no');
    try {
      await solver.start(owner, input, event => {
        if (event.type === 'finished') {
          terminal = event;
          return;
        }
        if (!response.destroyed && !response.write(JSON.stringify(event) + '\n'))
          return false;
      }, response);
      if (timedOut)
        terminal = { type: 'finished', state: 'failed', error: 'Simulation time limit exceeded.' };
      if (!response.destroyed) response.end(JSON.stringify(terminal) + '\n');
    } finally {
      busy = false;
      clearTimeout(timer);
      response.off('close', cancel);
    }
  };
}
