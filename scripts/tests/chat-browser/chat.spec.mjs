import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { serveLayoutApp } from '../layout-browser/serve-app.mjs';
import PDFDocument from 'pdfkit';
import { ZipReader, Uint8ArrayReader, TextWriter } from '@zip.js/zip.js';
import { createServer } from 'node:http';
import { installElectronBridge } from './electron-bridge.mjs';
let app;
const circuit =
  '<TinyCADSheets><TinyCAD><NAME>Main</NAME><WIRE a="10,10" b="30,10"/></TinyCAD><TinyCAD><NAME>Preserve me</NAME><WIRE a="50,50" b="70,50"/></TinyCAD></TinyCADSheets>';
test.beforeAll(async () => {
  test.setTimeout(180000);
  app = await serveLayoutApp('chat-browser', 'electron', 'development');
});
test.afterAll(async () => {
  await app?.close();
});
test.beforeEach(async ({ page }) => {
  page.chatErrors = [];
  page.on('pageerror', (e) => page.chatErrors.push(e.message));
  await installElectronBridge(page);
  await page.goto(app.baseURL);
  await expect(
    page.getByRole('button', { name: 'Chat', exact: true }),
  ).toBeVisible();
});
test.afterEach(async ({ page }) => {
  expect(page.chatErrors).toEqual([]);
});
async function chooseProvider(page, provider, { account = false } = {}) {
  const dialog = page.getByRole('dialog', { name: 'AI settings', exact: true });
  if (!(await dialog.isVisible()))
    await page
      .getByRole('button', { name: 'AI settings', exact: true })
      .click();
  await expect(dialog).toBeVisible();
  while (!(await dialog.getByLabel('Provider', { exact: true }).isVisible()))
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
  await dialog.getByLabel('Provider', { exact: true }).selectOption(provider);
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  if (provider === 'openai' && !account)
    await dialog
      .getByRole('radio', { name: 'Use API Key', exact: true })
      .check();
}
async function connectApiKey(page) {
  const dialog = page.getByRole('dialog', { name: 'AI settings', exact: true });
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();

  await dialog.getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(dialog).not.toBeVisible();
}
async function setThinking(page, level) {
  const slider = page.getByRole('slider', {
    name: 'Thinking level',
    exact: true,
  });
  await slider.press('Home');
  const steps = {
    Minimal: 0,
    Low: 1,
    Medium: 2,
    High: 3,
    'Very high': 4,
    Max: Number(await slider.getAttribute('max')),
  }[level];
  for (let index = 0; index < steps; index++) await slider.press('ArrowRight');
}
async function selectModel(page, model, thinking) {
  await page
    .getByRole('button', {
      name: 'Select model and thinking level',
      exact: true,
    })
    .click();
  await page.getByRole('radio', { name: model, exact: true }).check();
  if (thinking) await setThinking(page, thinking);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
}
const run = (page, name, args = {}) =>
  page.evaluate(({ name, args }) => window.chatTest.execute(name, args), {
    name,
    args,
  });
const snapshot = (page) => page.evaluate(() => window.chatTest.snapshot());

test('project save writes unsaved edits and releases the tabs when the netlist worker stalls', async ({ page }) => {
  async function drawingXml(bytes) {
    const zip = new ZipReader(new Uint8ArrayReader(Uint8Array.from(bytes)));
    try {
      const entry = (await zip.getEntries()).find((e) => e.filename === 'drawing.xml');
      return await entry.getData(new TextWriter());
    } finally {
      await zip.close();
    }
  }
  await page.evaluate((xml) => {
    const root = '/project';
    const files = ['Circuit.dsn', 'Other.dsn'].map((name) => ({
      name, id: root + '/' + name, folder: root, version: 'initial',
      data: new TextEncoder().encode(xml),
    }));
    window.testProjectWrites = [];
    window.electronAPI.onProjectFoldersChanged = () => () => {};
    window.electronAPI.setEditorMenuState = () => {};
    window.electronAPI.projectFiles = async (request) => {
      switch (request.operation) {
        case 'list': return files.map(({ id, name }) => ({ id, name, folder: false }));
        case 'read': return files.find((file) => file.id === request.id);
        case 'project-library-config': return { saved: false, config: { libraries: [], libraryFolders: [] } };
        case 'chat-history': return [];
        case 'write': {
          // Adding a simulation control creates a ZIP drawing alongside the original DSN.
          let file = files.find((file) => file.id === request.id);
          if (request.name !== 'Circuit.dzn' || request.folder !== root)
            throw Error('Wrong save target');
          if (!request.id && !files.some((f) => f.name === request.name)) {
            file = { name: request.name, id: root + '/' + request.name, folder: root };
            files.push(file);
          }
          if (!file || file.name !== request.name || file.version !== request.version)
            throw Error('Wrong save target or revision');
          window.testProjectWrites.push(Array.from(request.data));
          file.data = request.data;
          file.version = 'written-' + window.testProjectWrites.length;
          return { ...file };
        }
      }
    };
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (request, ...args) {
      if (request.command === 'netlist-calculate' && !window.testSaveNetlistStalled) {
        window.testSaveNetlistStalled = true;
        return;
      }
      return send.call(this, request, ...args);
    };
    window.chatTest.openProject({ id: root, name: 'Board' });
  }, circuit);
  const files = page.getByRole('region', { name: 'Project Files' });
  const tabs = page.getByLabel('Open files');
  const tab = (name) => tabs.getByRole('button', { name: new RegExp('^' + name.replace('.', '\\.') + '(?: •)?$') });
  await files.getByRole('button', { name: 'Other.dsn' }).dblclick();
  await expect(tab('Other.dsn')).toHaveAttribute('aria-pressed', 'true');
  await files.getByRole('button', { name: 'Circuit.dsn' }).dblclick();
  await expect(tab('Circuit.dsn')).toHaveAttribute('aria-pressed', 'true');
  const placed = await run(page, 'place_spice_control', {
    control: 'voltage', reference: 'VKEEP', x: 50, y: 40,
  });
  expect(placed.data.applied).toBe(true);
  await expect(tab('Circuit.dsn')).toContainText('•');
  await tab('Save All').click();
  await expect.poll(() => page.evaluate(() => window.testSaveNetlistStalled)).toBe(true);
  await expect(tab('Other.dsn')).toBeDisabled();
  await expect(page.getByText('Wait for the open files to finish saving.')).toHaveCount(0);
  await expect(tab('Other.dsn')).toBeEnabled({ timeout: 20_000 });
  await expect(tab('Save All')).toBeEnabled();
  await expect(tab('Circuit.dzn')).not.toContainText('•');
  const writes = await page.evaluate(() => window.testProjectWrites);
  expect(writes).toHaveLength(1);
  expect(await drawingXml(writes[0])).toContain('VKEEP');
  await tab('Other.dsn').click();
  await expect(tab('Other.dsn')).toHaveAttribute('aria-pressed', 'true');
  await tab('Circuit.dzn').click();
  const next = await run(page, 'place_spice_control', {
    control: 'current', reference: 'IRETRY', x: 70, y: 40,
  });
  expect(next.data.applied).toBe(true);
  await expect(tab('Circuit.dzn')).toContainText('•');
  await tab('Save All').click();
  await expect(tab('Circuit.dzn')).not.toContainText('•');
  const retry = await page.evaluate(() => window.testProjectWrites);
  expect(retry).toHaveLength(2);
  const xml = await drawingXml(retry[1]);
  expect(xml).toContain('VKEEP');
  expect(xml).toContain('IRETRY');
});

test('project chat sends the visible tab and reads linked references through project tools', async ({ page }) => {
  const pdf = new PDFDocument({ size: 'A5' });
  const chunks = [];
  pdf.on('data', (chunk) => chunks.push(chunk));
  const complete = new Promise((resolve) => pdf.on('end', () => resolve(Buffer.concat(chunks))));
  pdf.text('Auxiliary information');
  pdf.addPage().text('Pin 1 VCC, pin 2 GND');
  pdf.end();
  const datasheet = await complete;
  const projectImage = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7X8AAAAASUVORK5CYII=', 'base64');
  const directoryRequests = [];
  await page.exposeFunction('testProjectReference', (request) => {
    directoryRequests.push(request);
    if (request.operation === 'chat-list')
      return { entries: [{ path: 'Docs/Pins.txt', kind: 'file' }], nextOffset: null };
    if (request.operation === 'chat-search')
      return { matches: [{ path: 'Docs/Pins.txt', kind: 'file', line: 1, text: 'Linked pin reference' }], nextCursor: null };
    if (request.relative === 'Docs/Pinout.png') return [...projectImage];
    if (request.relative === 'Docs/Datasheet.pdf') return [...datasheet];
    if (request.relative !== 'Docs/Pins.txt')
      throw new Error('Choose a path inside the current project.');
    return Array.from(Buffer.from('Linked pin reference'));
  });
  await page.evaluate((bytes) => {
    const endpoint = 'http://localhost:11434/v1';
    localStorage.setItem('tinycad.chat.settings.v1', JSON.stringify({ provider: 'ollama', endpoint, model: 'test-local' }));
    localStorage.setItem('tinycad.chat.connection.v1', JSON.stringify({
      kind: 'local', provider: 'ollama', endpoint, models: ['test-local'],
    }));
    const root = { id: '/project', name: 'Board' };
    const history = new Map();
    const memories = [{ id: 1, note: 'Existing project note.' }];
    let brief = '';
    const historyKey = 'tinycad.chat.history.v1:' + root.id;
    localStorage.setItem(historyKey, JSON.stringify([
      { id: 'legacy-chat', messages: [{ role: 'user', text: 'Previous board question' }] },
    ]));
    window.testProjectHistory = history;
    const files = ['Notes.md', 'Datasheet.pdf'].map((name) => ({
      id: root.id + '/' + name, name, folder: false,
    }));
    window.electronAPI.onProjectFoldersChanged = () => () => {};
    window.electronAPI.setEditorMenuState = (state) => { window.testMenuState = state; };
    window.electronAPI.projectFiles = async (request) => {
      if (request.operation === 'app-chat-history' || request.operation === 'app-chat-transcript' ||
          request.operation === 'save-app-chat-history')
        throw new Error('Project chat must use only project history storage.');
      if (request.operation === 'chat-history') return [...history.values()].reverse();
      if (request.operation === 'chat-recall') return { memories };
      if (request.operation === 'chat-project-brief') {
        if (request.brief !== undefined && request.previousBrief === brief) brief = request.brief;
        return { brief };
      }
      if (request.operation === 'chat-remember') {
        const id = memories.length + 1;
        memories.push({ id, note: request.note });
        return { id };
      }
      if (request.operation === 'chat-forget') {
        const index = memories.findIndex(({ id }) => id === request.id);
        if (index >= 0) memories.splice(index, 1);
        return { removed: index >= 0 };
      }
      if (request.operation === 'chat-clear-memories') {
        brief = '';
        return { removed: memories.splice(0).length };
      }
      if (request.operation === 'save-chat-history') {
        const chat = JSON.parse(new TextDecoder().decode(request.data));
        history.set(chat.id, chat);
        return null;
      }
      if (request.operation === 'list') return files;
      if (request.operation === 'git') return null;
      if (request.operation === 'project-library-config')
        return { saved: false, config: { libraries: [], libraryFolders: [] } };
      if (request.operation === 'read') return {
        version: 'initial',
        data: request.id.endsWith('.pdf') ? new Uint8Array(bytes) : new TextEncoder().encode('# Initial'),
      };
      if (['chat-list', 'chat-search'].includes(request.operation)) return window.testProjectReference(request);
      if (request.operation === 'chat-read') return new Uint8Array(await window.testProjectReference(request));
    };
    window.chatTest.openProject(root);
  }, [...datasheet]);

  const requests = [];
  const memoryReviews = [];
  const projectNote = 'Board connector J1 pin 2 is ground.';
  const projectBrief = 'The board is a test fixture for connector pin mapping.';
  const revisedBrief = 'The board is a test fixture for connector pin mapping and power pin verification.';
  const tool = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
  await page.route('http://localhost:11434/v1/chat/completions', async (route) => {
    const request = route.request().postDataJSON();
    if (request.messages[0].content.startsWith('Review this completed TinyCAD project turn')) {
      const payload = JSON.parse(request.messages[1].content[0].text);
      memoryReviews.push(payload);
      const memory = payload.user.includes('J1 pin 2 is ground')
        ? { brief: projectBrief, notes: [projectNote] }
        : { brief: null, notes: [] };
      return route.fulfill({ json: { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(memory) } }] } });
    }
    if (!request.tools?.length)
      return route.fulfill({ json: { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'The board notes and pin reference were read.' } }] } });
    requests.push(request);
    if (requests.length === 3) {
      await expect.poll(() => page.evaluate(() => [...window.testProjectHistory.values()].some(
        ({ messages }) => messages.some(({ call }) => call?.name === 'read_project_file') &&
          !messages.some(({ text }) => text === 'Notes read.'),
      ))).toBe(true);
    }
    let call = {
      1: tool('list', 'list_project_files', { path: 'Docs' }),
      2: [
        tool('search', 'search_project_files', { query: 'pin', path: 'Docs' }),
        tool('read', 'read_project_file', { path: 'Docs/Pins.txt' }),
        tool('project-image', 'read_project_file', { path: 'Docs/Pinout.png' }),
        tool('project-pdf', 'read_project_file', { path: 'Docs/Datasheet.pdf', attach: true, pages: '2' }),
      ],
      4: [
        tool('pdf', 'read_project_file', { path: 'Datasheet.pdf', page: 2, image: true }),
        tool('save-brief', 'save_project_brief', { brief: revisedBrief }),
      ],
      6: tool('create', 'create_ic_symbol', {
        name: 'Datasheet part',
        pins: [
          { name: 'VCC', number: '1', side: 'west', order: 1 },
          { name: 'GND', number: '2', side: 'east', order: 1 },
        ],
      }),
    }[requests.length];
    if (requests.length === 7) {
      const result = JSON.parse(request.messages.find((message) => message.tool_call_id === 'create').content);
      call = tool('export', 'export_file', {
        kind: 'library', filename: 'Datasheet part', componentId: result.componentId,
      });
    }
    await route.fulfill({ json: { choices: [{
      finish_reason: call ? 'tool_calls' : 'stop',
      message: call ? { role: 'assistant', tool_calls: [call].flat() }
        : { role: 'assistant', content: { 3: 'Notes read.', 5: 'Datasheet read.', 8: 'Symbol packaged.' }[requests.length] },
    }] } });
  });

  const files = page.getByRole('region', { name: 'Project Files' });
  const sidebar = page.getByRole('navigation', { name: 'Project views' });
  await sidebar.getByRole('button', { name: 'Files', exact: true }).click();
  await expect(files).toBeVisible();
  await sidebar.getByRole('button', { name: 'Hide side panel' }).click();
  await sidebar.getByRole('button', { name: 'Files', exact: true }).click();
  await expect(files).toBeHidden();
  await sidebar.getByRole('button', { name: 'Show side panel' }).click();
  await files.getByRole('button', { name: 'Notes.md' }).click();
  await expect.poll(() => page.evaluate(() => window.testMenuState)).toEqual({ project: true, editor: 'text' });
  await page.getByRole('tab', { name: 'Source' }).click();
  await page.getByRole('textbox', { name: 'Edit Notes.md' }).fill('# Unsaved board notes');
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
  await prompt.fill('Read this tab and the linked pin reference. J1 pin 2 is ground.');
  await prompt.press('Enter');
  await expect(page.getByText('Notes read.', { exact: true })).toBeVisible();
  const first = requests[0];
  expect(first.messages[0].content).toContain('project mode');
  expect(first.tools.some(({ function: tool }) => tool.name === 'search_project_files')).toBe(true);
  expect(first.tools.some(({ function: tool }) => tool.name === 'recall_project_notes')).toBe(true);
  await page.getByRole('button', { name: 'Project memory', exact: true }).click();
  const memoryView = page.getByRole('region', { name: 'Project memory', exact: true });
  await expect(memoryView.getByText(projectNote, { exact: true })).toBeVisible();
  await expect(memoryView.getByText(projectBrief, { exact: true })).toBeVisible();
  expect(memoryReviews[0].user).toContain('J1 pin 2 is ground');
  expect(memoryReviews[0].reply).toBe('Notes read.');
  expect(JSON.stringify(memoryReviews[0])).not.toContain('data:image/');
  await page.getByRole('button', { name: 'Project memory', exact: true }).click();
  await expect.poll(() => page.evaluate(() => ({
    migrated: window.testProjectHistory.has('legacy-chat'),
    finished: [...window.testProjectHistory.values()].some(({ messages }) => messages.at(-1).text === 'Notes read.'),
    legacy: localStorage.getItem('tinycad.chat.history.v1:/project'),
  }))).toEqual({ migrated: true, finished: true, legacy: null });
  expect(first.messages[1].content[0].text).toContain('Unsaved board notes');
  expect(first.messages[1].content[0].text).toContain('"unsaved":true');
  expect(requests[2].messages.find((message) => message.tool_call_id === 'read').content)
    .toContain('Linked pin reference');
  expect(requests[2].messages.find((message) => message.tool_call_id === 'search').content)
    .toContain('"line":1');
  expect(requests[2].messages.find((message) => message.tool_call_id === 'project-pdf').content)
    .toContain('Datasheet.pdf, page 2');
  const projectMedia = requests[2].messages.at(-1).content.slice(1);
  expect(projectMedia).toHaveLength(2);
  expect(projectMedia[0].image_url.url).toBe(`data:image/png;base64,${projectImage.toString('base64')}`);
  expect(projectMedia[1].image_url.url).toMatch(/^data:image\/png;base64,/);
  expect(directoryRequests.map(({ operation, project, relative }) => [operation, project, relative]))
    .toEqual([
      ['chat-list', '/project', 'Docs'],
      ['chat-search', '/project', 'Docs'],
      ['chat-read', '/project', 'Docs/Pins.txt'],
      ['chat-read', '/project', 'Docs/Pinout.png'],
      ['chat-read', '/project', 'Docs/Datasheet.pdf'],
    ]);

  await page.getByRole('button', { name: 'New chat', exact: true }).click();
  await files.getByRole('button', { name: 'Datasheet.pdf' }).click();
  await expect.poll(() => page.evaluate(() => window.testMenuState)).toEqual({ project: true, editor: 'pdf' });
  await prompt.fill('What pins are shown on this page? The fixture also verifies power pins.');
  await prompt.press('Enter');
  await expect(page.getByText('Datasheet read.', { exact: true })).toBeVisible();
  expect(requests[3].messages[0].content).toContain(projectBrief);
  const active = requests[3].messages.filter((message) => message.role === 'user').at(-1);
  expect(active.content[0].text).toContain('Datasheet.pdf');
  expect(active.content[0].text).toContain('Auxiliary information');
  expect(active.content[1].image_url.url).toMatch(/^data:image\/png;base64,/);
  expect(requests[4].messages.find((message) => message.tool_call_id === 'pdf').content)
    .toContain('Pin 1 VCC, pin 2 GND');
  const briefReceipt = requests[4].messages.find((message) => message.tool_call_id === 'save-brief');
  expect(JSON.parse(briefReceipt.content)).toEqual({ saved: true, brief: revisedBrief });
  expect(requests[4].messages[0].content).toContain(revisedBrief);
  await expect.poll(() => memoryReviews.find(({ user }) => user.includes('verifies power pins'))?.collectBrief).toBe(false);

  const drawing = page.getByLabel('Open files').getByRole('button', { name: /^Close .*\.d[sz]n$/i });
  if (await drawing.count()) await drawing.click();
  await prompt.fill('Create an editable symbol using this datasheet.');
  await prompt.press('Enter');
  await expect(page.getByText('Symbol packaged.', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Datasheet part.TCLib' })).toBeVisible();
  expect(requests[5].messages.filter((message) => message.role === 'user').at(-1).content[0].text)
    .toContain('"editingTarget":null');
  await page.getByRole('button', { name: 'Project memory', exact: true }).click();
  await expect(memoryView.getByText(revisedBrief, { exact: true })).toBeVisible();
  const existing = memoryView.getByRole('listitem').filter({ hasText: 'Existing project note.' });
  await existing.getByRole('button', { name: 'Delete memory', exact: true }).click();
  await expect(existing).toHaveCount(0);
  await expect(memoryView.getByText(projectNote, { exact: true })).toBeVisible();
  page.once('dialog', dialog => dialog.dismiss());
  await memoryView.getByRole('button', { name: 'Delete all memories', exact: true }).click();
  await expect(memoryView.getByText(projectNote, { exact: true })).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await memoryView.getByRole('button', { name: 'Delete all memories', exact: true }).click();
  await expect(memoryView.getByText('No project memories yet.')).toBeVisible();
});

