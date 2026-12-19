import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadComponent } from './load-component.mjs';
import {
  drawingFileName,
  drawingMimeType,
  isDrawingFile,
} from '../../shared/drawingFiles.js';
import {
  encodeProjectSettings,
  isProjectFile,
  isWorkspaceProjectId,
  MAX_PROJECT_FILE_BYTES,
  MAX_PROJECT_SETTINGS_BYTES,
  normalizeProjectBrief,
  parseProjectSettings,
  PROJECT_FILE_NAME,
  validWorkspaceName,
} from '../../shared/projectFiles.js';

const { default: english } = loadComponent('src/i18n/locales/en/common.ts', {});

const { DriveWorkspace } = loadComponent('src/io/google/driveWorkspace.ts', {
  '../../i18n': {
    t: (key, values = {}) => {
      const message = key.split('.').reduce((entry, part) => entry[part], english);
      assert.equal(typeof message, 'string', key);
      return message.replaceAll(/{{(\w+)}}/g, (_, name) => String(values[name]));
    },
  },
  '../../../shared/drawingFiles': {
    drawingFileName,
    drawingMimeType,
    isDrawingFile,
  },
  '../../../shared/projectFiles': {
    encodeProjectSettings,
    isProjectFile,
    isWorkspaceProjectId,
    MAX_PROJECT_FILE_BYTES,
    MAX_PROJECT_SETTINGS_BYTES,
    normalizeProjectBrief,
    parseProjectSettings,
    PROJECT_FILE_NAME,
    validWorkspaceName,
  },
  '../libraryConfig': loadComponent('src/io/libraryConfig.ts', {}),
  '../workspace/workspacePaths': loadComponent(
    'src/io/workspace/workspacePaths.ts',
    {},
  ),
});
const folderMime = 'application/vnd.google-apps.folder';
const drawingMime = 'application/octet-stream';

function mockDrive() {
  const entries = new Map();
  let next = 1;
  let changeBeforeUpload = false;
  const add = (name, parents, mimeType, data = Buffer.alloc(0)) => {
    const id = 'entry' + next++;
    const entry = {
      id,
      name,
      mimeType,
      parents,
      version: '1',
      size: String(data.length),
      data,
    };
    entries.set(id, entry);
    return entry;
  };
  const root = add('My Drive', [], folderMime);
  const resolveParent = (id) => id === 'root' ? root.id : id;
  const metadata = ({ data: _, ...entry }) => entry;
  const json = (data, options) => Response.json(data, options);
  const get = (id) => entries.get(id);
  const writeBeforeNextUpload = () => {
    changeBeforeUpload = true;
  };

  async function respond(url, options = {}) {
    const request = new URL(url);
    const id = request.pathname.split('/')[4];
    const method = options.method ?? 'GET';
    if (request.pathname.startsWith('/upload/')) {
      const saved = entries.get(request.pathname.split('/')[5]);
      const bytes = Buffer.from(await new Response(options.body).arrayBuffer());
      const boundary = new Headers(options.headers)
        .get('Content-Type')
        .split('boundary=')[1];
      const [head, media] = bytes
        .toString('latin1')
        .split('--' + boundary)
        .slice(1, 3);
      const description = JSON.parse(
        Buffer.from(head.split('\r\n\r\n')[1], 'latin1').toString('utf8'),
      );
      const data = Buffer.from(
        media.slice(media.indexOf('\r\n\r\n') + 4, -2),
        'latin1',
      );
      if (!saved)
        return json(
          metadata(
            add(
              description.name,
              description.parents?.map(resolveParent),
              description.mimeType,
              data,
            ),
          ),
        );
      if (changeBeforeUpload) {
        changeBeforeUpload = false;
        saved.version = String(Number(saved.version) + 1);
      }
      if (
        new Headers(options.headers).get('If-Match') !==
        '"' + saved.version + '"'
      )
        return new Response(null, { status: 412 });
      saved.version = String(Number(saved.version) + 1);
      saved.mimeType = description.mimeType;
      saved.data = data;
      saved.size = String(data.length);
      return json(metadata(saved));
    }
    if (method === 'GET' && id) {
      const entry = entries.get(id);
      if (!entry) return new Response(null, { status: 404 });
      return request.searchParams.get('alt') === 'media'
        ? new Response(entry.data)
        : json(metadata(entry), {
            headers: { ETag: '"' + entry.version + '"' },
          });
    }
    if (method === 'GET') {
      const query = request.searchParams.get('q') ?? '';
      const parent = resolveParent(/^'([^']+)' in parents/.exec(query)?.[1]);
      const name = /and name = '([^']+)'/.exec(query)?.[1];
      return json({
        files: [...entries.values()]
          .filter(
            (entry) =>
              !entry.trashed &&
              (!parent || entry.parents.includes(parent)) &&
              (!name || entry.name === name),
          )
          .map(metadata),
      });
    }
    if (method === 'POST') {
      const value = JSON.parse(await new Response(options.body).text());
      return json(metadata(add(value.name, value.parents?.map(resolveParent), value.mimeType)));
    }
    if (method === 'PATCH') {
      const entry = entries.get(id);
      Object.assign(entry, JSON.parse(await new Response(options.body).text()));
      entry.version = String(Number(entry.version) + 1);
      return json(metadata(entry));
    }
    return new Response(null, { status: 405 });
  }

  return { add, root, get, respond, writeBeforeNextUpload };
}

