import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import * as formats from '../../shared/drawingFiles.js';
import { loadComponent } from './load-component.mjs';

const zip = new Uint8Array([80, 75, 3, 4, 1, 2, 3]);
const xml = new TextEncoder().encode('<TinyCADSheets/>');
const shared = { '../../../shared/drawingFiles.js': formats };
const filesystem = {
  ...shared,
  '../boardWorkspaceEvents': { canOpenCircuit: () => true, circuitOpened: 'tinycad:circuit-opened' },
  './recentDrawings': { updateRecentDrawings: async () => [] },
};
const drive = {
  ...shared,
  '../cloud/cloudSession': { googleFileFetch: (...args) => globalThis.fetch(...args) },
  './driveWorkspace': {
    DriveWorkspace: class {
      async driveId(id) { return id; }
    },
  },
};

test('filesystem Save suggests .dzn on compression and preserves the original .dsn', async () => {
  const { FileSystemUserManager } = loadComponent(
    'src/io/filesystem/filesystemUserManager.ts',
    filesystem,
  );
  let options, written;
  const old = {
    name: 'lesson.dsn',
    createWritable() {
      throw new Error('Original file must not be overwritten');
    },
  };
  const selected = {
    name: 'lesson.dzn',
    createWritable: async () => ({
      write: async (bytes) => {
        written = bytes;
      },
      close: async () => {},
    }),
  };
  globalThis.window = {
    showOpenFilePicker: async () => [],
    showSaveFilePicker: async (opts) => {
      options = opts;
      return selected;
    },
  };
  try {
    const result = await new FileSystemUserManager().saveFile(zip, {
      name: 'lesson.dsn',
      id: old,
    });
    assert.equal(options.suggestedName, 'lesson.dzn');
    assert.deepEqual(options.types[0].accept['application/octet-stream'], [
      '.dzn',
    ]);
    assert.equal(result.name, 'lesson.dzn');
    assert.equal(result.mimeType, formats.COMPRESSED_DRAWING_MIME);
    assert.deepEqual(written, zip);
  } finally {
    delete globalThis.window;
  }
});

test('filesystem Open accepts schematic and PCB extensions and sends bytes to header detection', async () => {
  const decoded = [],
    actions = [];
  const { FileSystemUserManager } = loadComponent(
    'src/io/filesystem/filesystemUserManager.ts',
    {
      ...filesystem,
      '../dsnCodec': {
        decodeDrawing: async (bytes) => {
          decoded.push(new Uint8Array(bytes));
          return {};
        },
      },
      '../../state/dispatcher/AppDispatcher': {
        actionSetDocument: () => ({ type: 'loaded' }),
        actionSelectDialog: (dialog, props) => ({ type: 'dialog', dialog, props }),
      },
      'redux-undo': {
        ActionCreators: { clearHistory: () => ({ type: 'clear' }) },
      },
    },
  );
  let options;
  try {
    for (const [name, bytes] of [
      ['renamed.dsn', zip],
      ['renamed.dzn', xml],
    ]) {
      globalThis.window = {
        dispatchEvent: () => true,
        showSaveFilePicker: async () => null,
        showOpenFilePicker: async (opts) => {
          options = opts;
          return [
            {
              getFile: async () => ({
                name,
                arrayBuffer: async () => bytes.buffer,
              }),
            },
          ];
        },
      };
      new FileSystemUserManager().fileOpen((action) => actions.push(action));
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.deepEqual(options.types[0].accept['application/octet-stream'], [
      '.dsn',
      '.dzn',
      '.dpn',
    ]);
    assert.deepEqual(decoded, [zip, xml]);
    assert.equal(actions.filter((a) => a.type === 'loaded').length, 2);
  } finally {
    delete globalThis.window;
  }
});

test('Drive uploads update the extension and MIME with content while preserving file ID', async () => {
  const { GoogleUserManager } = loadComponent(
    'src/io/google/googleUserManager.ts',
    drive,
  );
  const manager = new GoogleUserManager();
  manager.getToken = () => 'test-token';
  const original = globalThis.fetch,
    requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return Response.json({ id: 'existing' });
  };
  const metadata = async body => JSON.parse((await body.text()).match(/\r\n\r\n({[^\r\n]*})\r\n/)[1]);
  try {
    const zipped = await manager.saveFile(zip, {
      name: 'lesson.dsn',
      id: 'existing',
    });
    assert.equal(requests[0].options.method, 'PATCH');
    assert.match(requests[0].url, /existing\?uploadType=multipart/);
    assert.deepEqual(await metadata(requests[0].options.body), {
      name: 'lesson.dzn',
      mimeType: formats.COMPRESSED_DRAWING_MIME,
    });
    assert.ok(Buffer.from(await requests[0].options.body.arrayBuffer()).includes(Buffer.from(zip)));
    assert.equal(zipped.id, 'existing');
    assert.equal(zipped.name, 'lesson.dzn');
    const plain = await manager.saveFile(xml, {
      name: 'lesson.dzn',
      id: 'existing',
    });
    assert.equal(plain.name, 'lesson.dsn');
    assert.deepEqual(await metadata(requests[1].options.body), {
      name: 'lesson.dsn',
      mimeType: 'application/xml',
    });
  } finally {
    globalThis.fetch = original;
  }
});

