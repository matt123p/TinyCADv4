import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createWorkspaceServer } from '../../server/workspace.mjs';
import {
  loadExampleSources,
  repositoryExampleSources,
} from '../../shared/exampleSources.js';
import { fileURLToPath } from 'node:url';

async function start(t, workspace, assets, exampleSources, services = {}) {
  const server = await createWorkspaceServer({
    workspace,
    assets,
    exampleSources,
    ...services,
  });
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
  const marker = await call({
    operation: 'read',
    id: folder + '/.tcproject',
  });
  assert.equal(marker.status, 200);
  const projectSettings = JSON.parse(marker.value.data);
  assert.deepEqual(projectSettings.libraries, {
    version: 1,
    libraries: [],
    libraryFolders: [],
  });
  assert.equal(projectSettings.hierarchy, undefined);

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

test('creates uniquely named files with initial contents', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'tinycad-create-file-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const url = await start(t, workspace);
  const input = { operation: 'create-entry', folder: '/', directory: false, extension: '.dpn' };
  const files = await Promise.all([
    request(url, input, 'first board'),
    request(url, input, 'second board'),
  ]);
  assert.deepEqual(files.map(({ status }) => status), [200, 200]);
  assert.deepEqual(files.map(({ value }) => value.name).sort(), ['New File 2.dpn', 'New File.dpn']);
  const contents = await Promise.all(files.map(({ value }) =>
    request(url, { operation: 'read', id: value.id }),
  ));
  assert.deepEqual(contents.map(({ value }) => value.data), ['first board', 'second board']);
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

test('project folders must be direct workspace children and are trashed only after confirmation', async (t) => {
  const temp = await fs.mkdtemp(
    path.join(os.tmpdir(), 'tinycad-project-picker-'),
  );
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const workspace = path.join(temp, 'storage');
  const assets = path.join(temp, 'web');
  await fs.mkdir(assets);
  await fs.mkdir(path.join(workspace, 'Alpha', 'Nested'), { recursive: true });
  await fs.writeFile(
    path.join(workspace, 'Alpha', 'Nested', 'notes.txt'),
    'notes',
  );
  const url = await start(t, workspace, assets);
  const call = (input) => request(url, input);

  for (const id of ['/', '/Alpha/Nested']) {
    assert.equal(
      (await call({ operation: 'open-project-folder', id })).status,
      400,
    );
    assert.equal(
      (await call({ operation: 'choose-project-folder', selection: id }))
        .status,
      400,
    );
    assert.equal(
      (
        await call({
          operation: 'delete-project-folder',
          id,
          name: 'Alpha',
          identity: 'wrong',
        })
      ).status,
      400,
    );
  }
  assert.equal(
    (await call({ operation: 'open-project-folder', id: '/Alpha' })).status,
    200,
  );
  assert.deepEqual(
    (await call({ operation: 'recent-project-folders' })).value,
    [{ id: '/Alpha', name: 'Alpha' }],
  );
  const { value: identity } = await call({
    operation: 'folder-identity',
    id: '/Alpha',
  });
  const remove = {
    operation: 'delete-project-folder',
    id: '/Alpha',
    name: 'Alpha',
    identity,
  };
  for (const [input, status, code] of [
    [{ ...remove, name: 'alpha' }, 400, 'PROJECT_NAME_MISMATCH'],
    [{ ...remove, identity: 'wrong' }, 409, 'PROJECT_FOLDER_CHANGED'],
    [{ operation: 'trash', id: '/Alpha', directory: true }, 400, 'DELETE_PROJECT_IN_PICKER'],
  ]) {
    const response = await call(input);
    assert.equal(response.status, status);
    assert.equal(response.value.code, code);
  }
  assert.equal((await call(remove)).status, 200);
  assert.deepEqual(
    (await call({ operation: 'recent-project-folders' })).value,
    [],
  );
  const trash = path.join(workspace, '.tinycad-workspace', 'trash');
  const [slot] = await fs.readdir(trash);
  assert.equal(
    await fs.readFile(
      path.join(trash, slot, 'Alpha', 'Nested', 'notes.txt'),
      'utf8',
    ),
    'notes',
  );
});

test('development API starts without a renderer build and installs project examples from source', async (t) => {
  const workspace = await fs.mkdtemp(
    path.join(os.tmpdir(), 'tinycad-development-api-'),
  );
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const exampleSources = repositoryExampleSources(
    fileURLToPath(new URL('../../', import.meta.url)),
  );
  const url = await start(t, workspace, undefined, exampleSources);
  assert.equal((await fetch(url + '/healthz')).status, 200);
  assert.equal((await fetch(url)).status, 404);

  const { catalog } = await loadExampleSources(exampleSources);
  const group = catalog.groups.find(({ examples }) =>
    examples.some(({ project }) => project),
  );
  const example = group.examples.find(({ project }) => project);
  const install = (selection) => request(url, {
    operation: 'install-project-example',
    selection,
    groupId: group.id,
    exampleId: example.id,
  });
  assert.equal((await install('/')).status, 400);
  await fs.mkdir(path.join(workspace, 'Chosen example folder'));
  const installed = await install('/Chosen example folder');
  assert.equal(installed.status, 200);
  assert.equal(installed.value.id, '/Chosen example folder');
  const exampleMarker = example.project.files.find((name) =>
    name.endsWith('.tcproject'),
  );
  const marker = await request(url, {
    operation: 'read',
    id: installed.value.id + '/' + path.basename(exampleMarker),
  });
  assert.equal(marker.status, 200);
  assert.deepEqual(JSON.parse(marker.value.data), {});
  const repeated = await install('/Chosen example folder');
  assert.equal(repeated.status, 409);
  assert.equal(repeated.value.code, 'PROJECT_FOLDER_NOT_EMPTY');
  assert.ok(
    installed.value.initialDrawing.id.startsWith(installed.value.id + '/'),
  );
  assert.ok(
    await fs.stat(
      path.join(workspace, installed.value.initialDrawing.id.slice(1)),
    ),
  );
});

test('workspace restores protected chat credentials', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'tinycad-workspace-chat-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const envKey = 'TINYCAD_CHAT_STORAGE_KEY';
  const previousKey = process.env[envKey];
  process.env[envKey] = 'ab'.repeat(32);
  t.after(() => {
    if (previousKey === undefined) delete process.env[envKey];
    else process.env[envKey] = previousKey;
  });
  const url = await start(t, workspace);
  const secret = async (base, operation, value, headers = {}) => {
    const response = await fetch(base + '/workspace-api/chat/secret', {
      method: 'POST',
      headers: {
        Origin: base,
        'Content-Type': 'application/json',
        'X-TinyCAD-Workspace': '1',
        ...headers,
      },
      body: JSON.stringify({ operation, value }),
    });
    return { status: response.status, value: await response.json() };
  };
  const credential = {
    provider: 'openai',
    endpoint: 'https://api.openai.com/v1',
    key: 'test-provider-credential',
  };
  assert.deepEqual((await secret(url, 'status')).value.result, { secure: true });
  assert.equal((await secret(url, 'save', credential)).status, 200);
  const saved = await fs.readFile(path.join(workspace, '.tinycad-workspace/chat/api-key.json'), 'utf8');
  assert.ok(!saved.includes(credential.key));
  assert.equal((await secret(url, 'load', undefined, { Origin: 'https://other.example' })).status, 403);
  assert.equal((await secret(url, 'load', undefined, { 'Sec-Fetch-Site': 'same-site' })).status, 403);

  const reopened = await start(t, workspace);
  assert.deepEqual((await secret(reopened, 'load')).value.result, credential);
  assert.equal((await secret(reopened, 'clear')).status, 200);
  assert.deepEqual((await secret(url, 'load')).value.result, {});
  await assert.rejects(fs.stat(path.join(workspace, '.tinycad-workspace/settings.json')), { code: 'ENOENT' });

  const accountURL = url + '/workspace-api/chat/chatgpt/account';
  const account = await (await fetch(accountURL)).json();
  assert.equal(account.result.secureStorage, true);
  assert.ok(account.result.csrf);
  assert.equal((await fetch(accountURL, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal((await fetch(accountURL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ operation: 'logout' }),
  })).status, 403);
});

test('workspace lists, reads, and searches project references within the open project', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'tinycad-workspace-chat-files-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const url = await start(t, workspace);
  const project = '/Example';
  await fs.mkdir(path.join(workspace, project, '.tinycad-private'), { recursive: true });
  await fs.writeFile(path.join(workspace, project, 'Notes.txt'), 'Pin 1 is ground.');
  assert.equal((await request(url, { operation: 'open-project-folder', id: project })).status, 200);
  const listing = await request(url, { operation: 'chat-list', project });
  assert.deepEqual(listing.value.entries, [{ path: 'Notes.txt', kind: 'file' }]);
  const read = await request(url, { operation: 'chat-read', project, relative: 'Notes.txt' });
  assert.equal(read.value.data, 'Pin 1 is ground.');
  await fs.mkdir(path.join(workspace, project, 'Docs'));
  await fs.writeFile(path.join(workspace, project, 'Docs', 'Pins.csv'), 'Pin,Net\n2,Ground');
  await fs.writeFile(path.join(workspace, project, '.tinycad-private', 'Notes.txt'), 'Private ground');
  const search = (options) => request(url, { operation: 'chat-search', project, ...options });
  const matches = await search({ query: 'ground' });
  assert.equal(matches.status, 200);
  assert.deepEqual(matches.value.matches, [
    { path: 'Docs/Pins.csv', kind: 'file', line: 2, text: '2,Ground' },
    { path: 'Notes.txt', kind: 'file', line: 1, text: 'Pin 1 is ground.' },
  ]);
  assert.equal(matches.value.nextCursor, null);
  const design = '<TinyCADSheets><TinyCAD><NAME>Local design</NAME></TinyCAD></TinyCADSheets>';
  const created = await request(url, { operation: 'chat-create-design', project, relative: './Docs/New.dsn' }, design);
  assert.equal(created.status, 200, JSON.stringify(created.value));
  assert.equal(created.value.id, '/Example/Docs/New.dsn');
  const opened = await request(url, { operation: 'chat-open-design', project, relative: 'Docs\\New.dsn' });
  assert.equal(opened.value.data, design);
  assert.equal(opened.value.version, created.value.version);
  assert.equal((await request(url, { operation: 'chat-create-design', project, relative: 'Docs/New.dsn' }, 'overwrite')).status, 409);
  assert.equal((await request(url, { operation: 'chat-create-design', project, relative: '../Outside.dsn' }, design)).status, 400);
  const chat = { id: 'design-chat', messages: [
    { role: 'user', text: 'Where is ground?', editorContext: { data: { target: 'Board.dsn' } },
      attachments: [{ name: 'schematic.png', mime: 'image/png', data: 'aGVsbG8=' }] },
    { role: 'assistant', reasoning: 'Check the design.', calls: [{ id: 'lookup', name: 'read_netlist', arguments: {} }],
      native: { responses: [{ type: 'reasoning', encrypted_content: 'opaque' }] }, usage: { inputTokens: 18 } },
    { role: 'tool', call: { id: 'lookup', name: 'read_netlist', arguments: {} }, result: { data: { ground: '0' } } },
    { role: 'assistant', text: 'Ground is net 0.' },
  ] };
  const savedChat = await request(url, { operation: 'save-chat-history', project }, JSON.stringify(chat));
  assert.equal(savedChat.status, 200, JSON.stringify(savedChat.value));
  assert.deepEqual((await request(url, { operation: 'chat-history', project })).value,
    [{ id: chat.id, overview: true, messages: [{ role: 'user', text: 'Where is ground?', activityStarted: null }] }]);
  assert.deepEqual((await request(url, { operation: 'chat-transcript', project, chatId: chat.id })).value, chat);
  const remember = await request(url, { operation: 'chat-remember', project, note: 'Ground at J1 pin 2.' });
  assert.equal(remember.status, 200, JSON.stringify(remember.value));
  const recall = await request(url, { operation: 'chat-recall', project, query: 'Grou' });
  assert.deepEqual(recall.value.memories, [{ id: remember.value.id, note: 'Ground at J1 pin 2.' }]);
  const other = '/Other';
  await fs.mkdir(path.join(workspace, other));
  await request(url, { operation: 'open-project-folder', id: other });
  assert.deepEqual((await request(url, { operation: 'chat-history', project: other })).value, []);
  assert.deepEqual((await request(url, { operation: 'chat-recall', project: other })).value.memories, []);
  assert.deepEqual((await request(url, { operation: 'chat-forget', project, id: remember.value.id })).value, { removed: true });
  assert.deepEqual((await request(url, { operation: 'chat-recall', project })).value.memories, []);
  for (let index = 0; index < 10; index++)
    assert.equal((await request(url, { operation: 'chat-remember', project, note: 'Circuit note ' + index })).status, 200);
  const firstPage = (await request(url, { operation: 'chat-recall', project })).value;
  assert.equal(firstPage.memories.length, 8);
  assert.equal(firstPage.nextOffset, 8);
  const nextPage = (await request(url, { operation: 'chat-recall', project, offset: firstPage.nextOffset })).value;
  assert.deepEqual(nextPage.memories.map(({ note }) => note), ['Circuit note 1', 'Circuit note 0']);
  assert.equal(nextPage.nextOffset, undefined);
  assert.equal((await request(url, { operation: 'chat-recall', project, offset: -1 })).status, 400);
  await request(url, { operation: 'chat-remember', project: other, note: 'Other project note.' });
  const getBrief = (target) => request(url, { operation: 'chat-project-brief', project: target });
  const saveBrief = (target, brief) => request(url, { operation: 'chat-project-brief', project: target, brief });
  const brief = 'A test fixture for connector pin mapping.';
  const otherBrief = 'Another board.';
  assert.deepEqual((await getBrief(project)).value, { brief: '' });
  const root = path.join(workspace, project);
  const marker = path.join(root, '.tcproject');
  await fs.writeFile(path.join(root, 'Example.tcproject'), JSON.stringify({ projectBrief: 'Old prefixed file' }));
  assert.deepEqual((await getBrief(project)).value, { brief: '' });
  await fs.writeFile(marker, JSON.stringify({ otherSetting: { keep: true } }));
  assert.deepEqual((await saveBrief(project, brief)).value, { brief });
  assert.deepEqual(JSON.parse(await fs.readFile(marker, 'utf8')), {
    otherSetting: { keep: true }, projectBrief: brief,
  });
  assert.deepEqual((await request(url, { operation: 'list', folder: project })).value
    .filter(({ folder }) => !folder).map(({ name }) => name), ['.tcproject']);
  assert.equal((await saveBrief(project, 'x'.repeat(601))).status, 400);
  const stale = await request(url, { operation: 'chat-project-brief', project, brief: 'Stale', previousBrief: '' });
  assert.deepEqual(stale.value, { brief });
  assert.deepEqual((await getBrief(project)).value, { brief });
  assert.deepEqual((await saveBrief(other, otherBrief)).value, { brief: otherBrief });
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(workspace, other, '.tcproject'), 'utf8')), {
    projectBrief: otherBrief,
  });
  assert.deepEqual((await request(url, { operation: 'chat-clear-memories', project })).value, { removed: 10 });
  assert.deepEqual((await getBrief(project)).value, { brief: '' });
  assert.deepEqual(JSON.parse(await fs.readFile(marker, 'utf8')), { otherSetting: { keep: true } });
  assert.deepEqual((await getBrief(other)).value, { brief: otherBrief });
  assert.deepEqual((await request(url, { operation: 'chat-recall', project, query: 'Circuit' })).value.memories, []);
  assert.equal((await request(url, { operation: 'chat-recall', project: other })).value.memories.length, 1);
  assert.deepEqual((await request(url, { operation: 'chat-transcript', project, chatId: chat.id })).value, chat);
  assert.equal(await fs.readFile(path.join(workspace, project, '.gitignore'), 'utf8'), '/.tc/\n');
  assert.ok((await fs.stat(path.join(workspace, project, '.tc', 'project.sqlite'))).isFile());
  assert.equal((await request(url, { operation: 'read', id: project + '/.tc/project.sqlite' })).status, 400);
  assert.equal((await search({ query: 'ground', relative: '.tinycad-private' })).status, 400);
  assert.equal((await search({ query: 'ground', project: '/' })).status, 400);
  for (const relative of ['../Example/Notes.txt', '.tinycad-private'])
    assert.equal((await request(url, { operation: 'chat-read', project, relative })).status, 400);
  if (os.platform() !== 'win32') {
    await fs.symlink('Notes.txt', path.join(workspace, project, 'Link.txt'));
    assert.equal((await request(url, { operation: 'chat-read', project, relative: 'Link.txt' })).status, 400);
  }
});

