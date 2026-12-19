import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { loadComponent } from './load-component.mjs';
import * as projectFiles from '../../shared/projectFiles.js';
import { recentProjectFolders, registerProjectFiles } from '../../electron/projectFiles.js';

test('desktop single-file chat history uses the app data SQLite database independently of projects', async (t) => {
  const tmp = path.resolve('.tmp');
  await mkdir(tmp, { recursive: true });
  const directory = await mkdtemp(path.join(tmp, 'desktop-chat-history-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const userData = path.join(directory, 'Profile');
  const project = path.join(directory, 'Project');
  await mkdir(project);
  const mainFrame = {};
  const webContents = { mainFrame };
  let handle;
  const options = {
    ipcMain: { handle: (_, callback) => { handle = callback; } },
    getWindow: () => ({ webContents }),
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [project] }) },
    store: { get: (_, fallback) => fallback, set() {} },
    documents: directory, userData,
  };
  registerProjectFiles(options);
  const request = (payload) => handle({ sender: webContents, senderFrame: mainFrame }, payload);
  const encode = (chat) => new TextEncoder().encode(JSON.stringify(chat));
  const chat = { id: 'same-id', messages: [
    { role: 'user', text: 'Check this reference', attachments: [{ name: 'reference.png', mime: 'image/png', data: 'aGVsbG8=' }] },
    { role: 'assistant', text: 'Saved response.' },
  ] };
  assert.deepEqual(await request({ operation: 'app-chat-history' }), []);
  await request({ operation: 'save-app-chat-history', data: encode(chat) });
  await request({ operation: 'save-app-chat-history', data: encode({
    ...chat, messages: [{ role: 'user', text: 'Older import' }],
  }), importing: true });
  registerProjectFiles(options);
  assert.deepEqual(await request({ operation: 'app-chat-transcript', chatId: chat.id }), chat);
  assert.deepEqual(await request({ operation: 'app-chat-history' }), [{
    id: chat.id, overview: true,
    messages: [{ role: 'user', text: 'Check this reference', activityStarted: null }],
  }]);
  const database = new DatabaseSync(path.join(userData, 'chat-history.sqlite'), { readOnly: true });
  try {
    assert.deepEqual(database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all()
      .map(({ name }) => name), ['chats']);
  } finally {
    database.close();
  }
  await assert.rejects(readFile(path.join(userData, '.gitignore')), { code: 'ENOENT' });
  await request({ operation: 'choose-project-folder' });
  assert.deepEqual(await request({ operation: 'chat-history', project }), []);
  const projectChat = { ...chat, messages: [{ role: 'user', text: 'Project chat' }] };
  await request({ operation: 'save-chat-history', project, data: encode(projectChat) });
  assert.deepEqual(await request({ operation: 'chat-transcript', project, chatId: chat.id }), projectChat);
  assert.deepEqual(await request({ operation: 'app-chat-transcript', chatId: chat.id }), chat);

  const note = 'R1 is the input resistor.';
  const brief = 'A circuit for checking the input stage.';
  await request({ operation: 'chat-remember', project, note });
  await request({ operation: 'chat-project-brief', project, brief });
  const projectDatabase = path.join(project, '.tc', 'project.sqlite');
  const contents = await readFile(projectDatabase);
  await request({ operation: 'save-app-chat-history', data: encode({ ...chat, id: 'another-standalone-chat' }) });
  assert.deepEqual(await readFile(projectDatabase), contents);
  assert.deepEqual(await request({ operation: 'chat-transcript', project, chatId: chat.id }), projectChat);
  assert.deepEqual((await request({ operation: 'chat-recall', project })).memories.map((entry) => entry.note), [note]);
  assert.deepEqual(await request({ operation: 'chat-project-brief', project }), { brief });
  assert.equal(await readFile(path.join(project, '.gitignore'), 'utf8'), '/.tc/\n');

  // A recipient gets the shared brief, but no private history or notes.
  const copy = path.join(directory, 'Recipient');
  await mkdir(copy);
  await copyFile(path.join(project, '.tcproject'), path.join(copy, '.tcproject'));
  registerProjectFiles({
    ...options,
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [copy] }) },
  });
  await request({ operation: 'choose-project-folder' });
  const recipient = operation => request({ operation, project: copy });
  assert.deepEqual(await recipient('chat-history'), []);
  assert.deepEqual((await recipient('chat-recall')).memories, []);
  assert.deepEqual(await recipient('chat-project-brief'), { brief });
  await recipient('chat-clear-memories');
  assert.equal(JSON.parse(await readFile(path.join(copy, '.tcproject'), 'utf8')).projectBrief, undefined);
});