test('Drive project folders can be listed and created without access to root metadata', async () => {
  const drive = mockDrive();
  drive.add('Existing', [drive.root.id], folderMime);
  const storage = new DriveWorkspace(
    () => 'tester',
    async () => ({}),
    drive.respond,
  );
  assert.equal((await drive.respond('https://www.googleapis.com/drive/v3/files/root')).status, 404);
  const list = () => storage.request({ operation: 'list', folder: '/', tree: true });
  assert.deepEqual((await list()).map(({ id }) => id), ['/Existing']);

  const created = await storage.request({ operation: 'mkdir', folder: '/', name: 'New project' });
  assert.equal(created.id, '/New project');
  assert.deepEqual((await list()).map(({ id }) => id), ['/Existing', '/New project']);
  assert.deepEqual(
    await storage.request({ operation: 'open-project-folder', id: created.id }),
    { id: created.id, name: 'New project' },
  );
});

test('Drive project paths resolve linked drawings and writes check the file version', async (t) => {
  const drive = mockDrive();
  const project = drive.add('Unit', [drive.root.id], folderMime);
  const child = drive.add(
    'Child.dsn',
    [project.id],
    drawingMime,
    Buffer.from('child'),
  );
  const nested = drive.add('Nested', [project.id], folderMime);
  const owner = drive.add(
    'Main.dsn',
    [nested.id],
    drawingMime,
    Buffer.from('owner'),
  );
  t.mock.method(globalThis, 'fetch', drive.respond);
  const storage = new DriveWorkspace(
    () => 'tester',
    async () => ({ libraries: [], libraryFolders: [] }),
    (url, options) => fetch(url, options),
  );
  assert.equal(await storage.pathFor(owner.id), '/Unit/Nested/Main.dsn');
  const listed = await storage.request({
    operation: 'list',
    folder: '/Unit',
    tree: true,
  });
  assert.deepEqual(
    listed.map(({ id }) => id),
    ['/Unit/Child.dsn', '/Unit/Nested'],
  );
  const link = await storage.request({
    operation: 'read-hierarchical-drawing',
    project: '/Unit',
    owner: '/Unit/Nested/Main.dsn',
    filename: '../Child.dsn',
  });
  assert.equal(link.id, '/Unit/Child.dsn');
  assert.equal(link.relative, '../Child.dsn');
  assert.equal(Buffer.from(link.data).toString(), 'child');
  await assert.rejects(
    storage.request({
      operation: 'read-hierarchical-drawing',
      project: '/Unit',
      filename: '../Outside.dsn',
    }),
    /outside the project/,
  );
  const write = {
    operation: 'write',
    folder: '/Unit',
    id: link.id,
    name: 'Child.dsn',
    version: link.version,
    data: new Uint8Array(Buffer.from('updated')),
  };
  drive.writeBeforeNextUpload();
  await assert.rejects(storage.request(write), /Drive file changed/);
  await assert.rejects(storage.request(write), /Drive file changed/);
  const version = await storage.request({
    operation: 'fingerprint',
    id: link.id,
  });
  const result = await storage.request({ ...write, version });
  assert.notEqual(result.version, version);
  assert.equal(drive.get(child.id).data.toString(), 'updated');
});

