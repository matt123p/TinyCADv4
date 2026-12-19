import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  writeFile,
  rm,
  symlink,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadComponent } from './load-component.mjs';
import * as validation from '../../shared/bundledExamples.js';
import { packageExamples } from '../package-examples.mjs';
import { registerBundledExamples } from '../../electron/bundledExamples.js';
import { registerProjectFiles } from '../../electron/projectFiles.js';
import { repositoryExampleSources } from '../../shared/exampleSources.js';

const require = createRequire(import.meta.url);
const catalog = {
  version: 1,
  assets: ['images/detail.svg', 'videos/first.mp4'],
  groups: [
    {
      id: 'getting-started',
      title: 'Get you going examples',
      preview: 'images/group.svg',
      descriptionPath: 'notes/group.md',
      examples: [
        {
          id: 'first',
          title: 'First circuit',
          path: 'drawings/first.dsn',
          preview: 'images/drawing.svg',
          description: '# Full description\n\nExample text.',
        },
      ],
    },
  ],
};
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="100" height="60" fill="blue"/></svg>';
const xml =
  '<TinyCADSheets><TinyCAD><NAME>Example sheet</NAME></TinyCAD></TinyCADSheets>';
const files = new Map([
  ['images/group.svg', svg],
  ['images/drawing.svg', svg],
  ['images/detail.svg', svg],
  ['videos/first.mp4', 'video fixture'],
  [
    'notes/group.md',
    '# Group overview\n\n' +
      'Full Markdown paragraph.\n\n'.repeat(100) +
      'Final paragraph.',
  ],
  ['drawings/first.dsn', xml],
]);
const parsed = validation.parseExampleCatalog(catalog);
assert.equal(parsed.groups[0].examples.length, 1);
assert.equal(validation.exampleResourcePaths(parsed).size, 6);
for (const invalid of [
  '../escape.dsn',
  '/etc/secret.dsn',
  'C:/secret.dsn',
  'a\\b.dsn',
  'a%2fb.dsn',
  'a//b.dsn',
  'a/./b.dsn',
  'a.dsn?x',
  'https://host/a.dsn',
  'a.tclib',
]) {
  assert.throws(() =>
    validation.parseExampleCatalog({
      ...catalog,
      groups: [
        {
          ...catalog.groups[0],
          examples: [{ ...catalog.groups[0].examples[0], path: invalid }],
        },
      ],
    }),
  );
}
assert.throws(() => validation.parseExampleCatalog({ version: 2, groups: [] }));
assert.throws(() =>
  validation.parseExampleCatalog({
    ...catalog,
    groups: [catalog.groups[0], catalog.groups[0]],
  }),
);
assert.throws(() =>
  validation.parseExampleCatalog({
    ...catalog,
    groups: [{ ...catalog.groups[0], description: '# Both options' }],
  }),
);
assert.throws(() =>
  validation.parseExampleCatalog({
    ...catalog,
    groups: [{ ...catalog.groups[0], preview: 'code.js' }],
  }),
);
assert.throws(() =>
  validation.parseExampleCatalog({ ...catalog, assets: ['code.js'] }),
);
const allowed = validation.exampleResourcePaths(parsed);
const spacedImages = new Set(['images/wiring detail.svg']);
assert.equal(
  validation.resolveExampleResource(
    '../images/wiring%20detail.svg',
    'notes/group.md',
    spacedImages,
  ),
  'images/wiring detail.svg',
);
assert.equal(
  validation.resolveExampleResource(
    '%252e%252e/private.svg',
    undefined,
    spacedImages,
  ),
  null,
);
assert.equal(
  validation.resolveExampleResource(
    '../images/detail.svg',
    'notes/group.md',
    allowed,
  ),
  'images/detail.svg',
);
assert.equal(
  validation.resolveExampleResource(
    '../../images/detail.svg',
    'notes/group.md',
    allowed,
  ),
  null,
);
assert.equal(
  validation.resolveExampleResource('file:///etc/secret', undefined, allowed),
  null,
);
assert.equal(
  validation.resolveExampleResource('images/detail.svg', undefined, allowed),
  'images/detail.svg',
);