test('VHDL export writes to the configured Electron project folder', async (t) => {
  const tmp = path.resolve('.tmp');
  await mkdir(tmp, { recursive: true });
  const project = await mkdtemp(path.join(tmp, 'vhdl-output-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  let handle;
  const mainFrame = {};
  const webContents = { mainFrame };
  registerProjectFiles({
    ipcMain: { handle: (_, callback) => { handle = callback; } },
    getWindow: () => ({ webContents }),
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [project] }) },
    store: { get: (_, fallback) => fallback, set() {} },
    documents: project,
  });
  const request = (payload) => handle({ sender: webContents, senderFrame: mainFrame }, payload);
  await request({ operation: 'choose-project-folder' });
  const window = globalThis.window;
  globalThis.window = { dispatchEvent() {} };
  t.after(() => { globalThis.window = window; });
  const { saveProjectVhdl } = loadComponent('src/io/projectVhdl.ts', {
    '../i18n': { t: key => key },
    './projects': { projectRequest: request },
    '../../shared/projectFiles': projectFiles,
    './projectStorage': { projectFilesChanged: 'project-files-changed' },
  });
  const saved = () => saveProjectVhdl(project, 'Circuit.dsn', () => 'entity Circuit is end;', () => true);
  assert.equal(await saved(), true);
  assert.equal(await readFile(path.join(project, 'output', 'Circuit.vhdl'), 'utf8'), 'entity Circuit is end;');
  await writeFile(path.join(project, '.tcproject'), '{"vhdlOutputFolder":"With Spaces"}');
  assert.equal(await saved(), true);
  assert.equal(await readFile(path.join(project, 'With Spaces', 'Circuit.vhdl'), 'utf8'), 'entity Circuit is end;');
});