test('Drive stores project libraries in JSON and preserves the other settings', async () => {
  const drive = mockDrive();
  const project = drive.add('Unit', [drive.root.id], folderMime);
  const storage = new DriveWorkspace(
    () => 'tester',
    async () => ({ libraries: [], libraryFolders: [] }),
    drive.respond,
  );
  const folder = '/Unit';
  const save = {
    operation: 'save-project-library-config',
    project: folder,
    config: {
      libraries: [{ id: '/Unit/Local.tclib', name: 'Pièces ?>', folderId: null }],
      libraryFolders: [],
    },
  };
  const read = { operation: 'project-library-config', project: folder };
  assert.equal((await storage.request(read)).saved, false);
  await storage.request(save);
  const id = '/Unit/.tcproject';
  const marker = drive.get(await storage.driveId(id));
  assert.deepEqual(marker.parents, [project.id]);
  assert.equal(marker.mimeType, 'application/json');
  const settings = JSON.parse(marker.data.toString());
  assert.deepEqual(settings.libraries, {
    version: 1,
    libraries: [{ id: 'Local.tclib', name: 'Pièces ?>', folderId: null }],
    libraryFolders: [],
  });
  assert.deepEqual((await storage.request(read)).config.libraries, save.config.libraries);

  const exports = { version: 1, drawings: {} };
  await storage.request({
    operation: 'write',
    id,
    folder,
    name: '.tcproject',
    version: await storage.request({ operation: 'fingerprint', id }),
    data: Buffer.from(JSON.stringify({ ...settings, exports })),
  });
  await storage.request({ ...save, config: { ...save.config, libraries: [] } });
  assert.deepEqual(JSON.parse(marker.data.toString()), {
    libraries: { ...settings.libraries, libraries: [] },
    exports,
  });
  const brief = { operation: 'chat-project-brief', project: folder };
  assert.deepEqual(await storage.request(brief), { brief: '' });
  await storage.request({ ...brief, brief: 'Test fixture', previousBrief: '' });
  assert.equal(JSON.parse(marker.data.toString()).projectBrief, 'Test fixture');
  assert.deepEqual(await storage.request({ ...brief, brief: 'Stale', previousBrief: '' }), { brief: 'Test fixture' });
  await storage.request({ operation: 'chat-clear-memories', project: folder });
  assert.deepEqual(JSON.parse(marker.data.toString()), {
    libraries: { ...settings.libraries, libraries: [] },
    exports,
  });
});