// Use the actual XML DOM parser; the drawing converter is supplied separately to
// isolate these opening/persistence checks from the renderer's startup graph.
globalThis.DOMParser = require('common-xml-features').DOMParser;
const document = { sheets: [{ name: 'Example sheet', items: [] }] };
const actions = [];
const dispatcher = {
  actionCancelDialog: () => ({ type: 'cancel' }),
  actionSelectDialog: (dlg, props) => ({ type: 'dialog', dlg, props }),
  actionSetDocument: (drawing, name, id, folderId) => ({
    type: 'document',
    drawing,
    name,
    id,
    folderId,
  }),
  actionSetFileData: (name, id, folderId, drawingVersion) => ({
    type: 'file',
    name,
    id,
    folderId,
    drawingVersion,
  }),
};
const read = [];
const analytics = [];
globalThis.window = {
  dispatchEvent: () => true,
  electronAPI: {
    exampleCatalog: async () => catalog,
    readExampleResource: async (resource) => {
      read.push(resource);
      return new TextEncoder().encode(files.get(resource));
    },
  },
};
const examples = loadComponent('src/io/examples.ts', {
  './analytics': { trackFeature: (...event) => analytics.push(event) },
  '../../shared/bundledExamples': validation,
  '../state/dispatcher/AppDispatcher': dispatcher,
  'redux-undo': {
    ActionCreators: { clearHistory: () => ({ type: 'clear-history' }) },
  },
  './boardWorkspaceEvents': { canOpenCircuit: () => true, circuitOpened: 'tinycad:circuit-opened' },
  './dsnCodec': {decodeDrawing: async bytes => { assert.equal(bytes[0], 80); return document; }},
  './ioXml': {
    ioXML: class {
      from_dsn() {
        return document;
      }
    },
  },
  '../util/xmlbuilder': {
    XMLBuilder: class {
      fromText(value) {
        this.text = value;
      }
    },
  },
});
const { ExampleResources, exampleResources, openExample, commitExample } =
  examples;
await exampleResources.catalog();
assert.deepEqual(
  read,
  [],
  'reading the catalog must not read drawings or descriptions',
);
assert.equal(
  await exampleResources.description(parsed.groups[0].examples[0]),
  '# Full description\n\nExample text.',
);
assert.deepEqual(read, [], 'inline Markdown requires no extra file read');
assert.match(
  await exampleResources.description(parsed.groups[0]),
  /Final paragraph\.$/,
);
assert.deepEqual(read, ['notes/group.md']);
const preview = await exampleResources.image('images/group.svg');
assert.ok(preview.url.startsWith('blob:'));
preview.dispose();
const video = await exampleResources.media('videos/first.mp4');
assert.equal((await fetch(video.url)).headers.get('content-type'), 'video/mp4');
assert.equal(await (await fetch(video.url)).text(), 'video fixture');
video.dispose();
await assert.rejects(() => fetch(video.url), 'disposed video URL must be revoked');
await assert.rejects(() => exampleResources.image('videos/first.mp4'), /Invalid/);
await assert.rejects(() => exampleResources.media('videos/unlisted.mp4'), /Unknown/);
assert.ok(
  !read.includes('drawings/first.dsn'),
  'previews must never open the drawing',
);
await assert.rejects(() => exampleResources.read('../private.dsn'), /Unknown/);
await assert.rejects(
  () => exampleResources.drawing('getting-started', 'missing'),
  /Unknown/,
);
const state = {
  altStore: { savedVersion: 0, show_dialogue: 'open_example' },
  docStore: { present: { drawingVersion: 0 } },
};
await openExample('getting-started', 'first')(
  (action) => actions.push(action),
  () => state,
);
assert.deepEqual(
  actions.map((action) => action.type),
  ['cancel', 'document', 'file', 'example/loaded', 'clear-history'],
);
assert.equal(actions[1].drawing, document);
assert.equal(
  actions[1].id,
  null,
  'example source must not become the current file handle',
);
assert.equal(actions[2].drawingVersion, 0, 'opening a copy keeps Save enabled');
assert.equal(actions[2].name, 'first.dsn');
assert.deepEqual(actions[3].item, parsed.groups[0].examples[0], 'The loaded example retains its exact description source');
const openedExample = ['bundled_example_opened', {
  example_group: 'getting-started',
  example_id: 'first',
}];
assert.deepEqual(analytics, [openedExample]);
actions.length = 0;
state.docStore.present.drawingVersion = 9;
await openExample('getting-started', 'first')(
  (action) => actions.push(action),
  () => state,
);
assert.equal(actions.length, 1);
assert.equal(actions[0].dlg, 'unsaved_changes');
assert.equal(actions[0].props.pendingAction.type, 'file-open-example');
assert.deepEqual(analytics, [openedExample]);
const pending = actions[0].props.pendingAction;
actions.length = 0;
commitExample((action) => actions.push(action), pending);
assert.equal(actions[1].id, null);
assert.deepEqual(analytics, [openedExample, openedExample]);