test('Drive export Save As selects a writable folder and Save updates the same file', async () => {
  const { GoogleUserManager } = loadComponent('src/io/google/googleUserManager.ts', drive);
  const manager = new GoogleUserManager();
  manager.getToken = () => 'test-token';
  const original = globalThis.fetch;
  const uploads = [];
  globalThis.fetch = async (value, options) => {
    const url = new URL(value);
    if (url.pathname === '/drive/v3/files/drawing')
      return Response.json({ parents: ['folder'] });
    if (url.pathname === '/drive/v3/files')
      return Response.json(url.searchParams.has('pageToken') ? {
        files: [{ id: 'second', name: 'Second', capabilities: { canAddChildren: true } }],
      } : {
        nextPageToken: 'next',
        files: [
          { id: 'folder', name: 'Exports', capabilities: { canAddChildren: true } },
          { id: 'readonly', name: 'Read only', capabilities: { canAddChildren: false } },
        ],
      });
    const metadata = JSON.parse((await options.body.text()).match(/\r\n\r\n({[^\r\n]*})\r\n/)[1]);
    uploads.push({ path: url.pathname, method: options.method, metadata });
    return Response.json({ id: 'export-id', name: 'Materials.csv' });
  };
  try {
    const { folders, preferred } = await manager.exportFolders('drawing');
    assert.equal(preferred, 'folder');
    assert.deepEqual(folders.map(({ id }) => id), ['folder', 'second']);
    const saved = await manager.saveExport('header', { name: 'Materials.csv', folderId: preferred }, 'text/csv');
    await manager.saveExport('updated', saved, 'text/csv');
    assert.deepEqual(uploads.map(({ method }) => method), ['POST', 'PATCH']);
    assert.deepEqual(uploads[0].metadata.parents, ['folder']);
    assert.equal(uploads[1].path, '/upload/drive/v3/files/export-id');
    assert.equal(uploads[1].metadata.parents, undefined);
  } finally {
    globalThis.fetch = original;
  }
});

test('Electron packaging and Drive UI registration include .dzn', async () => {
  const config = JSON.parse(await fs.readFile('electron-builder.json', 'utf8'));
  for (const associations of [config.fileAssociations, config.linux.fileAssociations])
    assert.ok(associations.some((a) => a.ext === 'dzn'));
  assert.ok(config.files.includes('shared/**/*'));
  const drive = JSON.parse(
    await fs.readFile('config/google-drive-ui.json', 'utf8'),
  );
  assert.ok(drive.defaultFileExtensions.includes('dzn'));
  for (const name of ['a.dsn', 'a.dzn', 'A.DZN'])
    assert.ok(formats.isDrawingFile(name));
  assert.equal(formats.isDrawingFile('a.tclib'), false);
});