test('Drive lists recent top-level projects and requires the name and identity to trash a folder', async (t) => {
  const drive = mockDrive();
  const alpha = drive.add('Alpha', [drive.root.id], folderMime);
  drive.add('Nested', [alpha.id], folderMime);
  drive.add('Beta', [drive.root.id], folderMime);
  t.mock.method(globalThis, 'fetch', drive.respond);
  const storage = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  const adapter = new DriveWorkspace(
    () => 'user',
    async () => ({}),
    (url, options) => fetch(url, options),
  );
  await assert.rejects(
    adapter.request({ operation: 'open-project-folder', id: '/' }),
    /directly inside/,
  );
  await assert.rejects(
    adapter.request({ operation: 'open-project-folder', id: '/Alpha/Nested' }),
    /directly inside/,
  );
  await adapter.request({ operation: 'open-project-folder', id: '/Alpha' });
  await adapter.request({ operation: 'open-project-folder', id: '/Beta' });
  const recent = () => adapter.request({ operation: 'recent-project-folders' });
  assert.deepEqual(
    (await recent()).map(({ name }) => name),
    ['Beta', 'Alpha'],
  );
  const remove = {
    operation: 'delete-project-folder',
    id: '/Alpha',
    name: 'Alpha',
    identity: alpha.id,
  };
  await assert.rejects(
    adapter.request({ ...remove, name: 'alpha' }),
    /exactly/,
  );
  await assert.rejects(
    adapter.request({ ...remove, identity: 'another folder' }),
    /changed/,
  );
  await assert.rejects(
    adapter.request({ operation: 'trash', id: '/Alpha', directory: true }),
    /Open Project/,
  );
  await adapter.request(remove);
  assert.equal(drive.get(alpha.id).trashed, true);
  assert.deepEqual(
    (await recent()).map(({ name }) => name),
    ['Beta'],
  );
});

test('Drive project picker follows pagination and excludes drawings and boards', async () => {
  const calls = [];
  const storage = new DriveWorkspace(() => 'tester', async () => ({}), async (url) => {
    const query = new URL(url).searchParams;
    calls.push(query.get('pageToken'));
    assert.equal(query.get('q'), "'root' in parents and trashed = false");
    return query.has('pageToken')
      ? Response.json({ files: [{ id: 'boards', name: 'Boards', mimeType: folderMime }] })
      : Response.json({
          nextPageToken: 'next',
          files: [
            { id: 'circuit', name: 'Circuit.dsn', mimeType: drawingMime },
            { id: 'board', name: 'Board.dpn', mimeType: drawingMime },
            { id: 'project', name: PROJECT_FILE_NAME, mimeType: 'application/json' },
          ],
        });
  });
  const files = await storage.request({ operation: 'list', folder: '/' });
  assert.deepEqual(calls, [null, 'next']);
  assert.deepEqual(files.map(({ id }) => id), ['/' + PROJECT_FILE_NAME, '/Boards']);
});

test('Drive preserves initial board bytes and checks versions on read and write', async () => {
  const drive = mockDrive();
  const storage = new DriveWorkspace(() => 'tester', async () => ({}), drive.respond);
  const data = new Uint8Array([1, 2, 3]);
  const file = await storage.request({
    operation: 'create-entry', folder: '/', directory: false, extension: '.dpn', data,
  });
  assert.equal(file.name, 'New File.dpn');
  const read = () => storage.request({ operation: 'read', id: file.id });
  assert.deepEqual(await read(), { data, version: file.version });
  const write = { operation: 'write', ...file, folder: '/', data: new Uint8Array([4]) };
  await assert.rejects(storage.request({ ...write, version: 'stale' }), /Drive file changed/);
  const saved = await storage.request(write);
  assert.notEqual(saved.version, file.version);
  assert.deepEqual(await read(), { data: write.data, version: saved.version });
});

test('Drive rejects moving a board after its source parent changes', async () => {
  const drive = mockDrive();
  const folder = drive.add('Boards', [drive.root.id], folderMime);
  const board = drive.add('Board.dpn', [drive.root.id], drawingMime);
  const storage = new DriveWorkspace(() => 'tester', async () => ({}), drive.respond);
  const id = '/Board.dpn';
  const version = await storage.request({ operation: 'fingerprint', id });
  board.parents = [folder.id];
  await assert.rejects(storage.request({
    operation: 'move', id, name: 'Moved.dpn', folder: '/Boards', version,
  }), /unavailable|not available|not found/i);
  assert.equal(board.name, 'Board.dpn');
});
