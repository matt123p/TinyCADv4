import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadComponent } from './load-component.mjs';
import {
  drawingFileName,
  drawingMimeType,
  isDrawingFile,
} from '../../shared/drawingFiles.js';
import {
  isProjectFile,
  MAX_PROJECT_FILE_BYTES,
  MAX_PROJECT_SETTINGS_BYTES,
  validWorkspaceName,
} from '../../shared/projectFiles.js';

const { DriveWorkspace } = loadComponent('src/io/google/driveWorkspace.ts', {
  '../../../shared/drawingFiles': {
    drawingFileName,
    drawingMimeType,
    isDrawingFile,
  },
  '../../../shared/projectFiles': {
    isProjectFile,
    MAX_PROJECT_FILE_BYTES,
    MAX_PROJECT_SETTINGS_BYTES,
    validWorkspaceName,
  },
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
    const id = name === 'My Drive' ? 'root' : 'entry' + next++;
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
              description.parents,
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
      const parent = /^'([^']+)' in parents/.exec(query)?.[1];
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
      return json(metadata(add(value.name, value.parents, value.mimeType)));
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
    () => 'test-token',
    () => 'tester',
    async () => ({ libraries: [], libraryFolders: [] }),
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