test('hierarchical schematics and chat stay within the active project', async (t) => {
  const parent = path.resolve('.tmp');
  await mkdir(parent, { recursive: true });
  const area = await mkdtemp(path.join(parent, 'chat-project-'));
  t.after(() => rm(area, { recursive: true, force: true }));
  const project = path.join(area, 'Project');
  const outside = path.join(area, 'Outside');
  await Promise.all([
    mkdir(path.join(project, 'Docs'), { recursive: true }),
    mkdir(path.join(project, '.git'), { recursive: true }),
    mkdir(outside),
  ]);
  await Promise.all([
    writeFile(path.join(project, 'Docs', 'Pins.txt'), 'Pin 1: VCC'),
    writeFile(path.join(project, 'Docs', 'Top.dsn'), '<TinyCAD/>'),
    writeFile(path.join(project, 'Child.dsn'), '<TinyCADSheets/>'),
    writeFile(path.join(project, '.git', 'config'), 'git metadata'),
    writeFile(path.join(outside, 'Private.txt'), 'outside data'),
    writeFile(path.join(outside, 'Child.dsn'), '<TinyCADSheets><HierarchicalSymbol/></TinyCADSheets>'),
    symlink(outside, path.join(project, 'Linked'), process.platform === 'win32' ? 'junction' : 'dir'),
  ]);
  const mainFrame = {};
  const webContents = { mainFrame };
  let handler;
  let selected = project;
  const configuration = new Map();
  configuration.set('externalHierarchicalSchematics', [
    { project, filename: path.join(outside, 'Child.dsn') },
  ]);
  registerProjectFiles({
    ipcMain: { handle: (_, callback) => { handler = callback; } },
    getWindow: () => ({ webContents }),
    dialog: {
      showOpenDialog: async () => ({ canceled: false, filePaths: [selected] }),
    },
    store: { get: (key, fallback) => configuration.get(key) ?? fallback, set: (key, value) => configuration.set(key, value) },
    documents: area,
  });
  const request = (payload) => handler({ sender: webContents, senderFrame: mainFrame }, payload);
  const search = (options) => request({ operation: 'chat-search', project, ...options });
  await assert.rejects(request({ operation: 'chat-list', project }), /inside the current project/);
  await assert.rejects(search({ query: 'VCC' }), /inside the current project/);
  await request({ operation: 'choose-project-folder' });
  selected = outside;
  await request({ operation: 'choose-project-folder' });
  assert.deepEqual(await request({ operation: 'chat-list', project }), {
    entries: [{ path: 'Docs', kind: 'folder' }, { path: 'Child.dsn', kind: 'file' }], nextOffset: null,
  });
  assert.deepEqual((await request({ operation: 'chat-list', project, relative: 'Docs' })).entries,
    [{ path: 'Docs/Pins.txt', kind: 'file' }, { path: 'Docs/Top.dsn', kind: 'file' }]);
  const data = await request({ operation: 'chat-read', project, relative: 'Docs/Pins.txt' });
  assert.equal(new TextDecoder().decode(data), 'Pin 1: VCC');
  const windowsRelative = await request({ operation: 'chat-read', project, relative: '.\\Docs\\Pins.txt' });
  assert.equal(new TextDecoder().decode(windowsRelative), 'Pin 1: VCC');
  for (const relative of ['../Outside/Private.txt', '..\\Outside\\Private.txt', path.join(outside, 'Private.txt'), '.git/config'])
    await assert.rejects(request({ operation: 'chat-read', project, relative }), /inside the current project/);
  await assert.rejects(request({ operation: 'chat-read', project, relative: 'Linked/Private.txt' }), /Symbolic links/);
  assert.deepEqual((await search({ query: 'vcc' })).matches,
    [{ path: 'Docs/Pins.txt', kind: 'file', line: 1, text: 'Pin 1: VCC' }]);
  assert.deepEqual((await search({ query: 'vcc', caseSensitive: true })).matches, []);
  assert.deepEqual((await search({ query: '', mode: 'path' })).matches, [
    { path: 'Child.dsn', kind: 'file' },
    { path: 'Docs', kind: 'folder' },
    { path: 'Docs/Pins.txt', kind: 'file' },
    { path: 'Docs/Top.dsn', kind: 'file' },
  ]);
  for (const query of ['outside data', 'git metadata'])
    assert.deepEqual((await search({ query })).matches, []);
  await assert.rejects(search({ query: 'VCC', relative: '../Outside' }), /inside the current project/);
  await assert.rejects(search({ query: 'VCC', relative: 'Linked' }), /Symbolic links/);
  await assert.rejects(search({ query: 'VCC', relative: 'Docs', cursor: { path: 'Child.dsn', line: 1 } }), /cursor/);

  await writeFile(path.join(project, 'Docs', 'Bulk.txt'), 'MATCH.\r\n'.repeat(55));
  await writeFile(path.join(project, 'Docs', 'Binary.bin'), Buffer.from([0, 1, 2, 3]));
  const first = await search({ query: 'match.', relative: 'Docs' });
  assert.equal(first.matches.length, 50);
  assert.equal(first.skipped.nonText, 1);
  assert.deepEqual(first.nextCursor, { path: 'Docs/Bulk.txt', line: 51 });
  const next = await search({ query: 'match.', relative: 'Docs', cursor: first.nextCursor });
  assert.equal(next.matches.length, 5);
  assert.equal(next.matches.at(-1).line, 55);
  assert.equal(next.matches.at(-1).text, 'MATCH.');
  assert.equal(next.nextCursor, null);
  const owner = path.join(project, 'Docs', 'Top.dsn');
  const linked = await request({ operation: 'read-hierarchical-drawing', project, owner, filename: '..\\Child.dsn' });
  assert.equal(linked.id, path.join(project, 'Child.dsn'));
  assert.equal(linked.relative, '../Child.dsn');
  assert.equal(new TextDecoder().decode(linked.data), '<TinyCADSheets/>');
  assert.match(linked.version, /^[a-f0-9]{64}$/);
  assert.deepEqual(await request({
    operation: 'rebase-hierarchical-links', project, owner: path.join(project, 'Copy.dsn'),
    links: [{ owner, filename: '..\\Child.dsn' }],
  }), ['Child.dsn']);
  const external = {
    operation: 'read-hierarchical-drawing', project, owner, filename: '../../Outside/Child.dsn',
  };
  await assert.rejects(request(external), /outside the open project/);
  await assert.rejects(request({ ...external, allowExternal: true }), /outside the open project/);
  await assert.rejects(request({
    operation: 'rebase-hierarchical-links', project, owner: path.join(project, 'Copy.dsn'),
    links: [{ owner, filename: external.filename }],
  }), /outside the open project/);
  selected = path.join(outside, 'Child.dsn');
  await assert.rejects(request({ operation: 'choose-hierarchical-drawing', project }), /outside the open project/);
  selected = path.join(project, 'Child.dsn');
  assert.equal((await request({ operation: 'choose-hierarchical-drawing', project })).id, selected);
  assert.equal((await request({ ...external, filename: selected })).relative, '../Child.dsn');
  assert.equal((await request({ ...external, owner: undefined, filename: 'Child.dsn' })).relative, 'Child.dsn');
  await assert.rejects(request({ operation: 'chat-read', project, relative: '../Outside/Child.dsn' }), /inside the current project/);
  await assert.rejects(request({ ...external, owner: undefined, filename: 'Linked/Child.dsn' }), /Symbolic links/);
});