test('workspace Git is opt-in and confined to independent project repositories', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'tinycad-git-server-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const workspace = path.join(temp, 'data');
  const assets = path.join(temp, 'web');
  await fs.mkdir(assets);
  await fs.writeFile(path.join(assets, 'index.html'), '<script src="app.js"></script>');
  const off = await start(t, path.join(temp, 'plain'), assets);
  const url = await start(t, workspace, assets, undefined, { git: true });
  const folder = '/Test';
  const call = (command, fields = {}, directory = folder, base = url) =>
    request(base, { operation: 'git', folder: directory, request: { command, ...fields } });
  assert.equal((await call('status', {}, folder, off)).status, 400);
  assert.doesNotMatch(await (await fetch(off)).text(), /tinycad-workspace/);
  assert.match(await (await fetch(url)).text(), /name="tinycad-workspace" content="git"/);
  await fs.mkdir(path.join(workspace, 'Test'));
  await fs.mkdir(path.join(workspace, 'Test', 'nested'));
  for (const id of ['/', '/Test/nested', '/..', '/.tinycad-workspace']) {
    assert.equal((await call('init', {}, id)).status, 400);
  }
  const initial = await call('init');
  assert.equal(initial.status, 200);
  assert.equal(initial.value.root, folder);
  assert.equal((await call('review-file', { path: '../outside.dsn' })).status, 400);
  assert.equal((await call('remote-add', { remote: 'origin', url: 'file:///outside' })).status, 400);
  assert.equal((await request(url, { operation: 'git-clone', source: '/outside', name: 'Other' })).status, 400);
  const bytes = Buffer.from([0, 1, 2, 128, 255]);
  await fs.writeFile(path.join(workspace, 'Test', 'demo.dzn'), bytes);
  const staged = await call('stage', { path: 'demo.dzn' });
  assert.equal(staged.value.root, folder);
  const pair = await call('review-file', { path: 'demo.dzn', staged: true });
  assert.equal(pair.value.before, null);
  assert.deepEqual(Buffer.from(pair.value.after, 'base64'), bytes);
  await fs.mkdir(path.join(workspace, 'Other'));
  await fs.writeFile(path.join(workspace, 'Other', '.git'), 'gitdir: ../Test/.git\n');
  assert.equal((await call('status', {}, '/Other')).status, 400);
});
