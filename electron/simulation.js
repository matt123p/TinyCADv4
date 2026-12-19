import { app, ipcMain } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifySignedMacBundle } from './engine-integrity.js';
import { createNativeSolver, verifiedRuntime } from './nativeSimulation.js';

export function registerSimulation() {
  const solver = createNativeSolver(() => verifiedRuntime(
    app.isPackaged
      ? path.join(process.resourcesPath, 'ngspice')
      : fileURLToPath(new URL('../build/engines/native/', import.meta.url)),
    {
      allowResignedCode: app.isPackaged && process.platform === 'darwin' && process.mas === true,
      verifyBundle: () => verifySignedMacBundle(path.resolve(process.resourcesPath, '../..')),
    },
  ));
  ipcMain.handle('simulation-start', ({ sender }, request) =>
    solver.start(sender.id, request, (event) => {
      if (!sender.isDestroyed()) sender.send('simulation-event', request.runId, event);
    }),
  );
  ipcMain.on('simulation-stop', ({ sender }, id) => {
    if (typeof id === 'string') solver.stop(sender.id, id);
  });
  app.on('web-contents-created', (_, contents) =>
    contents.once('destroyed', () => solver.stop(contents.id)),
  );
  app.on('before-quit', solver.close);
}