test('project custom libraries are saved only on edits and reopen with relative project paths', async (t) => {
  const area = await mkdtemp(path.resolve('.tmp', 'project-libraries-'));
  t.after(() => rm(area, { recursive: true, force: true }));
  const project = path.join(area, 'Project');
  const libraries = path.join(project, 'Libraries');
  const internal = path.join(libraries, 'Local.tclib');
  const external = path.join(area, 'Shared.tclib');
  const marker = path.join(project, '.tcproject');
  await mkdir(libraries, { recursive: true });
  await Promise.all([writeFile(internal, ''), writeFile(external, '')]);
  const mainFrame = {};
  const webContents = { mainFrame };
  const preferences = new Map();
  let handle;
  let selected = project;
  let pickerOptions;
  registerProjectFiles({
    ipcMain: { handle: (_, callback) => { handle = callback; } },
    getWindow: () => ({ webContents }),
    dialog: {
      showOpenDialog: async (_, options) => {
        pickerOptions = options;
        return { canceled: false, filePaths: [selected] };
      },
    },
    store: { get: (key, fallback) => preferences.get(key) ?? fallback, set: (key, value) => preferences.set(key, value) },
    documents: area,
  });
  const request = (operation, fields = {}) => handle(
    { sender: webContents, senderFrame: mainFrame }, { operation, project, ...fields },
  );
  await request('choose-project-folder');
  assert.equal((await request('project-library-config')).saved, false);
  await assert.rejects(readFile(marker), { code: 'ENOENT' });
  const local = { id: internal, name: 'Local.tclib' };
  assert.deepEqual(await request('choose-project-libraries', { id: internal }), [local]);
  assert.equal((await request('read-project-library', { id: internal })).fileId, internal);
  await assert.rejects(request('choose-project-libraries', { id: external }), /grant the project access/);
  await assert.rejects(request('read-project-library', { id: external }), /grant the project access/);
  selected = external;
  const shared = { id: external, name: 'Shared.tclib' };
  assert.deepEqual(await request('choose-project-libraries'), [shared]);
  assert.equal(pickerOptions.defaultPath, project);
  assert.equal((await request('read-project-library', { id: external })).fileId, external);
  await assert.rejects(readFile(marker), { code: 'ENOENT' });

  const config = { libraries: [local, shared], libraryFolders: [] };
  await request('save-project-library-config', { config, initialOnly: true });
  const content = await readFile(marker, 'utf8');
  assert.deepEqual(JSON.parse(content).libraries.libraries.map(({ id }) => id), ['Libraries/Local.tclib']);
  await request('save-project-library-config', { config: { ...config, libraries: [] }, initialOnly: true });
  assert.equal(await readFile(marker, 'utf8'), content);
  assert.deepEqual(await request('project-library-config'), { saved: true, config });
  assert.equal(preferences.has('libraries'), false);
  await request('save-project-library-config', { config: { ...config, libraries: [local] } });
  assert.deepEqual((await request('project-library-config')).config.libraries, [local]);
  const moved = path.join(area, 'Moved');
  await rename(project, moved);
  selected = moved;
  await request('choose-project-folder');
  assert.deepEqual((await request('project-library-config', { project: moved })).config.libraries, [
    { ...local, id: path.join(moved, 'Libraries', 'Local.tclib') },
  ]);
});

