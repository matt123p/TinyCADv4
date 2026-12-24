import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadComponent } from './load-component.mjs';
import {
  drawingFileName,
  isCompressedDrawing,
} from '../../shared/drawingFiles.js';

async function fixture(failure) {
  const original = {
    sheets: [{ simulation: { runs: [{ dataState: 'available' }] } }],
  };
  const compact = {
    sheets: [{ simulation: { runs: [{ dataState: 'removed' }] } }],
  };
  const state = {
    docStore: { present: { drawing: original } },
    altStore: {
      file: { name: 'example.dzn', id: 'original', folderId: 'folder' },
      saveInProgress: false,
      savedVersion: 7,
      simulationPanelVisible: true,
    },
  };
  const actions = [],
    saves = [];
  const files = loadComponent('src/io/files.tsx', {
    '../../shared/drawingFiles.js': { drawingFileName, isCompressedDrawing },
    '../simulation/document': {
      withoutResults(drawing) {
        assert.equal(drawing, original);
        return compact;
      },
    },
    './dsnCodec': {
      async encodeDrawing(drawing) {
        assert.deepEqual(drawing, { ...compact, settings: { simulationPanelVisible: true } });
        return Uint8Array.of(80, 75, 3, 4);
      },
    },
    '../state/dispatcher/AppDispatcher': {
      actionSetSaveInProgress: (busy, version) => ({
        type: 'busy',
        busy,
        version,
      }),
      actionSelectDialog: (dialog, data) => ({ type: 'dialog', dialog, data }),
    },
    './filesystem/filesystemUserManager': {
      FileSystemUserManager: class {
        async initialize() {}
        async saveFile(bytes, file) {
          saves.push({ bytes, file });
          if (failure) throw failure;
          return { name: file.name, id: 'copy' };
        }
      },
    },
  });
  const previousWindow = globalThis.window;
  globalThis.window = { location: { search: '' } };
  try {
    await files.initialise()(() => {}, () => state);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
  return {
    files,
    state,
    original,
    actions,
    saves,
    dispatch: (action) => actions.push(action),
  };
}

test('save without results creates a separate copy and preserves the open file, results and saved version', async () => {
  const f = await fixture();
  await f.files.fileSaveWithoutResults(f.dispatch, () => f.state);
  assert.equal(f.saves.length, 1);
  assert.equal(f.saves[0].file.id, null);
  assert.equal(f.saves[0].file.name, 'example-without-results.dzn');
  assert.equal(f.saves[0].file.folderId, 'folder');
  assert.equal(f.state.altStore.file.id, 'original');
  assert.equal(f.original.sheets[0].simulation.runs[0].dataState, 'available');
  assert.equal(f.state.altStore.savedVersion, 7);
  assert.deepEqual(f.actions, [
    { type: 'busy', busy: true, version: null },
    { type: 'busy', busy: false, version: null },
  ]);
});

test('save-copy failure reports the error and clears the saving state', async () => {
  const f = await fixture(new Error('Disk full'));
  await f.files.fileSaveWithoutResults(f.dispatch, () => f.state);
  assert.equal(f.actions[1].dialog, 'io_failure');
  assert.match(f.actions[1].data.message, /Disk full/);
  assert.equal(f.actions.at(-1).busy, false);
});

test('save-copy ignores requests while saving or editing a library', async () => {
  const f = await fixture();
  f.state.altStore.saveInProgress = true;
  await f.files.fileSaveWithoutResults(f.dispatch, () => f.state);
  f.state.altStore.saveInProgress = false;
  f.state.docStore.present.editLibrary = {};
  await f.files.fileSaveWithoutResults(f.dispatch, () => f.state);
  assert.deepEqual(f.saves, []);
  assert.deepEqual(f.actions, []);
});

test('project Save upgrades simulation drawings to a new DZN in the same folder', async () => {
  const writes = [];
  const rebased = [];
  const zip = Uint8Array.of(80, 75, 3, 4);
  const xml = new TextEncoder().encode('<TinyCADSheets/>');
  const files = loadComponent('src/io/files.tsx', {
    '../../shared/drawingFiles.js': { drawingFileName, isCompressedDrawing },
    './projects': {
      supportsProjects: true,
      isProjectSchematicPath: () => true,
      async projectRequest(request) {
        writes.push(request);
        return { id: `${request.folder}/${request.name}`, name: request.name, version: 'new' };
      },
    },
    './projectHierarchy': {
      hasProjectHierarchy: (drawing) => drawing.sheets === drawingWithLinks.sheets,
      async rebaseProjectHierarchy(drawing, project, owner, destination) {
        rebased.push({ project, owner, destination });
        return { ...drawing };
      },
    },
    '../web-worker/worker': { async wkrGenerateNetlistForSave() {} },
    '../manipulators/updateDrawing': { updateDrawing: class {
      updateNetlistHints(drawing) { return drawing; }
    } },
    './dsnCodec': {
      async encodeDrawing(drawing, format = drawing.sheets.length ? 'zip-v1' : 'xml') {
        return format === 'zip-v1' ? zip : xml;
      },
    },
  });
  const file = { id: '/project/lesson.dsn', name: 'lesson.dsn', folderId: '/project', projectVersion: 'old' };
  const ordinary = { sheets: [] };
  const simulation = { sheets: [{ simulation: {} }] };
  const drawingWithLinks = { sheets: [{ items: [{ hierarchicalFile: 'child.dsn' }], simulation: {} }] };

  await files.saveSchematicFile(file, ordinary, false);
  const upgraded = await files.saveSchematicFile(file, simulation, false);
  await files.saveSchematicFile({ ...file, id: upgraded.id, name: upgraded.name, projectVersion: upgraded.version }, ordinary, false);
  await files.saveSchematicFile(file, drawingWithLinks, false, false, '/project');

  assert.deepEqual(writes, [
    { operation: 'write', id: file.id, folder: '/project', name: 'lesson.dsn', version: 'old', data: xml },
    { operation: 'write', folder: '/project', name: 'lesson.dzn', data: zip },
    { operation: 'write', id: '/project/lesson.dzn', folder: '/project', name: 'lesson.dzn', version: 'new', data: zip },
    { operation: 'write', id: undefined, folder: '/project', name: 'lesson.dzn', version: undefined, data: zip },
  ]);
  assert.deepEqual(rebased, [{ project: '/project', owner: '/project/lesson.dsn', destination: '/project/lesson.dzn' }]);
  assert.equal(upgraded.folderId, '/project');
});