let release;
const cancellation = new AbortController();
const delayed = new ExampleResources({
  catalog: async () => catalog,
  read: () =>
    new Promise((resolve) => {
      release = resolve;
    }),
});
const delayedRead = delayed.read('drawings/first.dsn', cancellation.signal);
await new Promise((resolve) => setImmediate(resolve));
cancellation.abort();
release(new TextEncoder().encode(xml));
await assert.rejects(() => delayedRead, /cancelled/);
let attempts = 0;
const recovery = new ExampleResources({
  catalog: async () => {
    if (++attempts === 1) throw new Error('Unavailable');
    return catalog;
  },
  read: async () => new Uint8Array(),
});
await assert.rejects(() => recovery.catalog(), /Unavailable/);
assert.equal(
  (await recovery.catalog()).groups.length,
  1,
  'catalog failures can be retried',
);
state.altStore.show_dialogue = null;
actions.length = 0;
await openExample('getting-started', 'first')(
  (action) => actions.push(action),
  () => state,
);
assert.equal(
  actions.length,
  0,
  'closing the browser must prevent a late drawing from replacing the document',
);
files.set('drawings/first.dsn', '<NotATinyCADDrawing/>');
await assert.rejects(
  () => exampleResources.drawing('getting-started', 'first'),
  /valid TinyCAD/,
);
files.set('drawings/first.dsn', xml);

// Cancelling the unsaved prompt returns to the selected example.
const React = require('react');
const { UnsavedChangesDialog } = loadComponent(
  'src/components/dialogues/unsavedChangesDlg.tsx',
  {
    react: {
      __esModule: true,
      default: React,
      ...React,
      useState: () => [false, () => {}],
      useEffect: () => {},
    },
    'react-redux': {
      useDispatch: () => (action) => actions.push(action),
      useSelector: (selector) =>
        selector({
          ...state,
          altStore: { ...state.altStore, saveInProgress: false },
        }),
    },
    'react-i18next': { useTranslation: () => ({ t: (key) => key }) },
    '../../state/dispatcher/AppDispatcher': dispatcher,
  },
);
const tree = UnsavedChangesDialog({ pendingAction: pending });
const all = (element) =>
  !element || typeof element !== 'object'
    ? []
    : [
        element,
        ...React.Children.toArray(element.props?.children).flatMap(all),
      ];
const cancel = all(tree).find(
  (element) => element.props.children === 'common.cancel',
);
assert.ok(cancel);
actions.length = 0;
cancel.props.onClick();
assert.equal(actions[0].dlg, 'open_example');
assert.deepEqual(actions[0].props, {
  groupId: 'getting-started',
  exampleId: 'first',
});