test('remembers export destinations per drawing and format in the project settings', async (t) => {
  const parent = path.resolve('.tmp');
  await mkdir(parent, { recursive: true });
  const area = await mkdtemp(path.join(parent, 'design-exports-'));
  t.after(() => rm(area, { recursive: true, force: true }));
  const folder = path.join(area, 'Project');
  const other = path.join(folder, 'Other');
  await mkdir(other, { recursive: true });
  const marker = path.join(folder, '.tcproject');
  const libraries = { version: 1, libraries: [], libraryFolders: [] };
  await writeFile(marker, JSON.stringify({ libraries }));
  const drawingId = path.join(folder, 'Circuit.dsn');
  const secondId = path.join(other, 'Circuit.dsn');
  await Promise.all([drawingId, secondId].map((id) => writeFile(id, 'drawing')));
  const preferences = new Map();
  const mainFrame = {};
  const webContents = { mainFrame };
  let selection;
  let dialogues = [];
  const register = async (localPreferences = preferences) => {
    let handle;
    registerProjectFiles({
      ipcMain: { handle: (_, callback) => { handle = callback; } },
      getWindow: () => ({ webContents }),
      dialog: {
        showOpenDialog: async () => ({ canceled: false, filePaths: [folder] }),
        showSaveDialog: async (_, options) => {
          dialogues.push(options);
          return selection ? { canceled: false, filePath: selection } : { canceled: true };
        },
      },
      store: {
        get: (key, fallback) => localPreferences.get(key) ?? fallback,
        set: (key, value) => localPreferences.set(key, value),
      },
      documents: area,
    });
    const request = (payload) => handle({ sender: webContents, senderFrame: mainFrame }, payload);
    await request({ operation: 'choose-project-folder' });
    return request;
  };
  const first = { project: folder, drawingId, name: 'Circuit.dsn', draftId: 'draft-one' };
  const second = { ...first, drawingId: secondId, draftId: 'draft-two' };
  const bom = path.join(folder, 'Components.csv');
  const netlist = path.join(area, 'Board.net');
  function save(request, source, format, text, saveAs = true) {
    return request({ operation: 'save-design-export', ...source, format, text, saveAs });
  }
  const location = (request, source, format) => request({ operation: 'export-destination', ...source, format });
  async function readSettings() {
    const settings = JSON.parse(await readFile(marker, 'utf8'));
    assert.deepEqual(settings.libraries, libraries);
    return settings.exports;
  }
  let request = await register();
  selection = bom;
  assert.equal(await save(request, first, 'bom', 'parts'), true);
  assert.equal(await location(request, second, 'bom'), null);
  selection = netlist;
  await save(request, first, 'PADS-PCB', 'nets');
  assert.deepEqual((await readSettings()).drawings, {
    'Circuit.dsn': { bom: 'Components.csv' },
  });

  await assert.rejects(save(request, second, 'VHDL', 'hdl'), /Invalid export format/);

  request = await register();
  dialogues = [];
  selection = undefined;
  assert.equal(await save(request, first, 'bom', 'updated', false), true);
  assert.equal(dialogues.length, 0);
  assert.equal(await readFile(bom, 'utf8'), 'updated');
  assert.equal(await location(request, { ...first, project: undefined }, 'bom'), bom);
  assert.equal(await save(request, first, 'PADS-PCB', 'cancelled'), false);
  assert.equal(dialogues.at(-1).defaultPath, netlist);
  assert.equal(await readFile(netlist, 'utf8'), 'nets');

  const imported = await register(new Map());
  assert.equal(await save(imported, first, 'bom', 'not authorized', false), false);
  assert.equal(dialogues.at(-1).defaultPath, bom);
  assert.equal(await readFile(bom, 'utf8'), 'updated');

  const draft = { project: folder, name: 'New.dsn', draftId: 'draft-three' };
  const draftNetlist = path.join(other, 'Custom.net');
  selection = draftNetlist;
  await save(request, draft, 'PADS-PCB', 'draft nets');
  assert.equal((await readSettings()).drafts, undefined);
  request = await register(new Map());
  assert.equal(await location(request, draft, 'PADS-PCB'), draftNetlist);
  assert.equal(await location(request, { ...draft, draftId: 'unrelated' }, 'PADS-PCB'), null);
  const saved = { ...draft, name: 'Renamed.dsn', drawingId: path.join(other, 'Renamed.dsn') };
  await writeFile(saved.drawingId, 'drawing');
  await request({ operation: 'bind-design-exports', ...saved });
  const settings = await readSettings();
  assert.equal(settings.drafts, undefined);
  assert.deepEqual(settings.drawings['Other/Renamed.dsn'], {
    'PADS-PCB': 'Other/Custom.net',
  });
  assert.equal(await location(await register(new Map()), saved, 'PADS-PCB'), draftNetlist);
});