test('Electron Open lists both extensions and Save suggests the format-matching sibling', async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), 'tinycad-dzn-dialog-'),
  );
  let openOptions, saveOptions, completed, loaded, recentFiles;
  globalThis.drawingDialogMock = {
    showOpenDialog: async (options) => {
      openOptions = options;
      return { canceled: true };
    },
    showSaveDialog: async (_window, options) => {
      saveOptions = options;
      return { filePath: path.join(directory, 'lesson.dzn') };
    },
    showErrorBox: () => {},
  };
  try {
    const bundle = await build({
      entryPoints: ['electron/io.js'],
      bundle: true,
      format: 'esm',
      platform: 'node',
      write: false,
      plugins: [
        {
          name: 'desktop-services',
          setup(builder) {
            builder.onResolve(
              { filter: /^(?:electron|electron-store)$/ },
              (args) => ({ path: args.path, namespace: 'mock' }),
            );
            builder.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({
              contents:
                args.path === 'electron'
                  ? 'export const dialog=globalThis.drawingDialogMock;'
                  : 'export default class Store {files = []; get(){return this.files;} set(key, value){this.files = value;}}',
            }));
          },
        },
      ],
    });
    const io = await import(
      `data:text/javascript;base64,${Buffer.from(
        bundle.outputFiles[0].text,
      ).toString('base64')}`
    );
    const window = {
      webContents: {
        send: (channel, data) => {
          if (channel === 'file-saved') completed(data);
          if (channel === 'file-loaded') loaded(data);
          if (channel === 'recent-files') recentFiles = data;
        },
      },
    };
    io.loadFile(window, null, false, () => {});
    assert.deepEqual(openOptions.filters[0].extensions, ['dsn', 'dzn', 'dpn']);
    const original = path.join(directory, 'lesson.dsn');
    await fs.writeFile(original, xml);
    const saved = new Promise((resolve) => {
      completed = resolve;
    });
    io.saveFile(window, {
      id: original,
      name: 'lesson.dsn',
      folderId: original,
      content: zip,
    });
    assert.equal((await saved).success, true);
    assert.equal(saveOptions.defaultPath, path.join(directory, 'lesson.dzn'));
    assert.deepEqual(saveOptions.filters[0].extensions, ['dzn']);
    assert.deepEqual(new Uint8Array(await fs.readFile(original)), xml);
    assert.deepEqual(
      new Uint8Array(await fs.readFile(path.join(directory, 'lesson.dzn'))),
      zip,
    );

    assert.deepEqual(recentFiles.map(({ name }) => name), ['lesson.dzn']);
    const standalone = new Promise((resolve) => { loaded = resolve; });
    io.loadFile(window, original, false, () => {});
    await standalone;
    assert.deepEqual(recentFiles.map(({ name }) => name), ['lesson.dsn', 'lesson.dzn']);
    const project = new Promise((resolve) => { loaded = resolve; });
    io.loadFile(window, original, false, () => {}, null, true, directory);
    await project;
    assert.deepEqual(recentFiles.map(({ name }) => name), ['lesson.dzn']);
    const projectSave = new Promise((resolve) => { completed = resolve; });
    io.saveFile(window, { id: original, name: 'lesson.dsn', content: xml }, true);
    assert.equal((await projectSave).success, true);
    assert.deepEqual(recentFiles.map(({ name }) => name), ['lesson.dzn']);
    globalThis.drawingDialogMock.showSaveDialog = async (owner) => {
      assert.equal(owner, window);
      throw new Error('Could not open save dialog');
    };
    const failed = new Promise((resolve) => { completed = resolve; });
    io.saveFile(window, { name: 'unsaved.dsn', content: xml }, true);
    assert.deepEqual(await failed, { success: false });
  } finally {
    delete globalThis.drawingDialogMock;
    await fs.rm(directory, { recursive: true, force: true });
  }
});