const temporary = await mkdtemp(path.join(tmpdir(), 'tinycad-examples-'));
try {
  const source = path.join(temporary, 'source');
  const output = path.join(temporary, 'dist');
  await mkdir(source);
  await writeFile(path.join(source, 'config.json'), JSON.stringify(catalog));
  for (const [resource, content] of files) {
    const file = path.join(source, resource);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  await writeFile(path.join(source, 'not-configured.dsn'), 'unused');
  await packageExamples(source, output);
  assert.match(
    await readFile(path.join(output, 'notes/group.md'), 'utf8'),
    /Final paragraph\.$/,
  );
  await assert.rejects(
    () => readFile(path.join(output, 'not-configured.dsn')),
    /ENOENT/,
  );
  const handlers = new Map();
  const window = { webContents: { mainFrame: {} } };
  registerBundledExamples({
    ipcMain: { handle: (key, handler) => handlers.set(key, handler) },
    getWindow: () => window,
    sources: [{ directory: output }],
  });
  const event = {
    sender: window.webContents,
    senderFrame: window.webContents.mainFrame,
  };
  assert.equal(
    (await handlers.get('bundled-example-catalog')(event)).groups[0].id,
    'getting-started',
  );
  assert.equal(
    new TextDecoder().decode(
      await handlers.get('bundled-example-read')(event, 'drawings/first.dsn'),
    ),
    xml,
  );
  await assert.rejects(
    () => handlers.get('bundled-example-read')(event, '../secret'),
    /Unknown/,
  );
  await assert.rejects(
    () =>
      handlers.get('bundled-example-read')(
        { ...event, senderFrame: {} },
        'drawings/first.dsn',
      ),
    /host main frame/,
  );
  await rm(path.join(source, 'images/group.svg'));
  await assert.rejects(() => packageExamples(source, output), /ENOENT/);
  if (process.platform !== 'win32') {
    const outside = path.join(temporary, 'outside.svg');
    await writeFile(outside, svg);
    await symlink(outside, path.join(source, 'images/group.svg'));
    await assert.rejects(() => packageExamples(source, output), /outside/);
    await rm(path.join(output, 'images/group.svg'));
    await symlink(outside, path.join(output, 'images/group.svg'));
    await assert.rejects(
      () => handlers.get('bundled-example-read')(event, 'images/group.svg'),
      /Invalid/,
    );
  }

  // The normal build includes the tutorial drawings and their full lesson
  // descriptions, using the same resource paths on desktop and in the browser.
  const tutorialsOutput = path.join(temporary, 'tutorials-dist');
  await packageExamples(undefined, tutorialsOutput);
  const bundled = validation.parseExampleCatalog(JSON.parse(
    await readFile(path.join(tutorialsOutput, 'config.json'), 'utf8'),
  ));
  // An unpackaged app must still serve the full catalog while dist is rebuilt.
  const sourceHandlers = new Map();
  registerBundledExamples({
    ipcMain: { handle: (key, handler) => sourceHandlers.set(key, handler) },
    getWindow: () => window,
    sources: repositoryExampleSources(path.join(import.meta.dirname, '../..')),
  });
  assert.deepEqual(await sourceHandlers.get('bundled-example-catalog')(event), bundled);
  for (const group of bundled.groups) {
    const resource = group.examples[0].path;
    assert.deepEqual(
      await sourceHandlers.get('bundled-example-read')(event, resource),
      new Uint8Array(await readFile(path.join(tutorialsOutput, resource))),
    );
  }
  const resources = validation.exampleResourcePaths(bundled);
  const amplifier = bundled.groups.find(group => group.id === 'electronics')
    .examples.find(example => example.id === 'stereo-transistor-amplifier');
  assert.ok(amplifier.project);
  const browser = new ExampleResources({ catalog: async () => bundled }, () => false);
  await assert.rejects(() => browser.entry('electronics', amplifier.id), /Unknown/);
  assert.equal((await browser.entry('electronics', 'amp')).id, 'amp');

  let selection = { canceled: true };
  const installParent = path.join(temporary, 'installed');
  await mkdir(installParent);
  const settings = new Map();
  registerProjectFiles({
    ipcMain: { handle: (key, handler) => handlers.set(key, handler) },
    getWindow: () => window,
    dialog: { showOpenDialog: async () => selection },
    store: { get: (key, fallback) => settings.get(key) ?? fallback, set: (key, value) => settings.set(key, value) },
    documents: temporary,
    exampleSources: [{ directory: tutorialsOutput }],
  });
  const project = (operation, fields) => handlers.get('project-files')(event, { operation, ...fields });
  const install = () => project('install-project-example', { groupId: 'electronics', exampleId: amplifier.id });
  assert.equal(await install(), null);
  assert.deepEqual(await readdir(installParent), []);
  assert.deepEqual(settings.get('recentProjectFolders'), undefined);
  selection = { canceled: false, filePaths: [installParent] };
  const original = await install();
  await writeFile(path.join(original.id, 'README.md'), 'My notes');
  const [first, second] = await Promise.all([install(), install()]);
  assert.equal(original.name, 'Amplifier Example');
  assert.deepEqual([first.name, second.name].sort(), ['Amplifier Example.1', 'Amplifier Example.2']);
  assert.equal(await readFile(path.join(original.id, 'README.md'), 'utf8'), 'My notes');
  assert.deepEqual(first.initialDrawing, { id: path.join(first.id, 'Stereo amplifier.dsn'), name: 'Stereo amplifier.dsn' });
  const filesToCopy = [amplifier.path, ...amplifier.project.files];
  assert.deepEqual((await readdir(first.id)).sort(), filesToCopy.map(file => path.basename(file)).sort());
  for (const file of filesToCopy) {
    assert.deepEqual(await readFile(path.join(first.id, path.basename(file))), await readFile(path.join(tutorialsOutput, file)));
  }
  const child = await project('read-hierarchical-drawing', {
    project: first.id, owner: first.initialDrawing.id, filename: 'Mono amplifier.dsn',
  });
  assert.equal(child.relative, 'Mono amplifier.dsn');
  assert.ok(settings.get('recentProjectFolders').includes(first.id));

  assert.equal((await browser.entry('electronics', 'data-bus')).id, 'data-bus');
  const nibbles = bundled.groups.find(group => group.id === 'electronics').examples
    .find(example => example.id === 'nibbles');
  const processor = await project('install-project-example', {
    groupId: 'electronics', exampleId: nibbles.id,
  });
  assert.equal(processor.initialDrawing.name, 'DataPath.dsn');
  assert.deepEqual(
    (await readdir(processor.id)).sort(),
    [nibbles.path, ...nibbles.project.files].map(file => path.basename(file)).sort(),
  );
  assert.match(await readFile(path.join(processor.id, 'Simulate_CPU.vhd'), 'utf8'), /entity Simulate_CPU is/i);
  const sourceNames = new Set([nibbles.path, ...nibbles.project.files].map(file => path.basename(file)));
  for (const filename of sourceNames) {
    if (filename.endsWith('.dsn')) {
      assert.ok(!sourceNames.has(filename.replace(/\.dsn$/, '.vhd')));
      assert.ok(!sourceNames.has(filename.replace(/\.dsn$/, '.vhdl')));
    }
  }
  assert.deepEqual(JSON.parse(await readFile(path.join(processor.id, '.tcproject'), 'utf8')), {
    vhdlOutputFolder: 'output',
  });

  const tutorialGroups = bundled.groups.filter(group =>
    ['spice-tutorial', 'xspice-tutorial'].includes(group.id));
  // The introductory guide reuses the divider drawing as a separate entry.
  assert.deepEqual(tutorialGroups.map(group => group.examples.length), [22, 7]);
  const repositoryRoot = new URL('../../', import.meta.url);
  for (const resource of resources) {
    if (!resource.startsWith('tutorials/')) continue;
    assert.deepEqual(
      await readFile(path.join(tutorialsOutput, resource)),
      await readFile(new URL(resource, repositoryRoot)),
      `Packaged tutorial resource differs: ${resource}`,
    );
    if (resource.endsWith('.md')) {
      const markdown = await readFile(path.join(tutorialsOutput, resource), 'utf8');
      assert.ok(markdown.includes('Open Example'));
      assert.doesNotMatch(markdown, /\]\(circuits\/[^)]+\.dzn\)/);
      for (const match of markdown.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) {
        assert.ok(validation.resolveExampleResource(match[1], resource, resources),
          `Lesson image is not available in the example browser: ${match[1]}`);
      }
      for (const match of markdown.matchAll(/<video\b[^>]*\bsrc="([^"]+)"/g)) {
        assert.ok(validation.resolveExampleResource(match[1], resource, resources),
          `Lesson video is not available in the example browser: ${match[1]}`);
      }
    }
  }
} finally {
  await rm(temporary, { recursive: true, force: true });
}

console.log(
  'Example checks passed: catalog, Markdown resources, packaging, lazy drawing reads, editable copies, unsaved cancellation, load cancellation, retries, and desktop IPC.',
);

// Compressed simulation examples use the binary drawing codec, without UTF-8
// decoding ZIP bytes. The existing XML path above remains covered separately.
const simulationCatalog={version:1,groups:[{...catalog.groups[0],examples:[{...catalog.groups[0].examples[0],path:'drawings/simulation.dzn'}]}]};
const simulationResources=new ExampleResources({catalog:async()=>simulationCatalog,read:async()=>new Uint8Array([80,75,3,4])});
assert.equal((await simulationResources.drawing('getting-started','first')).document,document);