test('reopens recent project folders in order without granting access to arbitrary folders', async (t) => {
  const parent = path.resolve('.tmp');
  await mkdir(parent, { recursive: true });
  const area = await mkdtemp(path.join(parent, 'project-recent-'));
  t.after(() => rm(area, { recursive: true, force: true }));
  const documents = path.join(area, 'Documents');
  const first = path.join(area, 'First');
  const second = path.join(area, 'Second');
  await Promise.all([documents, first, second].map((folder) => mkdir(folder)));
  const preferences = new Map([['recentProjectFolder', first]]);
  const store = {
    get: (key, fallback) => preferences.get(key) ?? fallback,
    set: (key, value) => preferences.set(key, value),
  };
  const mainFrame = {};
  const webContents = { mainFrame };
  let handler;
  registerProjectFiles({
    ipcMain: { handle: (_, callback) => { handler = callback; } },
    getWindow: () => ({ webContents }),
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [second] }) },
    store,
    documents,
  });
  const request = (payload) => handler({ sender: webContents, senderFrame: mainFrame }, payload);

  assert.deepEqual(recentProjectFolders(store), [first]);
  await request({ operation: 'choose-project-folder' });
  assert.deepEqual(recentProjectFolders(store), [second, first]);
  await assert.rejects(request({ operation: 'open-recent-project-folder', id: area }), /unavailable/);
  assert.deepEqual(await request({ operation: 'open-recent-project-folder', id: first }), {
    id: first, name: 'First',
  });
  assert.deepEqual(recentProjectFolders(store), [first, second]);
  await rm(first, { recursive: true });
  await assert.rejects(request({ operation: 'open-recent-project-folder', id: first }), /Cannot open project folder/);
  assert.deepEqual(await request({ operation: 'recent-project-folder' }), {
    id: second, name: 'Second',
  });
});

test('Electron project storage preserves existing files and rejects writes based on a stale revision', async (t) => {
  const parent = path.resolve('.tmp');
  await mkdir(parent, { recursive: true });
  const area = await mkdtemp(path.join(parent, 'project-storage-'));
  t.after(() => rm(area, { recursive: true, force: true }));
  const root = path.join(area, 'Projects');
  await mkdir(root);
  const outside = path.join(area, 'outside.tcproject');
  await writeFile(outside, 'outside');
  await writeFile(path.join(root, 'drawing.dsn'), 'standalone');

  const mainFrame = {};
  const webContents = { mainFrame };
  let handler;
  const trash = [];
  registerProjectFiles({
    ipcMain: {
      handle: (_, callback) => {
        handler = callback;
      },
    },
    getWindow: () => ({ webContents }),
    store: { get: (_, fallback) => fallback },
    documents: root,
    shell: {
      trashItem: async (filename) => {
        trash.push(filename);
      },
    },
  });
  const request = (operation) =>
    handler({ sender: webContents, senderFrame: mainFrame }, operation);
  await assert.rejects(
    request({ operation: 'read', id: outside }),
    /outside the project folder/,
  );
  await assert.rejects(
    handler({ sender: webContents, senderFrame: {} }, { operation: 'root' }),
    /main frame/,
  );
  assert.deepEqual(await request({ operation: 'list', folder: root }), []);

  const file = {
    operation: 'write',
    name: '.tcproject',
    folder: root,
    data: new Uint8Array([1, 2, 3]),
  };
  const created = await request(file);
  await assert.rejects(request(file), /EEXIST/);
  const update = {
    ...file,
    id: created.id,
    version: created.version,
    data: new Uint8Array([4, 5, 6]),
  };
  const saved = await request(update);
  assert.notEqual(saved.version, created.version);
  await assert.rejects(request(update), /changed on disk/);
  assert.deepEqual(new Uint8Array(await readFile(created.id)), update.data);

  await request({ operation: 'mkdir', folder: root, name: 'Board' });
  const boardFolder = path.join(root, 'Board');
  const moved = await request({
    operation: 'move',
    from: root,
    id: created.id,
    folder: boardFolder,
    name: '.tcproject',
  });
  assert.deepEqual(await request({ operation: 'read', id: moved.id }), {
    data: update.data,
    version: saved.version,
  });
  await request({ operation: 'trash', id: moved.id });
  assert.deepEqual(trash, [moved.id]);
  assert.deepEqual(await request({ operation: 'list', folder: root }), [
    { id: boardFolder, name: 'Board', folder: true },
  ]);
});