test('project chat keeps its original schematic when the user switches tabs and can open and create targets', async ({ page }) => {
  await page.evaluate((xml) => {
    const base = '/project';
    const conversations = new Map();
    const endpoint = 'http://localhost:11434/v1';
    localStorage.setItem('tinycad.chat.settings.v1', JSON.stringify({ provider: 'ollama', endpoint, model: 'local' }));
    localStorage.setItem('tinycad.chat.connection.v1', JSON.stringify({ kind: 'local', provider: 'ollama', endpoint, models: ['local'] }));
    const files = new Map(['Original.dsn', 'Visible.dsn', 'Existing.dsn'].map((name) =>
      [name, { id: base + '/' + name, folder: base, name, version: '1',
        data: new TextEncoder().encode(xml) }],
    ));
    window.electronAPI.onProjectFoldersChanged = () => () => {};
    window.electronAPI.setEditorMenuState = () => {};
    window.electronAPI.projectFiles = async (request) => {
      if (request.operation === 'chat-history')
        return [...conversations.values()].map((chat) => ({ ...chat, overview: true,
          messages: chat.messages.filter((message) => message.role === 'user') }));
      if (request.operation === 'save-chat-history') {
        const chat = JSON.parse(new TextDecoder().decode(request.data));
        conversations.set(chat.id, chat);
        return null;
      }
      if (request.operation === 'chat-transcript') return conversations.get(request.chatId);
      if (request.operation === 'chat-recall') return { memories: [] };
      if (request.operation === 'chat-remember') return { id: 1 };
      if (request.operation === 'chat-project-brief') return { brief: '' };
      if (request.operation === 'list')
        return [...files.values()].map(({ name, id }) => ({ name, id, folder: false }));
      if (request.operation === 'project-library-config')
        return { saved: false, config: { libraries: [], libraryFolders: [] } };
      if (request.operation === 'read') return files.get(request.id.slice(base.length + 1));
      if (request.operation === 'chat-open-design') return files.get(request.relative);
      if (request.operation === 'chat-create-design') {
        const { relative: name, data } = request;
        const file = { id: base + '/' + name, folder: base, name, version: '1', data };
        files.set(name, file);
        return file;
      }
    };
    window.chatTest.openProject({ id: base, name: 'Board' });
  }, circuit);
  const files = page.getByRole('region', { name: 'Project Files' });
  await files.getByRole('button', { name: 'Original.dsn' }).dblclick();
  await expect.poll(() => page.evaluate(() => window.chatTest.projectTabs().visible)).toBe('Original.dsn');
  let unblock;
  const waitForSwitch = new Promise((resolve) => { unblock = resolve; });
  let requestCount = 0;
  const calls = [
    ['place_spice_control', { control: 'voltage', reference: 'VORIG1', x: 50, y: 40 }],
    ['open_project_design', { path: 'Existing.dsn' }],
    ['place_spice_control', { control: 'current', reference: 'IEXIST1', x: 50, y: 40 }],
    ['create_project_design', { path: 'New.dsn' }],
    ['place_spice_control', { control: 'voltage', reference: 'VNEW1', x: 50, y: 40 }],
    ['remember_project_note', { note: 'The new design has a voltage source.' }],
  ];
  const reviewFailure = page.waitForEvent('console', {
    predicate: (message) => message.text().includes('[project-memory] Could not review the completed turn'),
  });
  await page.route('http://localhost:11434/v1/chat/completions', async (route) => {
    const { messages } = route.request().postDataJSON();
    if (messages[0].content.startsWith('Review this completed TinyCAD project turn'))
      return route.fulfill({ json: { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'A non-JSON reply.' } }] } });
    if (++requestCount === 1) {
      await waitForSwitch;
      return route.fulfill({ json: { choices: [{ finish_reason: 'tool_calls',
        message: { role: 'assistant', reasoning_content: 'I can edit the original and then select the other targets.',
          tool_calls: calls.map(([name, args], i) => ({ id: 'edit-' + i, type: 'function',
            function: { name, arguments: JSON.stringify(args) } })) },
      }] } });
    }
    if (requestCount === 3) {
      expect(messages.some((item) => item.role === 'assistant' && item.content === 'Design edits completed.')).toBe(true);
      expect(messages.some((item) => item.role === 'assistant' && item.content?.includes('Archived tool place_spice_control'))).toBe(true);
      expect(messages.some((item) => item.role === 'tool' || item.tool_calls)).toBe(false);
      return route.fulfill({ json: { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Continued the project conversation.' } }] } });
    }
    const results = messages.filter((item) => item.role === 'tool');
    expect(results).toHaveLength(6);
    expect(results.every((item) => !JSON.parse(item.content).error)).toBe(true);
    await route.fulfill({ json: { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Design edits completed.' } }] } });
  });
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
  await prompt.fill('Add native sources to the original, existing and new designs.');
  await prompt.press('Enter');
  await expect.poll(() => requestCount).toBe(1);
  await files.getByRole('button', { name: 'Visible.dsn' }).dblclick();
  await expect.poll(() => page.evaluate(() => window.chatTest.projectTabs().visible)).toBe('Visible.dsn');
  unblock();
  await expect(page.getByText('Design edits completed.', { exact: true })).toBeVisible();
  await reviewFailure;
  await expect(page.getByText('Saved to project memory.')).toBeVisible();
  await expect(page.getByText('Could not update project memory.')).toHaveCount(0);
  await expect(page.locator('.chat-reasoning summary')).toHaveText('Thinking');
  const { visible, tabs } = await page.evaluate(() => window.chatTest.projectTabs());
  expect(visible).toBe('Visible.dsn');
  expect(tabs.find(({ name }) => name === 'Original.dsn').xml).toContain('VORIG1');
  expect(tabs.find(({ name }) => name === 'Existing.dsn').xml).toContain('IEXIST1');
  expect(tabs.find(({ name }) => name === 'New.dsn').xml).toContain('VNEW1');
  expect(tabs.find(({ name }) => name === 'Visible.dsn').xml).not.toContain('$$SPICE_CONTROL');
  await page.getByRole('button', { name: 'New chat', exact: true }).click();
  await page.getByRole('button', { name: 'Chat history', exact: true }).click();
  const history = page.getByRole('region', { name: 'Chat history' });
  await history.getByRole('button', { name: 'Add native sources to the original, existing and new designs.' }).click();
  await expect(history.getByText('Design edits completed.', { exact: true })).toBeVisible();
  await history.locator('.chat-reasoning summary').click();
  await expect(history.getByText('I can edit the original and then select the other targets.')).toBeVisible();
  await history.getByRole('button', { name: 'Continue chat', exact: true }).click();
  await expect(prompt).toBeFocused();
  await prompt.fill('Which sources did we place?');
  await prompt.press('Enter');
  await expect(page.getByText('Continued the project conversation.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'New chat', exact: true }).click();
  await page.getByRole('button', { name: 'Chat history', exact: true }).click();
  await expect(history.getByRole('listitem')).toHaveCount(1);
  await history.getByRole('button', { name: 'Add native sources to the original, existing and new designs.' }).click();
  await expect(history.getByText('Continued the project conversation.', { exact: true })).toBeVisible();
});

test('clipboard commands edit the chat prompt and selected drawing text', async ({
  page,
  context,
}) => {
  await page.route('https://api.openai.com/v1/models', (route) =>
    route.fulfill({ json: { data: [{ id: 'gpt-6.1-sol' }] } }),
  );
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await chooseProvider(page, 'openai');
  await page.getByLabel('API key', { exact: true }).fill('private-test-key');
  await connectApiKey(page);

  const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
  await prompt.fill('chat text');
  await prompt.press('ControlOrMeta+a');
  await prompt.press('ControlOrMeta+c');
  await expect.poll(clipboard).toBe('chat text');
  await prompt.press('ControlOrMeta+x');
  await expect(prompt).toHaveValue('');
  await prompt.press('ControlOrMeta+v');
  await expect(prompt).toHaveValue('chat text');

  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await page.evaluate(() => window.chatTest.load(`<TinyCADSheets><TinyCAD><NAME>Text test</NAME>
    <FONT id="0"><HEIGHT>-16</HEIGHT><FACENAME>Arial</FACENAME><WEIGHT>400</WEIGHT><ITALIC>0</ITALIC></FONT>
    <TEXT pos="120,80" direction="3" font="0">one two three</TEXT>
  </TinyCAD></TinyCADSheets>`));
  const note = page.locator('#svg-drawing').getByText('one two three', { exact: true });
  await expect(note).toBeInViewport();
  // TinyCAD's SVG handles pointer events on the drawing rather than the text node.
  await note.click({ force: true });
  await page.keyboard.press('End');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('ControlOrMeta+c');
  await expect.poll(clipboard).toBe('three');
  await page.keyboard.press('ControlOrMeta+x');
  await expect.poll(async () => (await snapshot(page)).xml).toContain('>one two </NOTE_TEXT>');
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(async () => (await snapshot(page)).xml).toContain('>one two three</NOTE_TEXT>');

  await page.keyboard.press('Home');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight');
  await page.evaluate(() => navigator.clipboard.write([new ClipboardItem({
    'text/plain': new Blob(['NEW'], { type: 'text/plain' }),
    'text/html': new Blob(['<strong>NEW</strong>'], { type: 'text/html' }),
  })]));
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(async () => (await snapshot(page)).xml).toContain('>NEW two three</NOTE_TEXT>');

  await page.keyboard.press('ControlOrMeta+a');
  // Use the current selection geometry so this also works if the note wraps.
  const textSelection = page.locator('#svg-drawing .text-selection').first();
  await textSelection.scrollIntoViewIfNeeded();
  const selection = await textSelection.boundingBox();
  const rightClickText = () =>
    page.mouse.click(selection.x + 2, selection.y + selection.height / 2, { button: 'right' });

  await rightClickText();
  await page.getByRole('menuitem', { name: 'Copy', exact: true }).click();
  await expect.poll(clipboard).toBe('NEW two three');
  await expect(page.locator('.circuit-drawing')).toBeFocused();

  await rightClickText();
  await page.getByRole('menuitem', { name: 'Cut', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).xml).not.toContain('NEW two three');

  await rightClickText();
  await page.getByRole('menuitem', { name: 'Paste', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).xml).toContain('>NEW two three</NOTE_TEXT>');
});

test('attachments show files immediately and invalid selections keep existing files', async ({
  page,
}) => {
  await page.route('https://api.openai.com/v1/models', (route) =>
    route.fulfill({ json: { data: [{ id: 'gpt-6.1-sol' }] } }),
  );
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  const upload = page.getByLabel('Attach PDF or image', { exact: true });
  await expect(upload).toBeDisabled();
  await chooseProvider(page, 'openai');
  await page.getByLabel('API key', { exact: true }).fill('private-test-key');
  await connectApiKey(page);
  await selectModel(page, 'GPT-6.1 Sol');
  await upload.setInputFiles({
    name: 'datasheet.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4'),
  });
  await expect(page.locator('.chat-attachment-status')).toBeEmpty();
  await expect(page.locator('.chat-attachment')).toContainText(
    'datasheet.pdf (1 KiB)',
  );
  await upload.setInputFiles({
    name: 'too-large.png',
    mimeType: 'image/png',
    buffer: Buffer.alloc(10 * 1024 * 1024 + 1),
  });
  await expect(page.locator('.chat-error')).toContainText(
    'Attach up to six files, totaling at most 10 MiB.',
  );
  await expect(page.locator('.chat-attachment')).toHaveCount(1);
  await upload.setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('unsupported'),
  });
  await expect(page.locator('.chat-error')).toContainText(
    'notes.txt: Supported imports: PDF, PNG, JPEG and WebP.',
  );
  await upload.setInputFiles({
    name: 'circuit.png',
    mimeType: 'image/png',
    buffer: Buffer.from('image'),
  });
  await expect(page.locator('.chat-error')).toHaveCount(0);
  await expect(page.locator('.chat-attachment')).toHaveCount(2);
  await expect(page.locator('.chat-attachment-status')).toBeEmpty();
  await page
    .getByRole('button', { name: 'Remove datasheet.pdf', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Remove circuit.png', exact: true })
    .click();
  await expect(page.locator('.chat-attachment-status')).toBeEmpty();
  await expect(
    page.getByRole('button', { name: 'Send', exact: true }),
  ).toBeDisabled();
});

test('Online library panel searches through the desktop bridge and displays a preview', async ({ page }) => {
  await page.route('https://www.tinycad.net/api/search/Search?*', route => {
    expect(new URL(route.request().url()).searchParams.get('key')).toBe('123');
    return route.fulfill({ json: {
      total: 1, pageSize: 25, symbols: [{ symbolID: 1951, nameID: 11150,
        name: 'SIEMENS', description: 'S7-1200 SM1231 Analog Inputs Module', labels: [] }],
    } });
  });
  await page.route('**/api/Search/Thumbnail?*', route => route.fulfill({
    contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7X8AAAAASUVORK5CYII=', 'base64'),
  }));
  await page.getByRole('tab', { name: 'Online', exact: true }).click();
  await page.getByPlaceholder(/Search TinyCAD.net/i).fill('123');
  await page.getByText('SIEMENS', { exact: true }).click();
  await expect(page.getByRole('button', { name: /^SIEMENS S7-1200/ }).locator('img')).toHaveCount(0);
  const preview = page.locator('img[src*="/api/Search/Thumbnail"]');
  await expect(preview).toBeVisible();
  await expect(preview).not.toHaveAttribute('crossorigin');
  await expect.poll(() => preview.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  await expect(page.getByText(/Problem talking to server/)).toHaveCount(0);
});

test('real worker reads unsaved native state, renders vision images, adds and edits with Undo/Redo', async ({
  page,
}) => {
  await page.evaluate((xml) => window.chatTest.load(xml), circuit);
  const before = await snapshot(page);
  const read = (await run(page, 'read_drawing', { format: 'xml' })).data;
  expect(read.metadata).toHaveLength(2);
  expect(read.definition).toContain('Preserve me');
  const added = await run(page, 'add_to_drawing', {
    baseRevision: read.revision,
    sheet: 1,
    fragment: '<WIRE a="30,10" b="50,10"/>',
  });
  expect(added.data.applied).toBe(true);
  expect((await snapshot(page)).xml).toContain('Preserve me');
  const after = await snapshot(page);
  expect(after.past).toBeGreaterThan(before.past);
  expect(before.file.name).toBe('Circuit.dsn');
  expect(after.file).toEqual(before.file);
  await page.evaluate(() => window.chatTest.undo());
  expect((await snapshot(page)).xml).toBe(before.xml);
  await page.evaluate(() => window.chatTest.redo());
  expect((await snapshot(page)).xml).toBe(after.xml);
  const stale = await run(page, 'read_drawing');
  await expect(
    run(page, 'edit_drawing', {
      baseRevision: read.revision,
      edits: [{ find: '<NAME>Main</NAME>', replace: '<NAME>Wrong</NAME>' }],
    }),
  ).rejects.toThrow(/drawing was edited/);
  const edited = await run(page, 'edit_drawing', {
    baseRevision: stale.data.revision,
    edits: [{ find: '<NAME>Main</NAME>', replace: '<NAME>Updated</NAME>' }],
  });
  expect(edited.data.applied).toBe(true);
  expect((await snapshot(page)).xml).toContain('Updated');
  const preview = await run(page, 'render_drawing', {
    format: 'both',
    pixels: 128,
  });
  expect(preview.data.svg).toContain('<svg');
  expect(preview.images[0].mime).toBe('image/png');
  expect(preview.images[0].data.length).toBeGreaterThan(100);
  expect((await run(page, 'read_netlist')).data.nets.length).toBeGreaterThan(0);
});

test('the chat UI runs a provider tool loop, applies edits, and keeps keys out of storage', async ({
  page,
}) => {
  let count = 0;
  await page.route(
    'https://api.openai.com/v1/chat/completions',
    async (route) => {
      const request = route.request().postDataJSON();
      if (request.messages.some((m) => m.role === 'tool')) {
        const last = request.messages.filter((m) => m.role === 'tool').at(-1);
        const data = JSON.parse(last.content);
        if (data.revision && !data.applied) {
          await route.fulfill({
            json: {
              choices: [
                {
                  finish_reason: 'tool_calls',
                  message: {
                    role: 'assistant',
                    content: '',
                    tool_calls: [
                      {
                        id: 'edit',
                        type: 'function',
                        function: {
                          name: 'add_to_drawing',
                          arguments: JSON.stringify({
                            baseRevision: data.revision,
                            sheet: 1,
                            fragment: '<WIRE a="10,10" b="20,10"/>',
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            },
          });
          return;
        }
        await route.fulfill({
          json: {
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  role: 'assistant',
                  content: 'Added an editable wire.',
                },
              },
            ],
          },
        });
        return;
      }
      count++;
      expect(
        request.tools.some((t) => t.function.name === 'read_netlist'),
      ).toBe(true);
      expect(request.messages[0].content).toContain(
        'Keep component symbols compact',
      );
      await route.fulfill({
        json: {
          choices: [
            {
              finish_reason: 'tool_calls',
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [
                  {
                    id: 'read',
                    type: 'function',
                    function: { name: 'read_drawing', arguments: '{}' },
                  },
                ],
              },
            },
          ],
        },
      });
    },
  );
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await page.route('https://api.openai.com/v1/models', (route) =>
    route.fulfill({ json: { data: [{ id: 'gpt-6.1-sol' }] } }),
  );
  await expect(page.getByLabel('API key', { exact: true })).toHaveCount(0);
  await chooseProvider(page, 'openai');
  await page.getByLabel('API key', { exact: true }).fill('private-test-key');
  await connectApiKey(page);
  await selectModel(page, 'GPT-6.1 Sol');
  await page.getByLabel('Message', { exact: true }).fill('Add a wire');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(
    page.getByText('Added an editable wire.', { exact: true }),
  ).toBeVisible();
  expect(count).toBe(1);
  expect((await snapshot(page)).xml).toContain('<WIRE');
  const storage = await page.evaluate(() =>
    JSON.stringify({ ...localStorage, ...sessionStorage }),
  );
  expect(storage).not.toContain('private-test-key');
  // The mock Electron bridge uses one session key to stand in for the SQLite history.
  const settings = await page.evaluate(() => {
    const session = { ...sessionStorage };
    delete session['test:electron:app-chat-history'];
    return JSON.stringify({ ...localStorage, ...session });
  });
  expect(settings).not.toContain('Add a wire');
  await page.screenshot({ path: test.info().outputPath('chat-ui.png') });
});

test('native component and SQLite library export create real usable download bytes', async ({
  page,
}) => {
  const created = await run(page, 'create_ic_symbol', {
    name: 'Chat IC',
    includeDefinition: true,
    pins: [
      { name: 'IN', number: '1', side: 'west', order: 1 },
      { name: 'OUT', number: '2', side: 'east', order: 1 },
    ],
    format: 'svg',
  });
  expect(created.data.definition).toContain('Chat IC');
  const exported = await run(page, 'export_file', {
    kind: 'library',
    filename: 'chat-part',
    definition: created.data.definition,
    name: 'Chat IC',
    reference: 'U?',
  });
  expect(exported.data.exported).toBe(true);
  const files = await page.evaluate(() => window.chatTest.downloads());
  expect(
    files.some((f) => f.name === 'chat-part.TCLib' && f.bytes > 1000),
  ).toBe(true);
});

test('PDF imports preserve native PDF for native providers and rasterize selected pages locally for compatible providers', async ({
  page,
}) => {
  const doc = new PDFDocument({ size: 'A5' });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) =>
    doc.on('end', () => resolve(Buffer.concat(chunks))),
  );
  doc.text('Circuit reference: R1 10k');
  doc.addPage().text('Page 2: U1 physical pins');
  doc.end();
  const bytes = Array.from(await done);
  const native = await page.evaluate(
    (bytes) => window.chatTest.importPdf(bytes, 'anthropic', ''),
    bytes,
  );
  expect(native).toHaveLength(1);
  expect(native[0].mime).toBe('application/pdf');
  const images = await page.evaluate(
    (bytes) => window.chatTest.importPdf(bytes, 'compatible', '2'),
    bytes,
  );
  expect(images).toHaveLength(1);
  expect(images[0].mime).toBe('image/png');
  expect(images[0].name).toContain('page 2');
  expect(images[0].data.length).toBeGreaterThan(1000);
});

test('a user edit during native validation wins over the pending AI write', async ({
  page,
}) => {
  await page.evaluate((xml) => window.chatTest.load(xml), circuit);
  const error = await page.evaluate(() => window.chatTest.raceEdit());
  expect(error).toContain('The drawing was edited while the tool was working.');
  expect((await snapshot(page)).xml).toContain('User edit');
  expect((await snapshot(page)).xml).not.toContain('AI edit');
  const before = await snapshot(page);
  const read = (await run(page, 'read_drawing')).data;
  const invalid = await run(page, 'set_drawing', {
    baseRevision: read.revision,
    definition: '<TinyCAD><IMAGE/></TinyCAD>',
  });
  expect(invalid.error).toBe(true);
  expect((await snapshot(page)).xml).toBe(before.xml);
});

test('public-library REST search pagination and fetched source artwork are used by direct tools', async ({
  page,
}) => {
  const rows = Array.from({ length: 35 }, (_, i) => ({
    symbolID: i + 1,
    nameID: i + 101,
    name: `Part ${i + 1}`,
    description: 'Public source',
    downloads: 100 - i,
  }));
  await page.route('**/api/search/search?*', async (route) => {
    const url = new URL(route.request().url());
    expect(url.origin).toBe('https://www.tinycad.net');
    const params = url.searchParams;
    expect(params.get('orderBy')).toBe('d');
    const index = Number(params.get('page')) - 1;
    await route.fulfill({
      json: {
        symbols: rows.slice(index * 25, index * 25 + 25),
        total: 35,
        pageSize: 25,
      },
    });
  });
  const artwork =
    '<RECTANGLE a="0,0" b="12,8" style="1" fill="0"/><PIN pos="-4,4" which="0" elec="4" direction="3" part="0" number="1" show="3" length="20" number_pos="0" centre_name="0">IN</PIN>';
  const clipboard = `<TinyCAD><NAME></NAME><STYLE id="1"><STYLE>0</STYLE><COLOR>000000</COLOR><THICKNESS>1</THICKNESS></STYLE><SYMBOLDEF id="1"><NAME type="0">Part 21</NAME><REF type="0">U?</REF><DESCRIPTION>Public source</DESCRIPTION><PPP>1</PPP><TinyCAD>${artwork}</TinyCAD></SYMBOLDEF><SYMBOL id="1" pos="0,0"><FIELD description="Package" value="Verified source"/></SYMBOL></TinyCAD>`;
  await page.route('**/api/search/copy?*', async (route) => {
    const url = new URL(route.request().url());
    expect(url.origin).toBe('https://www.tinycad.net');
    const params = url.searchParams;
    expect(params.get('id')).toBe('21');
    expect(params.get('name')).toBe('Part 21');
    await route.fulfill({ contentType: 'application/xml', body: clipboard });
  });
  const search = await run(page, 'search_symbols', {
    query: 'part',
    page: 3,
    pageSize: 10,
  });
  expect(search.data.symbols.map((s) => s.symbolId)).toEqual([
    21, 22, 23, 24, 25, 26, 27, 28, 29, 30,
  ]);
  expect(search.data.hasMore).toBe(true);
  const fetched = await run(page, 'get_symbol', {
    symbolId: 21,
    nameId: 121,
    includeDefinition: true,
    pixels: 128,
  });
  expect(fetched.data.definition).toContain('number="1"');
  expect(fetched.data.definition).toContain('a="0,0" b="12,8"');
  expect(fetched.data.validation.valid).toBe(true);
  expect(fetched.images[0].mime).toBe('image/png');
  const revision = (await run(page, 'read_metadata')).data.revision;
  const placed = await run(page, 'place_component', {
    componentId: search.data.symbols[0].componentId,
    baseRevision: revision,
  });
  expect(placed.data.applied).toBe(true);
  expect(placed.data.pins[0].number).toBe('1');
  expect((await snapshot(page)).xml).toContain('Verified source');
  expect(fetched.data.attributes).toContainEqual({
    name: 'Package',
    value: 'Verified source',
  });
});

test('chat renders Markdown safely and sends the selected model and thinking effort', async ({
  page,
}) => {
  await page.route('https://api.openai.com/v1/models', (route) =>
    route.fulfill({
      json: {
        data: [
          { id: 'gpt-6.1-sol' },
          { id: 'gpt-6-luna' },
          { id: 'gpt-6-astra' },
          { id: 'gpt-4o' },
          { id: 'gpt-6.1-terra' },
        ],
      },
    }),
  );
  await page.route(
    'https://api.openai.com/v1/chat/completions',
    async (route) => {
      const request = route.request().postDataJSON();
      expect(request.model).toBe('gpt-6.1-sol');
      expect(request.reasoning_effort).toBe('high');
      await route.fulfill({
        json: {
          choices: [
            {
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content:
                  '# Build result\n\n**Ready** and *editable*.\n\n- First item\n- Second item\n\n```xml\n<PIN number="1"/>\n```\n\n| Part | Value |\n| --- | --- |\n| R1 | 10k |\n\n[Datasheet](https://example.com/data) [unsafe](javascript:alert(1))\n\n<img src="https://example.com/tracker" onerror="window.markdownExecuted=true">\n\n![Reference](https://example.com/image.png)',
              },
            },
          ],
        },
      });
    },
  );
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await chooseProvider(page, 'openai');
  await page.getByLabel('API key', { exact: true }).fill('test-private-key');
  await connectApiKey(page);
  await selectModel(page, 'GPT-6.1 Sol', 'High');
  await expect(
    page.getByLabel('Maximum output tokens', { exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('.chat-connection')).toHaveCount(0);
  await page.getByLabel('Message', { exact: true }).fill('Explain the circuit');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const markdown = page.locator('.chat-markdown');
  await expect(
    markdown.getByRole('heading', { name: 'Build result' }),
  ).toBeVisible();
  await expect(markdown.locator('strong')).toHaveText('Ready');
  await expect(markdown.locator('li')).toHaveCount(2);
  await expect(markdown.locator('pre code')).toHaveText('<PIN number="1"/>');
  await expect(markdown.locator('table tbody td')).toHaveText(['R1', '10k']);
  await expect(
    markdown.getByRole('link', { name: 'Datasheet' }),
  ).toHaveAttribute('href', 'https://example.com/data');
  await expect(markdown.locator('a[href^="javascript:"]')).toHaveCount(0);
  await expect(markdown.locator('img,script')).toHaveCount(0);
  expect(await page.evaluate(() => window.markdownExecuted)).toBeUndefined();
  await page
    .locator('#tinycad-chat')
    .getByRole('button', { name: 'AI settings', exact: true })
    .click();
  await expect(
    page.getByRole('slider', { name: 'Thinking level', exact: true }),
  ).toHaveAttribute('aria-valuetext', 'High');
  await page
    .getByRole('button', { name: 'Close AI settings', exact: true })
    .click();
  await page
    .getByRole('button', {
      name: 'Select model and thinking level',
      exact: true,
    })
    .click();
  await expect(
    page.getByRole('slider', { name: 'Thinking level', exact: true }),
  ).toHaveAttribute('aria-valuetext', 'High');
  await expect(
    page.locator('.chat-connection select[aria-label="Model"]'),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
});

test('chat history survives reload and arrow keys recall editable prompts', async ({ page }) => {
  let requests = 0;
  await page.evaluate(async () => {
    const key = 'tinycad.chat.history.v1:';
    const local = {
      id: 'legacy-standalone', messages: [{ role: 'user', text: 'Imported desktop conversation' }],
    };
    localStorage.setItem(key, JSON.stringify([local]));
    const chat = {
      ...local, messages: [{ ...local.messages[0],
        attachments: [{ name: 'old.png', mime: 'image/png', data: 'aGVsbG8=' }] }],
    };
    await new Promise((resolve, reject) => {
      const open = indexedDB.open('tinycad.chat.history', 1);
      open.onerror = () => reject(open.error);
      open.onupgradeneeded = () => {
        open.result.createObjectStore('chats');
        open.result.createObjectStore('overview');
      };
      open.onsuccess = () => {
        const transaction = open.result.transaction(['chats', 'overview'], 'readwrite');
        transaction.onabort = () => reject(transaction.error);
        transaction.oncomplete = () => { open.result.close(); resolve(); };
        transaction.objectStore('chats').put(chat, [key, local.id]);
        transaction.objectStore('overview').put({ ...local, overview: true }, [key, local.id]);
      };
    });
  });
  await page.route('https://api.openai.com/v1/models', (route) =>
    route.fulfill({ json: { data: [{ id: 'gpt-6.1-sol' }] } }),
  );
  await page.route('https://api.openai.com/v1/chat/completions', (route) => {
    const request = route.request().postDataJSON();
    const content = request.messages.filter(({ role }) => role === 'user').at(-1).content;
    const prompt = (typeof content === 'string' ? content : content[0].text).split('\n')[0];
    if (prompt === 'Continue with R2') {
      const earlier = request.messages.find(({ role, content }) =>
        role === 'user' && content[0].text.split('\n')[0] === 'Explain R1');
      expect(earlier.content[0].text).toContain('TinyCAD active editor reference');
      expect(request.messages.some(({ role, content }) => role === 'assistant' && content === 'Reply to Explain R1')).toBe(true);
    }
    requests++;
    return route.fulfill({
      json: { choices: [{ finish_reason: 'stop', message: {
        role: 'assistant', content: `Reply to ${prompt}`,
      } }] },
    });
  });
  const openChat = page.getByRole('button', { name: 'Chat', exact: true });
  await openChat.click();
  await chooseProvider(page, 'openai');
  await page.getByLabel('API key', { exact: true }).fill('history-test-key');
  await connectApiKey(page);
  await selectModel(page, 'GPT-6.1 Sol');

  const message = page.getByRole('textbox', { name: 'Message', exact: true });
  for (const prompt of ['Explain R1', 'Explain C1']) {
    await message.fill(prompt);
    await message.press('Enter');
    await expect(page.getByText(`Reply to ${prompt}`, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'New chat', exact: true }).click();
  }
  await page.reload();
  await openChat.click();
  const history = page.getByRole('button', { name: 'Chat history', exact: true });
  await history.click();
  await expect(page.getByRole('region', { name: 'Chat history' }).getByRole('button')).toHaveText([
    'Explain C1', 'Explain R1', 'Imported desktop conversation',
  ]);
  expect(await page.evaluate(() => localStorage.getItem('tinycad.chat.history.v1:'))).toBeNull();
  const imported = await page.evaluate(() => window.electronAPI.projectFiles({
    operation: 'app-chat-transcript', chatId: 'legacy-standalone',
  }));
  expect(imported.messages[0].attachments[0].data).toBe('aGVsbG8=');
  await page.getByRole('button', { name: 'Explain R1', exact: true }).click();
  await expect(page.getByText('Reply to Explain R1', { exact: true })).toBeVisible();
  await history.click();
  await chooseProvider(page, 'openai');
  await page.getByLabel('API key', { exact: true }).fill('history-test-key');
  await connectApiKey(page);
  await selectModel(page, 'GPT-6.1 Sol');

  const requestsBeforeRecall = requests;
  await message.fill('Draft\nSecond line');
  await message.press('ArrowUp');
  await expect(message).toHaveValue('Draft\nSecond line');
  await message.press('ArrowUp');
  await expect(message).toHaveValue('Explain C1');
  await message.press('ArrowUp');
  await expect(message).toHaveValue('Explain R1');
  await message.press('ArrowDown');
  await expect(message).toHaveValue('Explain C1');
  await message.press('ArrowDown');
  await expect(message).toHaveValue('Draft\nSecond line');
  expect(requests).toBe(requestsBeforeRecall);

  const wrapped = 'wrapped prompt '.repeat(80);
  await message.fill(wrapped);
  await message.press('ArrowUp');
  await expect(message).toHaveValue(wrapped);
  expect(await message.evaluate((input) => input.selectionStart)).toBeLessThan(wrapped.length);
  await message.press('Control+Home');
  await message.press('ArrowUp');
  await message.press('End');
  await message.press('!');
  await message.press('Enter');
  await expect(page.getByText('Reply to Explain C1!', { exact: true })).toBeVisible();

  await message.fill('First line\nSecond line');
  await message.press('Enter');
  await expect(page.getByText(/Reply to First line/)).toBeVisible();
  await message.press('ArrowUp');
  await expect(message).toHaveValue('First line\nSecond line');
  await message.press('ArrowDown');
  await expect(message).toHaveValue('First line\nSecond line');
  await message.press('ArrowDown');
  await expect(message).toHaveValue('');

  await history.click();
  await page.getByRole('button', { name: 'Explain R1', exact: true }).click();
  await page.getByRole('button', { name: 'Continue chat', exact: true }).click();
  await expect(message).toBeFocused();
  await message.fill('Continue with R2');
  await message.press('Enter');
  await expect(page.getByText('Reply to Continue with R2', { exact: true })).toBeVisible();
  await expect(page.getByText('Reply to Explain R1', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(async () => {
    const saved = await window.electronAPI.projectFiles({ operation: 'app-chat-history' });
    const threads = saved.filter(({ messages }) => messages[0].text === 'Explain R1');
    return Promise.all(threads.map(async ({ id }) => {
      const chat = await window.electronAPI.projectFiles({ operation: 'app-chat-transcript', chatId: id });
      return chat.messages.at(-1).text;
    }));
  })).toEqual(['Reply to Continue with R2']);
});

test('create then insert a symbol preserves the current circuit and supports wiring, editing and Undo', async ({
  page,
}) => {
  await page.evaluate((xml) => window.chatTest.load(xml), circuit);
  const before = await snapshot(page);
  const read = (await run(page, 'read_drawing')).data;
  const created = await run(page, 'create_ic_symbol', {
    name: 'Custom amplifier',
    pins: [
      { name: 'IN', number: '1', side: 'west', order: 1 },
      { name: 'OUT', number: '2', side: 'east', order: 1 },
    ],
    format: 'svg',
  });
  expect(created.data.definition).toBeUndefined();
  const inserted = await run(page, 'place_component', {
    baseRevision: read.revision,
    sheet: 1,
    componentId: created.data.componentId,
    name: 'Custom amplifier',
    reference: 'U1',
    x: 50,
    y: 40,
  });
  expect(inserted.data.applied).toBe(true);
  expect(inserted.data.pins.map((p) => p.number).sort()).toEqual(['1', '2']);
  const placed = await snapshot(page);
  expect(placed.xml).toContain('value="U1"');
  expect(placed.xml).toContain('Preserve me');
  expect(placed.xml).toContain('a="10,10" b="30,10"');
  expect(placed.file).toEqual(before.file);
  await page.evaluate(() => window.chatTest.undo());
  expect((await snapshot(page)).xml).toBe(before.xml);
  await page.evaluate(() => window.chatTest.redo());
  expect((await snapshot(page)).xml).toBe(placed.xml);
  const after = (await run(page, 'read_drawing')).data;
  const pin = inserted.data.pins.find((p) => p.number === '1');
  const wired = await run(page, 'add_to_drawing', {
    baseRevision: after.revision,
    sheet: 1,
    fragment: `<WIRE a="${pin.x - 10},${pin.y}" b="${pin.x},${pin.y}"/>`,
  });
  expect(wired.data.applied).toBe(true);
  const edited = await run(page, 'edit_drawing', {
    baseRevision: wired.data.revision,
    edits: [
      { find: '<NAME>Main</NAME>', replace: '<NAME>Updated circuit</NAME>' },
    ],
  });
  expect(edited.data.applied).toBe(true);
  const netlist = await run(page, 'read_netlist');
  expect(
    netlist.data.nets.some((net) =>
      net.nodes.some((node) => node.reference === 'U1' && node.pin === '1'),
    ),
  ).toBe(true);
  const validation = await run(page, 'validate_drawing');
  expect(validation.data.structurallyValid).toBe(true);
  expect((await snapshot(page)).xml).toContain('Preserve me');
});

test('reasoning and tool activity use separate collapsed disclosures', async ({
  page,
}) => {
  await page.route('https://api.openai.com/v1/models', (route) =>
    route.fulfill({ json: { data: [{ id: 'gpt-6.1-sol' }] } }),
  );
  let requests = 0,
    viewedImage;
  let finishLast;
  const finish = new Promise((resolve) => {
    finishLast = resolve;
  });
  await page.route(
    'https://api.openai.com/v1/chat/completions',
    async (route) => {
      requests++;
      const body = route.request().postDataJSON();
      if (requests === 1) {
        await route.fulfill({
          json: {
            choices: [
              {
                finish_reason: 'tool_calls',
                message: {
                  role: 'assistant',
                  reasoning_content: 'Checking circuitry supplied by the user.',
                  content: 'I will inspect the document and its image.',
                  tool_calls: [
                    {
                      id: 'read-activity',
                      type: 'function',
                      function: { name: 'read_drawing', arguments: '{}' },
                    },
                    {
                      id: 'render-activity',
                      type: 'function',
                      function: {
                        name: 'render_drawing',
                        arguments: '{"format":"both","pixels":128}',
                      },
                    },
                  ],
                },
              },
            ],
          },
        });
        return;
      }
      if (requests === 2) {
        viewedImage = body.messages
          .flatMap((message) =>
            Array.isArray(message.content) ? message.content : [],
          )
          .find((part) => part.type === 'image_url')?.image_url.url;
        expect(viewedImage).toMatch(/^data:image\/png;base64,/);
        const render = body.messages.find(
          (message) =>
            message.role === 'tool' &&
            message.tool_call_id === 'render-activity',
        );
        expect(JSON.parse(render.content).svg).toBeUndefined();
        await route.fulfill({
          json: {
            choices: [
              {
                finish_reason: 'tool_calls',
                message: {
                  role: 'assistant',
                  reasoning_content:
                    'The preview is available; checking the metadata.',
                  tool_calls: [
                    {
                      id: 'metadata-activity',
                      type: 'function',
                      function: { name: 'read_metadata', arguments: '{}' },
                    },
                  ],
                },
              },
            ],
          },
        });
        return;
      }
      await finish;
      await route.fulfill({
        json: {
          choices: [
            {
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content: 'I reviewed your circuit.',
              },
            },
          ],
        },
      });
    },
  );
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await chooseProvider(page, 'openai');
  await page.getByLabel('API key', { exact: true }).fill('private-key');
  await connectApiKey(page);
  await selectModel(page, 'GPT-6.1 Sol');
  await page.getByLabel('Message', { exact: true }).fill('Inspect my circuit');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => requests).toBe(3);
  const activity = page.locator('.chat-activity');
  await expect(activity).toHaveCount(1);
  await expect(activity).not.toHaveAttribute('open');
  await expect(activity.locator(':scope > summary')).toContainText(
    '3 tool calls',
  );
  await expect(activity.locator(':scope > summary')).toContainText(
    'Model viewed an image',
  );
  await expect(page.locator('.chat-transcript img')).toHaveCount(0);
  await expect(page.locator('.chat-tool pre')).toHaveCount(0);
  await expect(
    page.getByText('I will inspect the document and its image.', {
      exact: true,
    }),
  ).toHaveCount(0);
  await activity.locator(':scope > summary').click();
  await expect(activity.locator('.chat-tool')).toHaveCount(3);
  await expect(activity.locator('.chat-tool pre')).toHaveCount(0);
  const thinking = page.locator('.chat-reasoning').first();
  await expect(thinking).not.toHaveAttribute('open');
  await thinking.locator('summary').click();
  await expect(thinking).toContainText(
    'Checking circuitry supplied by the user.',
  );
  const tool = activity.locator('.chat-tool').first();
  await tool.locator('summary').click();
  await expect(tool.locator('pre')).toHaveCount(2);
  const viewer = activity.locator('.chat-viewed-image');
  await expect(viewer).toHaveCount(1);
  await expect(viewer.locator('img')).toHaveCount(0);
  await viewer.locator('summary').click();
  await expect(viewer.locator('img')).toBeVisible();
  await expect(viewer.locator('img')).toHaveAttribute('src', viewedImage);
  await viewer.locator('summary').click();
  await expect(viewer.locator('img')).toHaveCount(0);
  finishLast();
  await expect(
    page.getByText('I reviewed your circuit.', { exact: true }),
  ).toBeVisible();
  await expect(activity).toHaveCount(1);
  await expect(activity).toHaveAttribute('open', '');
  await activity.locator(':scope > summary').click();
  await expect(page.locator('.chat-transcript img')).toHaveCount(0);
  await expect(page.locator('.chat-tool')).toHaveCount(0);
  await expect(page.locator('.chat-files')).toHaveCount(0);
  await expect(page.locator('.chat-message')).toHaveCount(2);
  await page.screenshot({
    path: test.info().outputPath('compact-activity.png'),
  });
});

test('simple requests start with the full model allowance without a retry', async ({
  page,
}) => {
  await page.route('https://api.openai.com/v1/models', (route) =>
    route.fulfill({ json: { data: [{ id: 'gpt-6.1-sol' }] } }),
  );
  const budgets = [];
  await page.route(
    'https://api.openai.com/v1/chat/completions',
    async (route) => {
      budgets.push(route.request().postDataJSON().max_completion_tokens);
      await route.fulfill({
        json: {
          choices: [
            {
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content: 'Recovered without changing your drawing.',
              },
            },
          ],
        },
      });
    },
  );
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await chooseProvider(page, 'openai');
  await page.getByLabel('API key', { exact: true }).fill('private-key');
  await connectApiKey(page);
  await selectModel(page, 'GPT-6.1 Sol');
  const before = await snapshot(page);
  await page.getByLabel('Message', { exact: true }).fill('Review');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(
    page.getByText('Recovered without changing your drawing.', { exact: true }),
  ).toBeVisible();
  expect(budgets).toEqual([128000]);
  expect((await snapshot(page)).xml).toBe(before.xml);
  await expect(page.locator('.chat-error')).toHaveCount(0);
  const activity = page.locator('.chat-activity');
  await expect(activity).toHaveCount(1);
  await expect(activity).not.toHaveAttribute('open');
  await activity.locator(':scope > summary').click();
  await expect(activity.locator('.chat-progress')).toHaveCount(0);
  await expect(activity.locator('.chat-tool')).toHaveCount(0);
});

test('model popup groups latest versions, remembers older selections and combines thinking', async ({
  page,
}) => {
  await page.route('https://api.openai.com/v1/models', (route) =>
    route.fulfill({
      json: {
        data: [
          'gpt-6-sol',
          'gpt-6.1-sol',
          'gpt-6.1-astra',
          'gpt-6.1-luna',
          'gpt-4o',
        ].map((id) => ({ id })),
      },
    }),
  );
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await chooseProvider(page, 'openai');
  await page.getByLabel('API key', { exact: true }).fill('private-key');
  await connectApiKey(page);
  const trigger = page.getByRole('button', {
    name: 'Select model and thinking level',
    exact: true,
  });
  await trigger.click();
  await expect(
    page.getByRole('radio', { name: 'GPT-6.1 Sol', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('radio', { name: 'GPT-6.1 Astra', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('radio', { name: 'GPT-6.1 Luna', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('radio', { name: 'GPT-6 Sol', exact: true }),
  ).toBeHidden();
  await expect(
    page.getByRole('radio', { name: 'gpt-4o', exact: true }),
  ).toHaveCount(0);
  await page.locator('.chat-more-models > summary').click();
  await page.getByRole('radio', { name: 'GPT-6 Sol', exact: true }).check();
  await setThinking(page, 'High');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await trigger.click();
  const recent = page.getByRole('group', {
    name: 'Recently selected',
    exact: true,
  });
  await expect(
    recent.getByRole('radio', { name: 'GPT-6 Sol', exact: true }),
  ).toBeChecked();
  await expect(
    page.getByRole('slider', { name: 'Thinking level', exact: true }),
  ).toHaveAttribute('aria-valuetext', 'High');
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('dialog', { name: 'Model and thinking', exact: true }),
  ).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('live thinking appears in the reasoning disclosure before the model finishes and stops pulsing when done', async ({
  page,
}) => {
  let finish;
  const gate = new Promise((resolve) => {
    finish = resolve;
  });
  const server = createServer(async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader(
      'Access-Control-Allow-Headers',
      'authorization,content-type',
    );
    if (request.method === 'OPTIONS') {
      response.end();
      return;
    }
    if (request.url === '/models') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ data: [{ id: 'live-6.1' }] }));
      return;
    }
    response.setHeader('Content-Type', 'text/event-stream');
    response.write(
      `data: ${JSON.stringify({
        choices: [
          {
            delta: {
              reasoning_content:
                'Inspecting the current circuit and checking resistor values.',
            },
          },
        ],
      })}\n\n`,
    );
    await gate;
    response.end(
      `data: ${JSON.stringify({
        choices: [
          { delta: { content: 'Checked the circuit.' }, finish_reason: 'stop' },
        ],
      })}\n\ndata: [DONE]\n\n`,
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await page.getByRole('button', { name: 'Chat', exact: true }).click();
    await chooseProvider(page, 'compatible');
    await page.getByLabel('API key', { exact: true }).fill('private-key');
    await page
      .getByLabel('API base URL', { exact: true })
      .fill(`http://127.0.0.1:${server.address().port}`);
    await connectApiKey(page);
    await selectModel(page, 'live-6.1');
    await page
      .getByLabel('Message', { exact: true })
      .fill('Check the resistors');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const activity = page.locator('.chat-activity');
    await expect(activity.locator(':scope > summary')).toContainText(
      'Inspecting the current circuit',
    );
    await expect(page.locator('.chat-activity-working')).toHaveCSS(
      'animation-name',
      'chat-working-ripple',
    );
    await activity.locator(':scope > summary').click();
    const thinking = page.locator('.chat-reasoning').first();
    await thinking.locator('summary').click();
    await expect(thinking).toContainText(
      'checking resistor values',
    );
    await expect(page.locator('.chat-activity-log')).toContainText(
      'is responding',
    );
    await expect(
      page.getByText('Waiting for the model or its current tool…', {
        exact: true,
      }),
    ).toHaveCount(0);
    finish();
    await expect(
      page.getByText('Checked the circuit.', { exact: true }),
    ).toBeVisible();
    await expect(page.locator('.chat-activity-working')).toHaveCount(0);
  } finally {
    finish();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

async function mockChatGPTSignIn(
  page,
  { sharing = true, chooseModel = true } = {},
) {
  let signedIn = false;
  let logoutCount = 0;
  const state = () => ({
    available: true,
    connected: signedIn,
    sharing: signedIn && sharing,
    pending: false,
    csrf: 'test-csrf',
    profileId: signedIn ? 'test-profile' : undefined,
    identity: signedIn ? { email: 'subscriber@example.test' } : undefined,
    profiles: signedIn
      ? [
          {
            id: 'test-profile',
            label: 'subscriber@example.test',
            connected: true,
          },
        ]
      : [],
  });
  await page.context().route('https://auth.openai.com/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<p>Signed in. Return to TinyCAD.</p>',
    }),
  );
  await page.route('**/api/chat/chatgpt/account', (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: { result: state() } });
    expect(route.request().headers()['x-tinycad-chatgpt']).toBe('test-csrf');
    const request = route.request().postDataJSON();
    if (request.operation === 'start') {
      signedIn = true;
      return route.fulfill({
        json: {
          result: {
            loginId: 'login-test',
            authUrl: 'https://auth.openai.com/api/accounts/authorize?test=1',
          },
        },
      });
    }
    if (request.operation === 'models')
      return route.fulfill({
        json: { result: ['gpt-6.1-sol', 'gpt-6.1-luna', 'gpt-6-sol'] },
      });
    if (request.operation === 'logout') {
      signedIn = false;
      logoutCount++;
    }
    return route.fulfill({ json: { result: state() } });
  });
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await chooseProvider(page, 'openai', { account: true });
  await page
    .getByRole('button', { name: 'Sign in with ChatGPT', exact: true })
    .click();
  if (sharing) {
    await page
      .getByRole('dialog', { name: 'AI settings', exact: true })
      .getByRole('button', { name: 'Finish', exact: true })
      .click();
    await expect(
      page.getByRole('dialog', {
        name: 'Using your ChatGPT plan',
        exact: true,
      }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Got it', exact: true }).click();
    await expect(page.locator('.chat-plan-indicator')).toContainText(
      'Using ChatGPT',
    );
    await expect(page.locator('.chat-plan-indicator')).not.toContainText(
      'subscriber@example.test',
    );
    if (chooseModel) await selectModel(page, 'GPT-6.1 Sol', 'High');
    if (chooseModel)
      await expect(page.locator('.chat-plan-indicator > span')).toHaveText(
        'Using ChatGPT Sol 6.1',
      );
  }
  return { logouts: () => logoutCount };
}

const responseSSE = (output) =>
  `data: ${JSON.stringify({
    type: 'response.completed',
    response: { id: 'response-test', status: 'completed', output },
  })}\n\n`;
test('ChatGPT account sign-in reads and edits the current circuit through Responses tools without an API key', async ({
  page,
}) => {
  // Electron's invoke reply can arrive before the separate stream-end event.
  await page.evaluate(() => {
    const subscribe = window.electronAPI.onChatGPTStream;
    window.electronAPI.onChatGPTStream = (callback) => subscribe((event) => {
      if (event.type === 'end') setTimeout(() => callback(event), 50);
      else callback(event);
    });
  });
  await page.evaluate((xml) => window.chatTest.load(xml), circuit);
  let count = 0;
  await page.route('https://api.openai.com/**', () => {
    throw new Error(
      'Account mode must use the protected local runtime, not browser API credentials.',
    );
  });
  await page.route('**/api/chat/chatgpt/responses', async (route) => {
    count++;
    const body = route.request().postDataJSON();
    expect(body._profileId).toBe('test-profile');
    expect(body.store).toBe(false);
    expect(body.stream).toBe(true);
    expect(body.reasoning.effort).toBe('high');
    expect(body.max_output_tokens).toBeUndefined();
    expect(body.previous_response_id).toBeUndefined();
    expect(body.tools[0].type).toBe('namespace');
    expect(body.tools[0].name).toBe('tinycad');
    expect(body.tools[0].tools.map((tool) => tool.name)).toContain(
      'insert_symbol',
    );
    expect(route.request().headers()['authorization']).toBeUndefined();
    let output;
    if (count === 1)
      output = [
        {
          type: 'reasoning',
          id: 'rs-test',
          encrypted_content: 'opaque-reasoning',
          summary: [
            { type: 'summary_text', text: 'Read the current drawing first.' },
          ],
        },
        {
          type: 'function_call',
          namespace: 'tinycad',
          name: 'read_drawing',
          call_id: 'call-read',
          arguments: '{}',
        },
      ];
    else if (count === 2) {
      expect(
        body.input.some(
          (item) => item.encrypted_content === 'opaque-reasoning',
        ),
      ).toBe(true);
      const result = body.input.find(
        (item) =>
          item.type === 'function_call_output' && item.call_id === 'call-read',
      );
      const drawing = JSON.parse(result.output[0].text);
      expect(drawing.definition).toBeUndefined();
      expect(drawing.sheets.map(({ name }) => name)).toContain('Preserve me');
      output = [
        {
          type: 'function_call',
          namespace: 'tinycad',
          name: 'add_to_drawing',
          call_id: 'call-add',
          arguments: JSON.stringify({
            baseRevision: drawing.revision,
            sheet: 1,
            fragment: '<WIRE a="30,10" b="50,10"/>',
          }),
        },
      ];
    } else
      output = [
        {
          type: 'message',
          role: 'assistant',
          content: [
            {
              type: 'output_text',
              text: 'Added the wire using your ChatGPT account.',
            },
          ],
        },
      ];
    await route.fulfill({
      contentType: 'text/event-stream',
      body:
        output
          .map((item, output_index) =>
            [
              `data: ${JSON.stringify({
                type: 'response.output_item.added',
                output_index,
                item: {
                  ...item,
                  ...(item.type === 'function_call'
                    ? { arguments: '', status: 'in_progress' }
                    : {}),
                },
              })}\n\n`,
              ...(item.type === 'function_call'
                ? [
                    `data: ${JSON.stringify({
                      type: 'response.function_call_arguments.delta',
                      output_index,
                      item_id: item.id,
                      delta: item.arguments,
                    })}\n\n`,
                    `data: ${JSON.stringify({
                      type: 'response.function_call_arguments.done',
                      output_index,
                      item_id: item.id,
                      arguments: item.arguments,
                    })}\n\n`,
                  ]
                : []),
              `data: ${JSON.stringify({
                type: 'response.output_item.done',
                output_index,
                item,
              })}\n\n`,
            ].join(''),
          )
          .join('') + responseSSE([]),
    });
  });
  await mockChatGPTSignIn(page);
  await page.getByLabel('Message', { exact: true }).fill('Extend the wire');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(
    page.getByText('Added the wire using your ChatGPT account.', {
      exact: true,
    }),
  ).toBeVisible();
  expect(count).toBe(3);
  const after = await snapshot(page);
  expect(after.xml).toContain('Preserve me');
  expect(after.xml).toContain('50,10');
  await expect(
    page
      .locator('.chat-plan-indicator')
      .getByRole('button', { name: 'Manage usage', exact: true }),
  ).toBeVisible();
  const storage = await page.evaluate(() =>
    JSON.stringify({ ...localStorage }),
  );
  expect(storage).not.toMatch(/access_token|refresh_token|opaque-reasoning/);
  await page.screenshot({
    path: test.info().outputPath('chatgpt-connected.png'),
  });
  await page
    .locator('#tinycad-chat')
    .getByRole('button', { name: 'AI settings', exact: true })
    .click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByLabel('Message', { exact: true })).toBeDisabled();
});
test('ChatGPT identity without plan permission cannot send and retains API-key setup', async ({
  page,
}) => {
  await mockChatGPTSignIn(page, { sharing: false });
  await expect(
    page
      .getByText('ChatGPT plan usage is not enabled', { exact: false })
      .first(),
  ).toBeVisible();
  await expect(page.getByLabel('Message', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('API key', { exact: true })).toHaveCount(0);
  await page.getByRole('radio', { name: 'Use API Key', exact: true }).check();
  await expect(page.getByLabel('API key', { exact: true })).toBeVisible();
  await expect(page.locator('.chat-plan-indicator')).toHaveCount(0);
});
test('a ChatGPT usage error preserves the drawing and offers Manage usage without API-key fallback', async ({
  page,
}) => {
  const before = await snapshot(page);
  await page.route('https://api.openai.com/**', () => {
    throw new Error('Must not fall back to API billing.');
  });
  await page.route('**/api/chat/chatgpt/responses', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({
        type: 'response.output_item.added',
        item: {
          type: 'function_call',
          name: 'set_drawing',
          call_id: 'never-execute',
          arguments: '{}',
        },
      })}\n\ndata: ${JSON.stringify({
        type: 'response.failed',
        response: {
          error: { code: 'subscription_sharing_usage_limit_exceeded' },
        },
      })}\n\n`,
    }),
  );
  await mockChatGPTSignIn(page);
  await page.getByLabel('Message', { exact: true }).fill('Edit');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.chat-error')).toContainText('Manage usage');
  await expect(
    page
      .locator('.chat-plan-indicator')
      .getByRole('button', { name: 'Manage usage', exact: true }),
  ).toBeVisible();
  expect((await snapshot(page)).xml).toBe(before.xml);
});

test('Gemini uses an API key to read and edit the circuit without Google sign-in', async ({
  page,
}) => {
  await page.evaluate((xml) => window.chatTest.load(xml), circuit);
  await page.route(
    'https://generativelanguage.googleapis.com/v1beta/models',
    (route) => {
      expect(route.request().headers()['x-goog-api-key']).toBe(
        'gemini-private-key',
      );
      expect(route.request().headers()['authorization']).toBeUndefined();
      expect(route.request().headers()['x-goog-user-project']).toBeUndefined();
      return route.fulfill({
        json: {
          models: [
            {
              name: 'models/gemini-4-argon',
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/gemini-3.1-pro',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        },
      });
    },
  );
  let calls = 0;
  await page.route(
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-argon:streamGenerateContent?alt=sse',
    async (route) => {
      calls++;
      expect(route.request().headers()['x-goog-api-key']).toBe(
        'gemini-private-key',
      );
      expect(route.request().headers()['authorization']).toBeUndefined();
      expect(route.request().headers()['x-goog-user-project']).toBeUndefined();
      const body = route.request().postDataJSON();
      expect(body.generationConfig.thinkingConfig.thinkingLevel).toBe('high');
      expect(
        body.tools[0].functionDeclarations.map((tool) => tool.name),
      ).toContain('insert_symbol');
      let parts;
      if (calls === 1)
        parts = [
          {
            functionCall: { id: 'google-read', name: 'read_drawing', args: {} },
            thoughtSignature: 'signed-google-call',
          },
        ];
      else if (calls === 2) {
        const response = body.contents
          .flatMap((content) => content.parts)
          .find((part) => part.functionResponse?.name === 'read_drawing');
        expect(
          body.contents.some((content) =>
            content.parts.some(
              (part) => part.thoughtSignature === 'signed-google-call',
            ),
          ),
        ).toBe(true);
        expect(response.functionResponse.response.result.definition).toBeUndefined();
        expect(response.functionResponse.response.result.sheets.map(({ name }) => name)).toContain('Preserve me');
        parts = [
          {
            functionCall: {
              id: 'google-add',
              name: 'add_to_drawing',
              args: {
                baseRevision:
                  response.functionResponse.response.result.revision,
                sheet: 1,
                fragment: '<WIRE a="30,10" b="50,10"/>',
              },
            },
          },
        ];
      } else parts = [{ text: 'Added the wire using Gemini OAuth.' }];
      await route.fulfill({
        contentType: 'text/event-stream',
        body: `data: ${JSON.stringify({
          candidates: [{ content: { parts }, finishReason: 'STOP' }],
        })}\n\n`,
      });
    },
  );
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await chooseProvider(page, 'gemini');
  await expect(
    page.getByRole('radio', { name: 'Sign in with Google', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', {
      name: 'Use Google account for Gemini',
      exact: true,
    }),
  ).toHaveCount(0);
  await page.getByLabel('API key', { exact: true }).fill('gemini-private-key');
  await connectApiKey(page);
  await selectModel(page, 'gemini-4-argon', 'High');
  await expect(page.locator('.chat-plan-indicator')).toHaveCount(0);
  await page.getByLabel('Message', { exact: true }).fill('Extend the wire');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(
    page.getByText('Added the wire using Gemini OAuth.', { exact: true }),
  ).toBeVisible();
  expect(calls).toBe(3);
  const after = await snapshot(page);
  expect(after.xml).toContain('Preserve me');
  expect(after.xml).toContain('50,10');
  await page
    .locator('#tinycad-chat')
    .getByRole('button', { name: 'AI settings', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Clear API key', exact: true })
    .click();
  await expect(page.getByLabel('Message', { exact: true })).toBeDisabled();
});
test('ChatGPT sign-in immediately enables typing and sending without manually selecting a model', async ({
  page,
}) => {
  let requests = 0;
  await page.route('**/api/chat/chatgpt/responses', (route) => {
    requests++;
    expect(route.request().postDataJSON().model).toBe('gpt-6.1-sol');
    return route.fulfill({
      contentType: 'text/event-stream',
      body: responseSSE([
        {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'Ready to help.' }],
        },
      ]),
    });
  });
  await mockChatGPTSignIn(page, { chooseModel: false });
  const message = page.getByLabel('Message', { exact: true });
  await expect(message).toBeEnabled();
  await message.click();
  await expect(message).toBeFocused();
  await message.pressSequentially('Hello');
  await expect(message).toHaveValue('Hello');
  await expect(
    page.getByRole('button', {
      name: 'Select model and thinking level',
      exact: true,
    }),
  ).toHaveAttribute('title', /GPT-6.1 Sol/);
  await expect(
    page.getByRole('button', { name: 'Send', exact: true }),
  ).toBeEnabled();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Ready to help.', { exact: true })).toBeVisible();
  expect(requests).toBe(1);
});

test('custom endpoints require a selected model and a successful test before finishing setup', async ({
  page,
}) => {
  await page.route('http://localhost:11434/v1/models', (route) =>
    route.fulfill({ status: 404 }),
  );
  let tested = 0;
  await page.route('http://localhost:11434/v1/chat/completions', (route) => {
    tested++;
    expect(route.request().postDataJSON().model).toBe('local-model');
    return route.fulfill({
      json: {
        choices: [
          {
            finish_reason: 'stop',
            message: { role: 'assistant', content: 'OK' },
          },
        ],
      },
    });
  });
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await chooseProvider(page, 'compatible');
  await page.getByLabel('API key', { exact: true }).fill('local-key');
  const dialog = page.getByRole('dialog', { name: 'AI settings', exact: true });
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();

  await expect(dialog.getByRole('alert')).toContainText('does not list models');
  await expect(
    dialog.locator('.chat-wizard-steps [aria-current="step"]'),
  ).toContainText('Account or API key');
  await dialog.getByLabel('Model ID', { exact: true }).fill('local-model');
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();

  await dialog.getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(page.getByLabel('Message', { exact: true })).toBeEnabled();
  expect(tested).toBe(1);
});

test('a ChatGPT relay failure shows the failure in activity without claiming the model is responding', async ({
  page,
}) => {
  await page.route('**/api/chat/chatgpt/responses', (route) =>
    route.fulfill({
      status: 502,
      json: {
        error: {
          code: 'invalid_stream',
          message:
            'ChatGPT returned no recognizable response stream. Upstream HTTP 200; content type: text/html.',
        },
      },
    }),
  );
  await mockChatGPTSignIn(page);
  await page.getByLabel('Message', { exact: true }).fill('Build an amplifier');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.chat-error')).toContainText('Upstream HTTP 200');
  const summary = page.locator('.chat-activity > summary');
  await expect(summary).toContainText('Failed:');
  await expect(summary).not.toContainText('is responding');
  await summary.click();
  await expect(page.locator('.chat-activity-log')).toContainText(
    'content type: text/html',
  );
  await expect(page.locator('.chat-activity-log')).not.toContainText(
    'Receiving the ChatGPT response stream',
  );
});

test('component IDs place repeated instances without XML and direct layout applies with Undo', async ({
  page,
}) => {
  await page.evaluate((xml) => window.chatTest.load(xml), circuit);
  const created = await run(page, 'create_ic_symbol', {
    name: 'ID part',
    pins: [{ name: 'IN', number: '1', side: 'west', order: 1 }],
  });
  expect(created.data.validation.valid).toBe(true);
  expect(created.data.definition).toBeUndefined();
  expect(created.data.svg).toBeUndefined();
  expect(created.images).toBeUndefined();
  const first = await run(page, 'place_from_library', {
    components: [{ componentId: created.data.componentId, x: 50, y: 40 }],
  });
  expect(first.data.placements[0].reference).toBe('U1');
  const second = await run(page, 'place_component', {
    componentId: created.data.componentId,
    baseRevision: first.data.revision,
  });
  expect(second.data.reference).toBe('U2');
  expect(second.data.pins).toHaveLength(1);
  const placed = await snapshot(page);
  expect(placed.xml.match(/<SYMBOLDEF /g)).toHaveLength(1);
  expect(placed.xml.match(/<SYMBOL /g)).toHaveLength(2);
  const nets = await run(page, 'read_netlist');
  await page.evaluate((tracked) => window.chatTest.restoreToolContext([], tracked),
    [...first.placementHistory, ...second.placementHistory]);
  const layout = await run(page, 'auto_layout');
  expect(layout.data.applied).toBe(true);
  expect(layout.data.definition).toBeUndefined();
  expect(layout.data.layout.connectivityPreserved).toBe(true);
  expect(layout.data.layout.serializationConnectivityPreserved).toBe(true);
  expect((await run(page, 'auto_layout')).data.applied).toBe(false);
  expect((await snapshot(page)).xml).toContain('Preserve me');
  await page.evaluate(() => window.chatTest.undo());
  expect((await snapshot(page)).xml).toBe(placed.xml);
  expect((await run(page, 'read_netlist')).data).toEqual(nets.data);
  expect(await page.evaluate(() => window.chatTest.downloads())).toHaveLength(
    0,
  );
});

test('build_circuit places and verifies compass groups with one undoable layout edit', async ({ page }) => {
  await page.evaluate((xml) => window.chatTest.load(xml), circuit);
  const created = await run(page, 'create_ic_symbol', {
    name: 'Two-terminal part', pins: [
      { name: 'IN', number: '1', side: 'west', order: 1 },
      { name: 'OUT', number: '2', side: 'east', order: 1 },
    ],
  });
  const componentId = created.data.componentId;
  const before = await snapshot(page);
  const components = [
    { componentId, reference: 'U1', position: 'w' },
    { componentId, reference: 'U2', position: 'e', value: '100n' },
    { componentId, reference: 'U3', position: 'e' },
  ];
  const nets = [
    { pins: [{ reference: 'U1', pin: '2' }, { reference: 'U2', pin: '1' }] },
    { pins: [{ reference: 'U2', pin: '2' }], power: '0' },
  ];
  await expect(run(page, 'build_circuit', {
    components, nets: [{ pins: [{ reference: 'U1', pin: '99' }], power: '0' }],
  })).rejects.toThrow(/pin 99/);
  expect((await snapshot(page)).xml).toBe(before.xml);
  const { data } = await run(page, 'build_circuit', { components, nets });
  expect(data.applied).toBe(true);
  expect(data.routedSegments).toBeGreaterThan(0);
  expect(data.layout.serializationConnectivityPreserved).toBe(true);
  const overview = (await run(page, 'read_drawing')).data;
  expect(overview.components.rows.find(([, reference]) => reference === 'U2')[3]).toBe('100n');
  const coordinates = Object.fromEntries(overview.components.rows.map(([, ref, , , x, y]) => [ref, [x, y]]));
  expect(coordinates.U1[0]).toBeLessThan(coordinates.U2[0]);
  expect(coordinates.U3).not.toEqual(coordinates.U2);
  const detailed = (await run(page, 'read_netlist')).data;
  expect(detailed.nets.some(({ nodes }) => nodes.some(({ reference, pin }) => reference === 'U1' && pin === '2') &&
    nodes.some(({ reference, pin }) => reference === 'U2' && pin === '1'))).toBe(true);
  expect(detailed.nets.some(({ names, nodes }) => names.includes('0') &&
    nodes.some(({ reference, pin }) => reference === 'U2' && pin === '2'))).toBe(true);
  const built = (await snapshot(page)).xml;
  expect(built).toContain('a="10,10" b="30,10"');
  const ground = data.placements.find(({ reference }) => reference === 'U2').pins.find(({ number }) => number === '2');
  const marker = new RegExp(`<POWER[^>]*pos="${ground.x},${ground.y}"[^>]*direction="3"[^>]*>0</POWER>`);
  expect(built).toMatch(marker);
  const reversed = built.replace(marker, (element) => element.replace('direction="3"', 'direction="2"'));
  const repaired = await page.evaluate((definition) => window.chatTest.native('auto_tidy_drawing', {
    definition, phases: ['routing'], maxPasses: 2,
  }), reversed);
  expect(repaired.definition).toMatch(marker);
  expect(repaired.serializationConnectivityPreserved).toBe(true);
  expect((await run(page, 'auto_layout')).data.applied).toBe(false);
  await page.evaluate(() => window.chatTest.undo());
  expect((await snapshot(page)).xml).toBe(before.xml);
});

test('component values update by reference in one undoable edit with shared artwork', async ({ page }) => {
  await page.evaluate((xml) => window.chatTest.load(xml), circuit);
  const { data: part } = await run(page, 'create_ic_symbol', {
    name: 'Test resistor', pins: [
      { name: 'A', number: '1', side: 'west', order: 1 },
      { name: 'B', number: '2', side: 'east', order: 1 },
    ],
  });
  const { data: placed } = await run(page, 'place_from_library', {
    components: [80, 155].map((x, i) => ({
      componentId: part.componentId, reference: `R${i + 1}`, x, y: 100,
      value: '1k', attributes: [{ name: '$$SPICE', value: 'R$(refnum) %(1) %(2) $(Value)' }],
    })),
  });
  const before = await snapshot(page);
  const netlist = (await run(page, 'read_netlist')).data;
  const parts = [{ reference: 'R1', value: '430' }, { reference: 'R2', value: '2.2k', name: '2.2k resistor' }];
  await expect(run(page, 'set_component_values', { parts: [...parts, { reference: 'R9', value: '100' }] }))
    .rejects.toThrow(/No matching placed symbol/);
  expect((await snapshot(page)).xml).toBe(before.xml);
  const { data: updated } = await run(page, 'set_component_values', { parts, baseRevision: placed.revision });
  expect(updated.applied).toBe(true);
  expect(updated.parts).toEqual(parts.map(part => ({ ...part, sheet: 1 })));
  const { data } = await run(page, 'read_drawing');
  expect(data.components.rows.map(([, ref, name, value]) => [ref, name, value])).toEqual([
    ['R1', 'Test resistor', '430'], ['R2', '2.2k resistor', '2.2k'],
  ]);
  expect((await run(page, 'inspect_spice_target', { reference: 'R1' })).data.template).toBe('R$(refnum) %(1) %(2) $(Value)');
  expect((await run(page, 'read_netlist')).data).toEqual(netlist);
  await expect(run(page, 'set_component_values', { parts, baseRevision: placed.revision })).rejects.toThrow(/drawing_context/);
  expect((await run(page, 'set_component_values', { parts })).data).toMatchObject({ applied: false, revision: updated.revision });
  await page.evaluate(() => window.chatTest.undo());
  expect((await snapshot(page)).xml).toBe(before.xml);
});

test('placing a power marker snaps directly to a pin and faces away from the symbol', async ({ page }) => {
  await page.evaluate((xml) => window.chatTest.load(xml), circuit);
  const { data: created } = await run(page, 'create_ic_symbol', {
    name: 'One-pin part', pins: [{ name: 'Power', number: '1', side: 'west', order: 1 }],
  });
  const { data: placed } = await run(page, 'place_from_library', {
    components: [{ componentId: created.componentId, reference: 'U1', x: 80, y: 100 }],
  });
  const [pin] = placed.placements[0].pins;
  const placedXml = (await snapshot(page)).xml;
  await page.evaluate(({ x, y }) => {
    window.chatTest.command('add_power0');
    window.chatTest.clickSchematic(x * 5 + 1, y * 5);
  }, pin);
  const { xml } = await snapshot(page);
  expect(xml).toMatch(new RegExp(`<POWER[^>]*pos="${pin.x},${pin.y}"[^>]*direction="2"[^>]*>5v</POWER>`));
  expect(xml.match(/<WIRE /g)).toHaveLength(2);
  await page.evaluate((xml) => window.chatTest.load(xml), placedXml);

  const from = { reference: 'U1', pin: '1' };
  await run(page, 'wire_connections', { connections: [
    { from, to: { x: pin.x - 20, y: pin.y } }, { from, power: 'VCC' },
  ] });
  const marker = new RegExp(`<POWER[^>]*pos="${pin.x},${pin.y}"[^>]*direction="[01]"[^>]*>VCC</POWER>`);
  const wired = (await snapshot(page)).xml;
  expect(wired).toMatch(marker);
  const reversed = wired.replace(marker, tag => tag.replace(/direction="[01]"/, 'direction="3"'));
  await page.evaluate((xml) => window.chatTest.load(xml), reversed);
  await run(page, 'wire_connections', { connections: [{ from, power: 'VCC' }] });
  const repaired = (await snapshot(page)).xml;
  expect(repaired).toMatch(marker);
  expect(repaired.match(/<POWER /g)).toHaveLength(1);
});

test('reopening a saved drawing restores its chart panel visibility', async ({ page }) => {
  await page.evaluate((xml) => {
    window.chatTest.load(xml);
    window.electronAPI.fileSaved = (callback) => {
      window.finishTestSave = callback;
      return () => { delete window.finishTestSave; };
    };
    window.electronAPI.saveFile = ({ name, content }) => {
      window.testDrawing = { name, bytes: Array.from(content) };
      window.finishTestSave({ success: true, name, id: null });
    };
  }, circuit);
  const charts = page.getByLabel('Simulation charts', { exact: true });
  await expect(charts).toBeHidden();
  for (const visible of [true, false]) {
    expect(await page.evaluate(async (visible) => {
      window.chatTest.showCharts(visible);
      const saved = await window.chatTest.save();
      window.chatTest.showCharts(!visible);
      await window.chatTest.loadSaved(window.testDrawing.bytes, window.testDrawing.name);
      return saved;
    }, visible)).toBe(true);
    if (visible) await expect(charts).toBeVisible();
    else await expect(charts).toBeHidden();
  }
});

test('symbol editor footer adds missing BOM and PCB fields and AI updates both editor modes', async ({ page }) => {
  const created = (await run(page, 'create_ic_symbol', {
    name: 'Info part',
    pins: [{ name: 'IN', number: '1', side: 'west', order: 1 }],
    includeDefinition: true, format: 'svg',
  })).data;
  await page.evaluate((xml) => window.chatTest.openLibrary(xml), created.definition);
  const initial = (await run(page, 'read_library')).data;
  const libraryEdit = (await run(page, 'set_symbol_information', {
    baseRevision: initial.revision,
    information: [{ name: 'Vendor', value: 'Test Supplier' }],
  })).data;
  expect(libraryEdit.applied).toBe(true);

  const bomButton = page.getByRole('button', { name: 'Add BOM Information', exact: true });
  const pcbButton = page.getByRole('button', { name: 'Add PCB Information', exact: true });
  await bomButton.click();
  await pcbButton.click();
  await expect(bomButton).toBeDisabled();
  await expect(pcbButton).toBeDisabled();

  const inventory = (await run(page, 'read_library')).data;
  expect(inventory.components[0].attributes.map(({ AttName, AttValue }) => [AttName, AttValue])).toEqual([
    ['Vendor', 'Test Supplier'], ['SKU', ''], ['Price', ''], ['Web Link', ''],
    ['Purchasing Notes', ''], ['Manufacturer Part Number', ''], ['Package', ''],
  ]);
  await expect(run(page, 'set_symbol_information', {
    baseRevision: initial.revision,
    information: [{ name: 'Package', value: 'TEST-1' }],
  })).rejects.toThrow(/changed/);
  await page.evaluate(() => window.chatTest.undo());
  await expect(pcbButton).toBeEnabled();
  await expect(bomButton).toBeDisabled();

  await page.evaluate((xml) => window.chatTest.load(xml), circuit);
  const metadata = (await run(page, 'read_metadata')).data;
  const placed = (await run(page, 'place_component', {
    componentId: created.componentId, baseRevision: metadata.revision, reference: 'U1', sheet: 1,
  })).data;
  const before = await snapshot(page);
  const placedEdit = (await run(page, 'set_symbol_information', {
    baseRevision: placed.revision, reference: 'U1', sheet: 1,
    information: [{ name: 'Package', value: 'TEST-1' }, { name: 'Price', value: '£0.25' }],
  })).data;
  expect(placedEdit.applied).toBe(true);
  const xml = (await run(page, 'read_drawing', { format: 'xml' })).data.definition;
  const fields = await page.evaluate((definition) => Object.fromEntries(
    Array.from(new DOMParser().parseFromString(definition, 'application/xml').querySelectorAll('SYMBOL > FIELD'))
      .map((field) => [field.getAttribute('description'), field.getAttribute('value')]),
  ), xml);
  expect(fields).toMatchObject({ Ref: 'U1', Package: 'TEST-1', Price: '£0.25' });
  await page.evaluate(() => window.chatTest.undo());
  expect((await snapshot(page)).xml).toBe(before.xml);

  const restored = (await run(page, 'read_metadata')).data;
  const second = (await run(page, 'place_component', {
    componentId: created.componentId, baseRevision: restored.revision, reference: 'U2', sheet: 2,
  })).data;
  const beforeBatch = await snapshot(page);
  const firstPart = {
    reference: 'U1', sheet: 1, vendor: 'Test Supplier', sku: 'PART-100',
    unitPrice: '0.25', productUrl: 'https://example.test/part-100', package: 'TEST-1',
  };
  await expect(run(page, 'update_part_attributes', {
    baseRevision: second.revision,
    parts: [firstPart, { reference: 'U2', sheet: 1, vendor: 'Wrong sheet' }],
  })).rejects.toThrow(/No matching placed symbol/);
  expect((await snapshot(page)).xml).toBe(beforeBatch.xml);

  const batch = (await run(page, 'update_part_attributes', {
    baseRevision: second.revision,
    parts: [firstPart, { reference: 'U2', sheet: 2, package: 'TEST-2' }],
  })).data;
  expect(batch).toMatchObject({
    applied: true,
    parts: [{ reference: 'U1', sheet: 1 }, { reference: 'U2', sheet: 2 }],
  });
  const updated = (await run(page, 'read_metadata')).data;
  expect(updated.revision).toBe(batch.revision);
  const placedFields = updated.metadata.map(({ items }) => Object.fromEntries(
    items.find(({ text }) => Array.isArray(text) && text.some(({ description }) => description === 'Ref'))
      .text.map(({ description, value }) => [description, value]),
  ));
  expect(placedFields[0]).toMatchObject({
    Ref: 'U1', Name: 'Info part', Vendor: 'Test Supplier', SKU: 'PART-100', Price: '0.25',
    'Web Link': 'https://example.test/part-100', Package: 'TEST-1',
  });
  expect(placedFields[1]).toMatchObject({ Ref: 'U2', Package: 'TEST-2' });
  expect(placedFields[1]).not.toHaveProperty('Vendor');
  await expect(run(page, 'update_part_attributes', {
    baseRevision: second.revision, parts: [firstPart],
  })).rejects.toThrow(/changed/);
  await page.evaluate(() => window.chatTest.undo());
  expect((await snapshot(page)).xml).toBe(beforeBatch.xml);
});

test('library batch additions preserve unsaved artwork, reject stale edits and undo atomically', async ({
  page,
}) => {
  const pins = [{ name: 'IN', number: '1', side: 'west', order: 1 }];
  const existing = await run(page, 'create_ic_symbol', {
    name: 'Existing',
    pins,
    includeDefinition: true,
    format: 'svg',
  });
  await page.evaluate(
    (xml) => window.chatTest.openLibrary(xml),
    existing.data.definition,
  );
  const read = (await run(page, 'read_drawing')).data;
  expect(read.mode).toBe('library');
  const unsaved = await run(page, 'add_to_drawing', {
    baseRevision: read.revision,
    sheet: 1,
    fragment: '<RECTANGLE a="40,40" b="44,44" style="1" fill="0"/>',
  });
  expect(unsaved.data.applied).toBe(true);
  const before = await snapshot(page);
  const first = await run(page, 'create_ic_symbol', {
    name: 'New A',
    pins,
    format: 'svg',
  });
  const second = await run(page, 'create_ic_symbol', {
    name: 'New B',
    pins,
    format: 'svg',
  });
  const batch = {
    baseRevision: unsaved.data.revision,
    components: [
      {
        componentId: first.data.componentId, reference: 'Q?',
        information: [{ name: 'Package', value: 'TEST-1' }],
      },
      { componentId: second.data.componentId },
    ],
  };
  const added = await run(page, 'add_library_components', batch);
  expect(added.data.added.map((component) => component.name)).toEqual([
    'New A',
    'New B',
  ]);
  const inventory = (await run(page, 'read_library')).data;
  expect(inventory.components.map((component) => component.name)).toEqual([
    'Existing',
    'New A',
    'New B',
  ]);
  expect(inventory.activeNameId).toBe(added.data.added[1].nameId);
  const library = await page.evaluate(() => window.chatTest.library());
  expect(library.symbols[0].Data).toContain('40,40');
  expect(library.names[1].Reference).toBe('Q?');
  expect(inventory.components[1].attributes).toMatchObject([{ AttName: 'Package', AttValue: 'TEST-1' }]);
  await expect(run(page, 'add_library_components', batch)).rejects.toThrow(
    /changed/,
  );
  await expect(
    run(page, 'place_component', {
      componentId: first.data.componentId,
      baseRevision: inventory.revision,
    }),
  ).rejects.toThrow(/circuit/);
  await expect(
    run(page, 'add_library_components', {
      baseRevision: inventory.revision,
      components: [
        { componentId: first.data.componentId, name: 'Unique' },
        { componentId: second.data.componentId, name: 'Existing' },
      ],
    }),
  ).rejects.toThrow(/already exists/);
  expect((await run(page, 'read_library')).data.components).toHaveLength(3);
  await page.evaluate(() => window.chatTest.undo());
  expect((await snapshot(page)).xml).toBe(before.xml);
  expect((await run(page, 'read_library')).data.components).toHaveLength(1);
  await page.evaluate(() => window.chatTest.redo());
  expect((await run(page, 'read_library')).data.components).toHaveLength(3);
  expect(await page.evaluate(() => window.chatTest.downloads())).toHaveLength(
    0,
  );
});

test('SPICE tools inspect local models and set requested definitions on generated components', async ({ page }) => {
  const skill = (await run(page, 'read_skill_reference', { path: 'references/spice-models.md' })).data.content;
  expect(skill).toContain('when the user asks for SPICE or simulation support');
  const found = (await run(page, 'search_spice_models', { query: '1N4148' })).data.models;
  const { id: modelId, packId, revision } = found.find(({ id }) => id === '1N4148_OJ');
  const model = { modelId, packId, revision };
  const details = (await run(page, 'inspect_spice_model', model)).data;
  expect(details.definition).toMatch(/\.model 1N4148_OJ/i);
  expect(details.source.url).toMatch(/^https:/);
  const created = (await run(page, 'create_ic_symbol', {
    name: 'Signal diode',
    reference: 'D?',
    pins: [
      { name: 'A', number: '2', side: 'west', order: 1 },
      { name: 'K', number: '1', side: 'east', order: 1 },
    ],
    includeDefinition: true,
    format: 'svg',
  })).data;
  const { componentId } = created;
  const target = (await run(page, 'inspect_spice_target', { componentId, ...model })).data;
  expect(target.mapping.mapping).toEqual(['2', '1']);
  expect(target.attachment).toBeUndefined();
  const plain = (await run(page, 'place_component', { componentId, baseRevision: target.revision })).data;
  const placed = (await run(page, 'inspect_spice_target', { reference: plain.reference })).data;
  expect(placed.template).toBeUndefined();
  const attached = (await run(page, 'attach_spice_model', {
    ...model, reference: plain.reference, sheet: 1, baseRevision: placed.revision, pins: ['2', '1'],
  })).data;
  const customSpice = {
    template: 'DTC_$(ref) %(2) %(1) TEST_DIODE',
    prologue: '* Test diode\n' + '* Standalone test definition\n'.repeat(50) + '.model TEST_DIODE D(IS=1n)',
  };
  const custom = (await run(page, 'place_component', {
    componentId, customSpice, baseRevision: attached.revision,
  })).data;
  expect(custom.applied).toBe(true);
  expect((await snapshot(page)).xml).toContain('TEST_DIODE');
  const customTarget = (await run(page, 'inspect_spice_target', { reference: custom.reference })).data;
  expect(customTarget.template).toBe(customSpice.template);
  expect(customTarget.prologue).toBe(customSpice.prologue);
  expect(customTarget.customTemplate).toBe(true);
  await page.evaluate(xml => window.chatTest.openLibrary(xml), created.definition);
  const library = (await run(page, 'read_library')).data;
  expect((await run(page, 'search_spice_models', { query: '1N4148', componentId })).data.total).toBeGreaterThan(0);
  await run(page, 'add_library_components', {
    baseRevision: library.revision,
    components: [
      { componentId, name: 'Linked diode', spiceModel: { ...model, pins: ['2', '1'] } },
      { componentId, name: 'Custom diode', customSpice },
    ],
  });
  const { components } = (await run(page, 'read_library')).data;
  const linked = components.find(({ name }) => name === 'Linked diode').attributes;
  const binding = linked.find(({ AttName }) => AttName === '$$CATALOG_MODEL');
  expect(binding.ShowAtt).toBe(2);
  expect(JSON.parse(binding.AttValue)).toMatchObject({ modelId, packId, pins: ['2', '1'] });
  const attributes = components.find(({ name }) => name === 'Custom diode').attributes;
  expect(attributes.find(({ AttName }) => AttName === '$$SPICE_PROLOG')).toMatchObject({
    AttValue: customSpice.prologue, ShowAtt: 2,
  });
});

test('ChatGPT web search shows inline citations and keeps search details collapsed', async ({
  page,
}) => {
  await page.route('**/api/chat/chatgpt/responses', (route) => {
    const body = route.request().postDataJSON();
    expect(body.tools.some((tool) => tool.type === 'web_search')).toBe(true);
    expect(body.instructions).toContain('Web search is enabled');
    const search = {
      id: 'ws-ui',
      type: 'web_search_call',
      status: 'completed',
      action: { type: 'search', query: 'official transistor datasheet' },
    };
    const text = 'Verified pinout.';
    const message = {
      type: 'message',
      role: 'assistant',
      content: [
        {
          type: 'output_text',
          text,
          annotations: [
            {
              type: 'url_citation',
              start_index: 0,
              end_index: text.length,
              url: 'https://manufacturer.example/datasheet',
              title: 'Datasheet',
            },
          ],
        },
      ],
    };
    return route.fulfill({
      contentType: 'text/event-stream',
      body:
        `data: ${JSON.stringify({
          type: 'response.output_item.done',
          item: search,
        })}\n\n` + responseSSE([search, message]),
    });
  });
  await mockChatGPTSignIn(page, { chooseModel: false });
  await page
    .getByLabel('Message', { exact: true })
    .fill('Search for the official datasheet');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(
    page.getByRole('link', { name: '1', exact: true }),
  ).toHaveAttribute('href', 'https://manufacturer.example/datasheet');
  const activity = page.locator('.chat-activity');
  await expect(activity).toHaveCount(1);
  await expect(activity).not.toHaveAttribute('open');
  await expect(activity.locator(':scope > summary')).toContainText(
    'Searched the web',
  );
  await activity.locator(':scope > summary').click();
  const search = activity.locator('.chat-tool');
  await expect(search).toHaveCount(1);
  await expect(search).not.toHaveAttribute('open');
  await search.locator('summary').click();
  await expect(search.locator('pre')).toContainText(
    'official transistor datasheet',
  );
});

test('signed-out chat has icon controls and a centered sign-in prompt opening a modal wizard', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const prompt = page.getByRole('button', {
    name: 'Click here to Sign in to use AI',
    exact: true,
  });
  await expect(prompt).toBeVisible();
  const position = await prompt.boundingBox();
  const transcript = await page.locator('.chat-transcript').boundingBox();
  expect(
    Math.abs(
      position.x + position.width / 2 - transcript.x - transcript.width / 2,
    ),
  ).toBeLessThan(3);
  expect(
    Math.abs(
      position.y + position.height / 2 - transcript.y - transcript.height / 2,
    ),
  ).toBeLessThan(3);
  await expect(page.locator('label[for="chat-prompt"]')).toHaveCount(0);
  await expect(page.getByLabel('Message', { exact: true })).toBeDisabled();
  for (const name of ['New chat', 'AI settings']) {
    const button = page.getByRole('button', { name, exact: true });
    await expect(button).toHaveText('');
    await expect(button.locator('svg')).toHaveCount(1);
  }
  await prompt.click();
  const dialog = page.getByRole('dialog', { name: 'AI settings', exact: true });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByText('Step 1 — Choose provider', { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel('API key', { exact: true })).toHaveCount(0);
  await expect(
    dialog.getByRole('button', { name: 'Next', exact: true }),
  ).toBeDisabled();
  await chooseProvider(page, 'anthropic');
  await expect(
    dialog.getByRole('link', { name: 'Claude Console API keys' }),
  ).toHaveAttribute('href', 'https://platform.claude.com/settings/keys');
  await expect(dialog.getByLabel('API key', { exact: true })).toHaveAttribute(
    'type',
    'password',
  );
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(prompt).toBeFocused();
  await page.getByRole('button', { name: 'AI settings', exact: true }).click();
  await expect(dialog).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'AI settings', exact: true }),
  ).toBeFocused();
});

test('setup automatically tests keys, hides entered secrets after Next and uses a Medium thinking slider', async ({
  page,
}) => {
  await page.route('https://api.openai.com/v1/models', (route) =>
    route.fulfill({
      status:
        route.request().headers().authorization === 'Bearer invalid-key'
          ? 401
          : 200,
      json: { data: [{ id: 'gpt-6.1-sol' }, { id: 'gpt-6.1-luna' }] },
    }),
  );
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await chooseProvider(page, 'openai');
  const dialog = page.getByRole('dialog', { name: 'AI settings', exact: true });
  await expect(
    dialog.getByRole('radio', { name: 'Use API Key', exact: true }),
  ).toBeChecked();
  await expect(
    dialog.getByRole('button', { name: 'Sign in with ChatGPT', exact: true }),
  ).toHaveCount(0);
  const key = dialog.getByLabel('API key', { exact: true });
  await key.fill('invalid-key');
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('401');
  await expect(
    dialog.locator('.chat-wizard-steps [aria-current="step"]'),
  ).toContainText('Account or API key');
  await key.fill('private-good-key');
  await dialog.getByLabel('Show API key', { exact: true }).check();
  await expect(key).toHaveAttribute('type', 'text');
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(
    'Step 3 — Pick Model',
  );
  await expect(
    dialog.getByRole('button', { name: 'Test connection', exact: true }),
  ).toHaveCount(0);
  await expect(dialog.getByRole('slider')).toHaveAttribute(
    'aria-valuetext',
    'Medium',
  );
  expect(
    await dialog
      .locator('input')
      .evaluateAll((inputs) =>
        inputs.some((input) => input.value === 'private-good-key'),
      ),
  ).toBe(false);
  await dialog.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(key).toHaveValue('');
  await expect(key).toHaveAttribute('type', 'password');
  await expect(
    dialog.getByLabel('Show API key', { exact: true }),
  ).toBeDisabled();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await dialog
    .getByRole('radio', { name: 'GPT-6.1 Luna', exact: true })
    .check();
  await setThinking(page, 'High');
  await dialog.getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  const preferences = await page.evaluate(() =>
    localStorage.getItem('tinycad.chat.settings.v1'),
  );
  expect(JSON.parse(preferences)).toMatchObject({
    model: 'gpt-6.1-luna',
    thinkingLevel: 'high',
  });
  expect(preferences).not.toContain('private-good-key');
  await page.getByLabel('Message', { exact: true }).fill('Keep this draft');
  await page.getByRole('button', { name: 'AI settings', exact: true }).click();
  await expect(
    dialog.getByText('Connected using an API key', { exact: true }),
  ).toBeVisible();
  await expect(dialog.locator('.chat-wizard-steps')).toHaveCount(0);
  await expect(dialog.getByLabel('API key', { exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel('Show API key', { exact: true })).toHaveCount(
    0,
  );
  expect(
    await dialog
      .locator('input')
      .evaluateAll((inputs) =>
        inputs.some((input) => input.value === 'private-good-key'),
      ),
  ).toBe(false);
  await setThinking(page, 'Max');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue(
    'Keep this draft',
  );
  await page.getByRole('button', { name: 'AI settings', exact: true }).click();
  await expect(dialog.getByRole('slider')).toHaveAttribute(
    'aria-valuetext',
    'High',
  );
  await setThinking(page, 'Medium');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByRole('button', { name: 'AI settings', exact: true }).click();
  await dialog
    .getByRole('button', { name: 'Clear API key', exact: true })
    .click();
  await expect(
    page.getByRole('button', {
      name: 'Click here to Sign in to use AI',
      exact: true,
    }),
  ).toBeVisible();
});

test('account settings show the current email and require sign-out before connecting another provider', async ({
  page,
}) => {
  const account = await mockChatGPTSignIn(page, { chooseModel: false });
  await page.getByRole('button', { name: 'AI settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'AI settings', exact: true });
  await expect(
    dialog.getByText('subscriber@example.test', { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel('Provider', { exact: true })).toHaveCount(0);
  await expect(
    dialog.getByRole('button', { name: 'Back', exact: true }),
  ).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(account.logouts()).toBe(0);
  await page.getByRole('button', { name: 'AI settings', exact: true }).click();
  await dialog.getByRole('button', { name: 'Sign out', exact: true }).click();
  expect(account.logouts()).toBe(1);
  await expect(dialog).not.toBeVisible();
  await page.route('https://api.anthropic.com/v1/models', (route) =>
    route.fulfill({ json: { data: [{ id: 'claude-sonnet-5' }] } }),
  );
  await chooseProvider(page, 'anthropic');
  await page.getByLabel('API key', { exact: true }).fill('claude-private-key');
  await connectApiKey(page);
  await expect(page.locator('.chat-plan-indicator')).toHaveCount(0);
  await page.getByRole('button', { name: 'AI settings', exact: true }).click();
  await expect(
    dialog.getByRole('heading', { name: 'Anthropic Claude', exact: true }),
  ).toBeVisible();
  await dialog
    .getByRole('button', { name: 'Clear API key', exact: true })
    .click();
  await expect(
    page.getByRole('button', {
      name: 'Click here to Sign in to use AI',
      exact: true,
    }),
  ).toBeVisible();
});

test('saved ChatGPT account offers only continue or replacement and hides API-key entry until selected', async ({
  page,
}) => {
  const account = {
    available: true,
    connected: true,
    sharing: true,
    profileId: 'single-account',
    csrf: 'test-csrf',
    identity: { email: 'saved@example.test' },
    profiles: [
      { id: 'single-account', label: 'saved@example.test' },
      { id: 'legacy-account', label: 'legacy@example.test' },
    ],
  };
  let starts = 0;
  await page.route('**/api/chat/chatgpt/account', (route) => {
    const request = route.request();
    if (request.method() === 'GET')
      return route.fulfill({ json: { result: account } });
    const body = request.postDataJSON();
    if (body.operation === 'models')
      return route.fulfill({ json: { result: ['gpt-6.1-sol'] } });
    if (body.operation === 'start') starts++;
    return route.fulfill({ json: { result: account } });
  });
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await chooseProvider(page, 'openai', { account: true });
  const dialog = page.getByRole('dialog', { name: 'AI settings', exact: true });
  await expect(
    dialog.getByText('saved@example.test', { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByRole('combobox')).toHaveCount(0);
  await expect(
    dialog.getByRole('button', { name: 'Add account', exact: true }),
  ).toHaveCount(0);
  await expect(
    dialog.getByRole('button', {
      name: 'Sign in with a different account',
      exact: true,
    }),
  ).toBeVisible();
  await expect(dialog.getByLabel('API key', { exact: true })).toHaveCount(0);
  await dialog
    .getByRole('button', {
      name: 'Continue as saved@example.test',
      exact: true,
    })
    .click();
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(
    'Step 3 — Pick Model',
  );
  expect(starts).toBe(0);
});

test('a different ChatGPT sign-in replaces the remembered account and opens Pick Model automatically', async ({
  page,
}) => {
  let signedIn = true,
    email = 'first@example.test',
    replacing = false;
  const operations = [];
  const state = () => ({
    available: true,
    connected: signedIn,
    sharing: signedIn,
    profileId: replacing ? 'replacement' : 'first',
    csrf: 'test-csrf',
    identity: { email },
  });
  await page
    .context()
    .route('https://auth.openai.com/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: 'Signed in' }),
    );
  await page.route('**/api/chat/chatgpt/account', (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: { result: state() } });
    const request = route.request().postDataJSON();
    operations.push(request.operation);
    if (request.operation === 'logout') signedIn = false;
    if (request.operation === 'start') {
      expect(request.args.newAccount).toBe(true);
      signedIn = true;
      replacing = true;
      email = 'second@example.test';
      return route.fulfill({
        json: {
          result: {
            loginId: 'replacement-login',
            authUrl:
              'https://auth.openai.com/api/accounts/authorize?replacement=1',
          },
        },
      });
    }
    if (request.operation === 'models')
      return route.fulfill({ json: { result: ['gpt-6.1-sol'] } });
    return route.fulfill({ json: { result: state() } });
  });
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await chooseProvider(page, 'openai', { account: true });
  await page
    .getByRole('button', {
      name: 'Sign in with a different account',
      exact: true,
    })
    .click();
  const dialog = page.getByRole('dialog', { name: 'AI settings', exact: true });
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(
    'Step 3 — Pick Model',
  );
  expect(operations.slice(0, 3)).toEqual(['logout', 'start', 'models']);
  await dialog.getByRole('button', { name: 'Finish', exact: true }).click();
  await page.getByRole('button', { name: 'Got it', exact: true }).click();
  await page.getByRole('button', { name: 'AI settings', exact: true }).click();
  await expect(
    dialog.getByText('second@example.test', { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText('first@example.test', { exact: true }),
  ).toHaveCount(0);
  await expect(dialog.getByRole('combobox')).toHaveCount(0);
});

test('Chat is a native toolbar button with no floating launcher or overlapping controls', async ({
  page,
}) => {
  const chat = page.getByRole('button', { name: 'Chat', exact: true });
  await expect(chat).toHaveText('Chat');
  await expect(chat.locator('svg')).toHaveCount(1);
  await expect(chat).toHaveClass(/fui-Button/);
  await expect(page.locator('.chat-launcher')).toHaveCount(0);
  await expect(chat).toHaveAttribute('aria-expanded', 'false');
  for (const width of [1500, 900, 360]) {
    await page.setViewportSize({ width, height: 1000 });
    await chat.evaluate((button) => {
      const container = button.closest('.toolbar-container');
      container.scrollLeft = container.scrollWidth;
    });
    const layout = await chat.evaluate((button) => {
      const rectangle = button.getBoundingClientRect();
      const toolbar = button.closest('[role="toolbar"]');
      const hit = document.elementFromPoint(
        rectangle.x + rectangle.width / 2,
        rectangle.y + rectangle.height / 2,
      );
      return {
        inToolbar: !!toolbar,
        position: getComputedStyle(button).position,
        clickable: button.contains(hit),
        overlaps: Array.from(toolbar.querySelectorAll('button'))
          .filter((other) => {
            if (other === button) return false;
            const box = other.getBoundingClientRect();
            return (
              box.width > 0 &&
              box.height > 0 &&
              Math.min(rectangle.right, box.right) -
                Math.max(rectangle.left, box.left) >
                1 &&
              Math.min(rectangle.bottom, box.bottom) -
                Math.max(rectangle.top, box.top) >
                1
            );
          })
          .map((other) => other.getAttribute('aria-label')),
      };
    });
    expect(layout.inToolbar).toBe(true);
    expect(['absolute', 'fixed']).not.toContain(layout.position);
    expect(layout.clickable).toBe(true);
    expect(layout.overlaps).toEqual([]);
  }
  await page.setViewportSize({ width: 1500, height: 1000 });
  await chat.click();
  await expect(chat).toHaveAttribute('aria-expanded', 'true');
  await expect(
    page.getByRole('complementary', {
      name: 'TinyCAD AI assistant',
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close chat', exact: true }).click();
  await expect(chat).toHaveAttribute('aria-expanded', 'false');
  await chat.click();
  await chat.click();
  await expect(chat).toHaveAttribute('aria-expanded', 'false');
  await page.screenshot({ path: test.info().outputPath('toolbar-chat.png') });
});

test('provider setup explains paid ChatGPT allowance, free Gemini and API-key instructions', async ({
  page,
}) => {
  await page.evaluate(() => localStorage.setItem('tinycad.chat.settings.v1', JSON.stringify({
    provider: 'retired-provider', endpoint: 'https://retired.example/v1', model: 'old-model',
  })));
  await page.reload();
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await page.getByRole('button', { name: 'AI settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'AI settings', exact: true });
  expect(await dialog.getByLabel('Provider', { exact: true }).locator('option').evaluateAll(
    options => options.map(option => option.value).filter(Boolean),
  )).toEqual(['openai', 'anthropic', 'gemini', 'compatible', 'ollama']);
  await expect(dialog.locator('.chat-provider-guidance')).toContainText(
    'If you pay for ChatGPT',
  );
  await expect(dialog.locator('.chat-provider-guidance')).toContainText(
    'free API option',
  );
  await expect(dialog.locator('.chat-provider-guidance')).toContainText(
    'API key from your preferred',
  );
  await chooseProvider(page, 'openai', { account: true });
  await expect(
    dialog.getByRole('region', { name: 'Sign in with ChatGPT', exact: true }),
  ).toContainText('eligible paid ChatGPT subscription');
  await expect(
    dialog.getByRole('region', { name: 'Sign in with ChatGPT', exact: true }),
  ).toContainText('uses your ChatGPT allowance');
  for (const [provider, link] of [
    ['anthropic', 'Claude Console API keys'],
    ['gemini', 'Get a Gemini API key'],
    ['compatible', 'create an OpenAI API key'],
  ]) {
    await chooseProvider(page, provider);
    await expect(
      dialog.getByRole('link', { name: new RegExp(link) }),
    ).toBeVisible();
    await expect(dialog.getByLabel('API key', { exact: true })).toBeVisible();
  }
});

test('Ollama connects locally without a key, runs drawing tools and can disconnect', async ({
  page,
}) => {
  await page.evaluate((xml) => window.chatTest.load(xml), circuit);
  let completions = 0;
  await page.route('http://localhost:11434/v1/models', (route) => {
    expect(route.request().headers().authorization).toBeUndefined();
    return route.fulfill({ json: { data: [{ id: 'local-tools' }] } });
  });
  await page.route('http://localhost:11434/v1/chat/completions', (route) => {
    completions++;
    expect(route.request().headers().authorization).toBeUndefined();
    const request = route.request().postDataJSON();
    expect(request.model).toBe('local-tools');
    expect(
      request.tools.some((tool) => tool.function.name === 'read_metadata'),
    ).toBe(true);
    let message;
    if (completions === 1)
      message = {
        role: 'assistant',
        tool_calls: [
          {
            id: 'local-read',
            type: 'function',
            function: { name: 'read_metadata', arguments: '{}' },
          },
        ],
      };
    else if (completions === 2) {
      const result = JSON.parse(
        request.messages.filter((item) => item.role === 'tool').at(-1).content,
      );
      message = {
        role: 'assistant',
        tool_calls: [
          {
            id: 'local-add',
            type: 'function',
            function: {
              name: 'add_to_drawing',
              arguments: JSON.stringify({
                baseRevision: result.revision,
                sheet: 1,
                fragment: '<WIRE a="30,10" b="50,10"/>',
              }),
            },
          },
        ],
      };
    } else
      message = {
        role: 'assistant',
        content: 'Added the wire with local Ollama.',
      };
    return route.fulfill({
      json: {
        choices: [
          {
            finish_reason: message.tool_calls ? 'tool_calls' : 'stop',
            message,
          },
        ],
      },
    });
  });
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await chooseProvider(page, 'ollama');
  const dialog = page.getByRole('dialog', { name: 'AI settings', exact: true });
  await expect(dialog.getByLabel('API key', { exact: true })).toHaveCount(0);
  await expect(
    dialog.getByRole('link', { name: 'Install Ollama', exact: true }),
  ).toHaveAttribute('href', 'https://ollama.com/download');
  await expect(dialog).toContainText('OLLAMA_ORIGINS');
  await expect(
    dialog.getByLabel('Ollama API URL', { exact: true }),
  ).toHaveValue('http://localhost:11434/v1');
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(
    'Step 3 — Pick Model',
  );
  await dialog.getByRole('button', { name: 'Finish', exact: true }).click();
  await page.getByLabel('Message', { exact: true }).fill('Extend the wire');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(
    page.getByText('Added the wire with local Ollama.', { exact: true }),
  ).toBeVisible();
  expect(completions).toBe(3);
  expect((await snapshot(page)).xml).toContain('50,10');
  expect((await snapshot(page)).xml).toContain('Preserve me');
  await page.getByRole('button', { name: 'AI settings', exact: true }).click();
  await expect(
    dialog.getByText('Connected to local Ollama (no API key)', { exact: true }),
  ).toBeVisible();
  await dialog
    .getByRole('button', { name: 'Disconnect Ollama', exact: true })
    .click();
  await expect(
    page.getByRole('button', {
      name: 'Click here to Sign in to use AI',
      exact: true,
    }),
  ).toBeVisible();
});

test('IC generator titles fit within their editable text boxes without clipping', async ({
  page,
}) => {
  const pins = Array.from({ length: 38 }, (_, index) => ({
    name: `GPIO${index}`,
    number: String(index + 1),
    side: index < 19 ? 'west' : 'east',
    order: (index % 19) + 1,
  }));
  for (const name of ['ESP32-DevKitC-V4', 'ESP32_DevKitC **WROOM** (gyp)']) {
    const generated = await page.evaluate(
      ({ name, pins }) =>
        window.chatTest.native('create_ic_symbol', { name, pins }),
      { name, pins },
    );
    const measurements = await page.evaluate(
      async ({ svg, name, definition }) => {
        const holder = document.createElement('div');
        holder.style.cssText = 'position:absolute;left:-10000px;top:0';
        const root = new DOMParser().parseFromString(
          svg,
          'image/svg+xml',
        ).documentElement;
        holder.appendChild(document.importNode(root, true));
        document.body.appendChild(holder);
        try {
          await document.fonts.ready;
          const title = [
            ...holder.querySelectorAll('[data-markdown="true"]'),
          ].find((node) => node.textContent === name);
          if (!title)
            throw new Error(
              'Generated component title is missing or not literal text.',
            );
          const xml = new DOMParser().parseFromString(
            definition,
            'application/xml',
          );
          const note = xml.querySelector('NOTE_TEXT');
          const [ax, ay] = note.getAttribute('a').split(',').map(Number);
          const [bx, by] = note.getAttribute('b').split(',').map(Number);
          return {
            width: Number(title.getAttribute('width')),
            height: Number(title.getAttribute('height')),
            lines: [
              ...new Set(
                [...title.querySelectorAll('text')].map((text) =>
                  text.getAttribute('y'),
                ),
              ),
            ].length,
            glyphs: [...title.querySelectorAll('text')].map((text) => {
              const box = text.getBBox();
              return {
                left: box.x,
                top: box.y,
                right: box.x + box.width,
                bottom: box.y + box.height,
              };
            }),
            center: [(ax + bx) / 2, (ay + by) / 2],
          };
        } finally {
          holder.remove();
        }
      },
      { svg: generated.svg, name, definition: generated.definition },
    );
    expect(measurements.lines).toBe(1);
    for (const glyph of measurements.glyphs) {
      expect(glyph.left).toBeGreaterThanOrEqual(0);
      expect(glyph.top).toBeGreaterThanOrEqual(0);
      expect(glyph.right).toBeLessThanOrEqual(measurements.width);
      expect(glyph.bottom).toBeLessThanOrEqual(measurements.height - 2);
    }
    expect(measurements.center[0]).toBeCloseTo(generated.width / 2);
    expect(measurements.center[1]).toBeCloseTo(generated.height / 2);
    expect(generated.pinPitch).toBe(2);
  }
});


test('bundled library search injects the catalog and places original SPICE symbols without online fetches', async ({ page }) => {
  const root = new URL('../../../', import.meta.url);
  const catalog = JSON.parse(await readFile(new URL('bundled-libraries/config.json', root), 'utf8'));
  catalog.libraries = catalog.libraries.filter(entry => ['spice', 'digital'].includes(entry.id));
  const requested = [];
  await page.route('**/bundled-libraries/**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith('/config.json')) {
      await route.fulfill({ json: catalog });
      return;
    }
    const entry = catalog.libraries.find(entry => pathname.endsWith('/' + entry.path));
    if (!entry) { await route.abort(); return; }
    requested.push(entry.id);
    await route.fulfill({ body: await readFile(new URL('bundled-libraries/' + entry.path, root)), contentType: 'application/octet-stream' });
  });
  let online = 0;
  await page.route('**/api/search/**', async route => { online++; await route.abort(); });
  const skill = (await run(page, 'read_skill_reference', { path: 'SKILL.md' })).data.content;
  expect(skill).toContain('SPICE essentials');
  expect(skill).not.toContain('SPICE models when requested');
  const spiceSkill = (await run(page, 'read_skill_reference', { path: 'references/spice-models.md' })).data.content;
  expect(spiceSkill).toContain('SPICE models when requested');
  expect(skill).toContain('Digital logic');
  expect(skill).toContain('search_bundled_symbols BEFORE the online search_symbols');
  expect(requested).toEqual([]); // The runtime catalog does not eagerly load SQLite.
  const before = await snapshot(page);
  const { data: all, retainedComponents } = await run(page, 'search_bundled_symbols', { query: 'resistor' });
  expect(all.complete).toBe(true);
  expect(all.searchedLibraries.sort()).toEqual(['digital', 'spice']);
  const resistor = all.symbols.find(symbol => symbol.name === 'Resistor');
  expect(resistor.libraryId).toBe('spice');
  requested.length = 0;
  const scoped = (await run(page, 'search_bundled_symbols', { query: 'Resistor', libraryId: 'spice' })).data;
  expect(requested).toEqual(['spice']);
  expect(scoped.symbols.find(symbol => symbol.name === 'Resistor').componentId).toBe(resistor.componentId);
  requested.length = 0;
  const batch = (await run(page, 'search_bundled_symbols', { queries: ['Resistor', 'Capacitor'], libraryId: 'spice' })).data;
  expect(requested).toEqual(['spice']);
  expect(batch.results.map(({ symbols }) => symbols[0].name)).toEqual(['Resistor', 'Capacitor']);
  expect(retainedComponents.some(({ componentId, definition }) =>
    componentId === resistor.componentId && definition.includes('<TinyCAD'))).toBe(true);
  await page.evaluate((components) => window.chatTest.restoreToolContext(components), retainedComponents);
  const read = (await run(page, 'drawing_context')).data;
  const placed = (await run(page, 'place_from_library', { baseRevision: read.revision, components: [
    { componentId: resistor.componentId, reference: 'R1', x: 40, y: 60 },
    { componentId: resistor.componentId, reference: 'R2', x: 120, y: 60,
      customSpice: { template: 'R_CUSTOM %(1) %(2) 2k' } },
  ] })).data;
  expect(placed.applied).toBe(true);
  expect(placed.placements.map(({ reference }) => reference)).toEqual(['R1', 'R2']);
  expect((await snapshot(page)).xml).toContain('$$SPICE');
  expect((await snapshot(page)).xml).toContain('R_CUSTOM');
  const routed = (await run(page, 'wire_connections', { baseRevision: placed.revision, connections: [
    { from: { reference: 'R1', pin: placed.placements[0].pins.at(-1).number },
      to: { reference: 'R2', pin: placed.placements[1].pins[0].number } },
    { from: { reference: 'R2', pin: placed.placements[1].pins.at(-1).number }, power: '0' },
  ] })).data;
  expect(routed.segments).toBeGreaterThan(0);
  const { nets } = (await run(page, 'read_netlist')).data;
  expect(nets.some(({ nodes }) => JSON.stringify(nodes).includes('R1') && JSON.stringify(nodes).includes('R2'))).toBe(true);
  const overview = (await run(page, 'read_drawing')).data;
  expect(overview.revision).toBe((await run(page, 'drawing_context')).data.revision);
  expect(overview.definition).toBeUndefined();
  expect(overview.metadata).toBeUndefined();
  expect(overview.components.rows.map(([, reference, , , x, y]) => [reference, x, y]))
    .toEqual([['R1', 40, 60], ['R2', 120, 60]]);
  const sharedNet = overview.connectivity.rows.find(([, , , , reference, pin]) =>
    reference === 'R1' && pin === placed.placements[0].pins.at(-1).number)[0];
  expect(overview.connectivity.rows.filter(([net]) => net === sharedNet).map((row) => row[4])).toEqual(['R1', 'R2']);
  const r1 = (await run(page, 'read_drawing', { reference: 'r1' })).data;
  expect(r1.components.rows.map((row) => row[1])).toEqual(['R1']);
  expect(r1.pins.rows.map((row) => row.slice(1))).toEqual(
    placed.placements[0].pins.map(({ number, name, x, y }) => [number, name || null, x, y]));
  const area = (await run(page, 'read_drawing', {
    area: { left: 105, top: 45, right: 135, bottom: 75 }, limit: 1,
  })).data;
  expect(area.components.rows.map((row) => row[1])).toEqual(['R2']);
  expect(area.connectivity.nextOffset).toBe(1);
  const ground = (await run(page, 'read_drawing', { net: '0' })).data;
  expect(ground.components.rows.map((row) => row[1])).toEqual(['R2']);
  expect(ground.connectivity.rows.some((row) => row[1] === '0')).toBe(true);
  const pageTwo = (await run(page, 'read_drawing', { limit: 1, partOffset: 1, connectionOffset: 1 })).data;
  expect(pageTwo.components.rows.map((row) => row[1])).toEqual(['R2']);
  expect(pageTwo.connectivity.rows).toEqual(overview.connectivity.rows.slice(1, 2));
  const connectedXml = (await snapshot(page)).xml;
  await page.evaluate(() => window.chatTest.undo());
  await page.evaluate(() => window.chatTest.undo());
  expect((await snapshot(page)).xml).toBe(before.xml);
  await page.evaluate((xml) => window.chatTest.load(xml), connectedXml.replace(/value="R[12]"/g, 'value="R?"'));
  const unannotated = (await run(page, 'read_drawing')).data;
  const [first, second] = unannotated.components.rows.map(([id, reference]) => {
    expect(reference).toBe('R_ID' + id);
    return reference;
  });
  expect(first).not.toBe(second);
  const detailed = (await run(page, 'read_netlist')).data;
  expect(detailed.nets.some(({ nodes }) =>
    nodes.some(({ reference }) => reference === first) && nodes.some(({ reference }) => reference === second))).toBe(true);
  const focused = (await run(page, 'read_drawing', { reference: second })).data;
  expect(focused.components.rows.map(([, reference]) => reference)).toEqual([second]);
  expect(focused.pins.rows).toHaveLength(2);
  const lookup = (await run(page, 'drawing_context', { reference: first })).data;
  const startupWarnings = [];
  page.on('console', (message) => {
    if (message.text().includes('already been passed to createRoot')) startupWarnings.push(message.text());
  });
  await page.evaluate(([a, b]) =>
    window.chatTest.clickSchematic((a.x + b.x) * 2.5, (a.y + b.y) * 2.5), lookup.pins);
  await expect.poll(() => page.evaluate(() => window.chatTest.bottomPanel())).toBe('symbol');
  expect(startupWarnings).toEqual([]);
  const edit = await run(page, 'wire_connections', {
    connections: [{ from: { reference: first, pin: lookup.pins[0].number }, power: 'VCC' }],
  });
  expect(edit.data.applied).toBe(true);
  expect(online).toBe(0);
});
