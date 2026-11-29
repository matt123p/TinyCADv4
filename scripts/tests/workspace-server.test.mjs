import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createWorkspaceServer } from '../../server/workspace.mjs';

async function start(t, workspace, assets) {
  const server = await createWorkspaceServer({ workspace, assets });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

async function request(url, input, raw) {
  const headers = {
    'X-TinyCAD-Workspace': '1',
    'Content-Type':
      raw === undefined ? 'application/json' : 'application/octet-stream',
  };
  if (raw !== undefined)
    headers['X-TinyCAD-Request'] = Buffer.from(JSON.stringify(input)).toString(
      'base64',
    );
  const response = await fetch(url + '/workspace-api', {
    method: 'POST',
    headers,
    body: raw === undefined ? JSON.stringify(input) : raw,
  });
  if (response.headers.get('Content-Type') === 'application/octet-stream') {
    const metadata = JSON.parse(
      Buffer.from(
        response.headers.get('X-TinyCAD-Result'),
        'base64',
      ).toString(),
    );
    return {
      status: response.status,
      value: { ...metadata, data: await response.text() },
    };
  }
  return { status: response.status, value: await response.json() };
}

test('workspace persists projects, protects versions and resolves linked drawings', async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'tinycad-workspace-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const workspace = path.join(temp, 'storage');
  const assets = path.join(temp, 'web');
  await fs.mkdir(assets);
  await fs.writeFile(path.join(assets, 'index.html'), '<title>TinyCAD</title>');
  const url = await start(t, workspace, assets);
  assert.equal(await (await fetch(url)).text(), '<title>TinyCAD</title>');
  const call = (input, data) => request(url, input, data);
  assert.deepEqual(await call({ operation: 'root' }), {
    status: 200,
    value: { id: '/', name: 'Workspace' },
  });
  assert.equal(
    (await call({ operation: 'mkdir', folder: '/', name: 'My Project' }))
      .status,
    200,
  );
  const folder = '/My Project';
  const opened = await call({ operation: 'open-project-folder', id: folder });
  assert.equal(opened.value.id, folder);
  assert.equal(
    (await call({ operation: 'save-startup-mode', mode: 'project' })).status,
    200,
  );
  const drawing = '<?xml version="1.0"?><TinyCAD/>';
  assert.equal(
    (await call({ operation: 'write', folder, name: 'Child.dsn' }, drawing))
      .status,
    200,
  );
  const { value: initial } = await call(
    { operation: 'write', folder, name: 'Main.dsn' },
    drawing,
  );
  const { value: settings } = await call({
    operation: 'project-library-config',
    project: folder,
  });
  assert.equal(settings.saved, false);
  assert.equal(
    (
      await call({
        operation: 'save-project-library-config',
        project: folder,
        config: { libraries: [], libraryFolders: [] },
      })
    ).status,
    200,
  );
  assert.equal(
    (await call({ operation: 'project-library-config', project: folder })).value
      .saved,
    true,
  );
  const linked = await call({
    operation: 'read-hierarchical-drawing',
    project: folder,
    owner: initial.id,
    filename: 'Child.dsn',
  });
  assert.equal(linked.value.relative, 'Child.dsn');
  assert.equal(linked.value.folder, folder);
  assert.equal(linked.value.data, drawing);
  assert.equal(
    (await call({ operation: 'scan-project-hierarchy', project: folder })).value
      .drawings.length,
    2,
  );

  const input = {
    operation: 'write',
    folder,
    name: initial.name,
    id: initial.id,
    version: initial.version,
  };
  const saves = await Promise.all([
    call(input, drawing + '\n'),
    call(input, drawing + '\n\n'),
  ]);
  assert.deepEqual(saves.map(({ status }) => status).sort(), [200, 409]);
  const saved = saves.find(({ status }) => status === 200).value;
  assert.equal(
    (
      await call({
        operation: 'choose-hierarchical-save',
        project: folder,
        selection: initial.id,
        name: initial.name,
        compressed: false,
        expectedVersion: initial.version,
      })
    ).status,
    409,
  );

  const rename = {
    operation: 'rename',
    id: initial.id,
    from: folder,
    folder,
    name: 'Renamed.dsn',
    directory: false,
  };
  assert.equal(
    (await call({ ...rename, version: initial.version })).status,
    409,
  );
  const renamed = await call({ ...rename, version: saved.version });
  assert.equal(renamed.status, 200);
  assert.equal(
    (await call({ operation: 'read', id: renamed.value.id })).value.version,
    saved.version,
  );

  const restarted = await start(t, workspace, assets);
  assert.equal(
    (await request(restarted, { operation: 'recent-project-folder' })).value.id,
    folder,
  );
  assert.equal(
    (await request(restarted, { operation: 'load-startup-mode' })).value,
    'project',
  );
  assert.equal(
    (await request(restarted, { operation: 'read', id: renamed.value.id }))
      .value.version,
    saved.version,
  );
});

test('workspace API confines requests and leaves symlinks out of listings and copies', async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'tinycad-boundary-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const workspace = path.join(temp, 'storage');
  const assets = path.join(temp, 'web');
  await fs.mkdir(assets);
  const url = await start(t, workspace, assets);
  const secret = path.join(temp, 'outside.dsn');
  await fs.writeFile(secret, 'outside the workspace');
  await fs.mkdir(path.join(workspace, 'Project'));
  await fs.symlink(temp, path.join(workspace, 'external'));
  await fs.symlink(secret, path.join(workspace, 'Project', 'Link.dsn'));
  await fs.symlink(secret, path.join(assets, 'outside.dsn'));
  assert.equal((await fetch(url + '/outside.dsn')).status, 404);
  assert.equal(
    (await fetch(url + '/workspace-api', { method: 'POST' })).status,
    403,
  );
  for (const id of [
    secret,
    '/../outside.dsn',
    '/external/outside.dsn',
    '/Project/Link.dsn',
    '/.tinycad-workspace/settings.json',
  ]) {
    assert.ok(
      (await request(url, { operation: 'read', id })).status >= 400,
      id,
    );
  }
  assert.ok(
    (
      await request(
        url,
        { operation: 'write', folder: '/external', name: 'outside.dsn' },
        'replace',
      )
    ).status >= 400,
  );
  assert.equal(await fs.readFile(secret, 'utf8'), 'outside the workspace');
  assert.deepEqual(
    (await request(url, { operation: 'list', folder: '/Project', tree: true }))
      .value,
    [],
  );
  assert.equal(
    (await request(url, { operation: 'open-project-folder', id: '/Project' }))
      .status,
    200,
  );
  assert.ok(
    (
      await request(url, {
        operation: 'read-hierarchical-drawing',
        project: '/Project',
        filename: 'Link.dsn',
      })
    ).status >= 400,
  );
  assert.equal(
    (
      await request(url, {
        operation: 'copy',
        id: '/Project',
        folder: '/',
        name: 'Copy',
        directory: true,
      })
    ).status,
    200,
  );
  assert.deepEqual(await fs.readdir(path.join(workspace, 'Copy')), []);
});