test('opens only a queued desktop project and rejects stale launch tickets', async (t) => {
  const parent = path.resolve('.tmp');
  await mkdir(parent, { recursive: true });
  const area = await mkdtemp(path.join(parent, 'project-launch-'));
  t.after(() => rm(area, { recursive: true, force: true }));
  const documents = path.join(area, 'Documents');
  const external = path.join(area, 'External');
  await mkdir(documents);
  await mkdir(external);
  const marker = path.join(external, '.tcproject');
  const neighbor = path.join(area, 'Private.txt');
  await writeFile(marker, 'settings revision 1');
  await writeFile(neighbor, 'outside');

  const mainFrame = {};
  const webContents = { mainFrame };
  let handler;
  let queued;
  const preferences = new Map();
  registerProjectFiles({
    ipcMain: { handle: (_, callback) => { handler = callback; } },
    getWindow: () => ({ webContents }),
    store: {
      get: (key, fallback) => preferences.get(key) ?? fallback,
      set: (key, value) => preferences.set(key, value),
    },
    documents,
    takeProjectOpen: () => {
      const filename = queued;
      queued = undefined;
      return filename;
    },
  });
  const request = (payload) =>
    handler({ sender: webContents, senderFrame: mainFrame }, payload);

  assert.equal(await request({ operation: 'recent-project-folder' }), null);
  assert.equal(await request({ operation: 'open-launch', path: marker }), null);
  queued = marker;
  const first = await request({ operation: 'open-launch' });
  assert.equal(first.marker.id, marker);
  await assert.rejects(request({ operation: 'read', id: marker }), /outside/);
  await writeFile(marker, 'settings revision 2');
  await assert.rejects(
    request({ operation: 'activate-launch', ticket: first.ticket }),
    /changed/,
  );
  await assert.rejects(request({ operation: 'read', id: marker }), /outside/);
  queued = marker;
  const second = await request({ operation: 'open-launch' });
  assert.deepEqual(await request({ operation: 'activate-launch', ticket: second.ticket }), {
    id: external, name: 'External',
  });
  assert.equal(new TextDecoder().decode((await request({ operation: 'read', id: marker })).data),
    'settings revision 2');
  await assert.rejects(request({ operation: 'read', id: neighbor }), /outside/);
  assert.deepEqual(await request({ operation: 'recent-project-folder' }), {
    id: external, name: 'External',
  });
  await rm(external, { recursive: true });
  assert.equal(await request({ operation: 'recent-project-folder' }), null);
  await assert.rejects(
    request({ operation: 'activate-launch', ticket: second.ticket }),
    /no longer available/,
  );
});

test('creates unique empty entries and confirms permanent deletion only after the system trash fails', async (t) => {
  const area = await mkdtemp(path.resolve('.tmp/project-entry-'));
  t.after(() => rm(area, { recursive: true, force: true }));
  const root = path.join(area, 'Project');
  await mkdir(root);
  const frame = {};
  const webContents = { mainFrame: frame };
  let reply = 0;
  let handler;
  const prompts = [];
  registerProjectFiles({
    ipcMain: { handle: (_, callback) => { handler = callback; } },
    getWindow: () => ({ webContents }),
    documents: root,
    store: { get: (_, fallback) => fallback },
    shell: { trashItem: async () => { throw new Error('Trash unavailable'); } },
    dialog: { showMessageBox: async (_, options) => { prompts.push(options); return { response: reply }; } },
  });
  const request = (payload) => handler({ sender: webContents, senderFrame: frame }, payload);
  const create = () => request({ operation: 'create-entry', folder: root, directory: false, extension: '.tclib' });
  const [first, second] = await Promise.all([create(), create()]);
  assert.deepEqual([first.name, second.name].sort(), ['New File 2.tclib', 'New File.tclib']);
  assert.equal((await readFile(first.id)).byteLength, 0);
  await assert.rejects(request({ operation: 'reveal', id: area, directory: true }), /outside/);
  assert.equal(await request({ operation: 'trash', id: first.id, directory: false }), false);
  assert.equal((await readFile(first.id)).byteLength, 0);
  assert.equal(prompts[0].defaultId, 0);
  reply = 1;
  assert.equal(await request({ operation: 'trash', id: first.id, directory: false }), true);
  await assert.rejects(readFile(first.id), { code: 'ENOENT' });
});
