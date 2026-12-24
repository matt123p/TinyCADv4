import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadComponent } from './load-component.mjs';

const membership = loadComponent('src/io/workspace/projectMembership.ts', {});
test('project membership includes subfolders but excludes sibling prefixes, other providers, and traversal', () => {
  for (const [root, id, inside] of [
    ['/project', '/project/sub/drawing.dsn', true],
    ['/project', '/project-other/drawing.dsn', false],
    ['/project', '/project/../outside.dsn', false],
    ['onedrive:/project', 'onedrive:/project/drawing.dsn', true],
    ['onedrive:/project', 'dropbox:/project/drawing.dsn', false],
    ['C:\\Project', 'C:\\Project\\Sub\\drawing.dsn', true],
    ['C:\\Project', 'C:\\Project-other\\drawing.dsn', false],
  ]) assert.equal(membership.isFileInProject(root, id), inside, id);
});

for (const target of ['web', 'workspace']) {
  for (const recent of [false, true]) {
    for (const inside of [false, true]) {
      test(`${target} ${recent ? 'Open Recent' : 'Open'} ${inside ? 'keeps an inside drawing in the project' : 'opens an outside drawing in a new window'}`, async () => {
        const originalTarget = process.env.TARGET_SYSTEM;
        const originalWindow = globalThis.window;
        const originalCustomEvent = globalThis.CustomEvent;
        process.env.TARGET_SYSTEM = target;
        const id = inside ? '/project/sub/drawing.dsn' : '/elsewhere/drawing.dsn';
        const selected = { id, name: 'drawing.dsn', folder: path.posix.dirname(id) };
        const launched = [], events = [], actions = [];
        globalThis.CustomEvent = class { constructor(type, init) { this.type = type; Object.assign(this, init); } };
        globalThis.window = { dispatchEvent(event) { events.push(event); return false; } };
        const files = loadComponent('src/io/workspace/workspaceFiles.ts', {
          '../../i18n': { t: key => key },
          './projectMembership': membership,
          './workspacePaths': { workspaceParent: path.posix.dirname },
          './browserWorkspace': { pickWorkspace: async options => {
            assert.equal(options.boundary, undefined);
            return selected;
          } },
          '../cloud/storageProvider': { providerOf: () => undefined },
          '../projectStorage': { openProjectDrawing: 'open-project-drawing' },
          '../../util/navigation': { openCurrentAppUrl: params => launched.push(Object.fromEntries(params)) },
          '../projects': { readProjectDrawing() { throw new Error('Must not replace the current project drawing'); } },
        });
        try {
          await files.openWorkspaceFile(action => actions.push(action), recent ? selected : undefined, true, '/project');
          assert.deepEqual(actions, []);
          assert.deepEqual(launched, inside ? [] : [{ file: id }]);
          assert.equal(events.length, inside ? 1 : 0);
        } finally {
          if (originalTarget === undefined) delete process.env.TARGET_SYSTEM; else process.env.TARGET_SYSTEM = originalTarget;
          globalThis.window = originalWindow;
          globalThis.CustomEvent = originalCustomEvent;
        }
      });
    }
  }
}

test('the File menu keeps Open available during a project in every build', () => {
  const originalTarget = process.env.TARGET_SYSTEM;
  const wrapper = ({ children }) => React.createElement('span', null, children);
  try {
    for (const [target, nativeFiles] of [['web', true], ['web', false], ['workspace', true], ['electron', true]]) {
      process.env.TARGET_SYSTEM = target;
      const { WorkspaceFileItems } = loadComponent('src/components/toolbar/workspaceMenus.tsx', {
        'react-i18next': { useTranslation: () => ({ t: key => key }) },
        'react-redux': { useSelector: () => '/project', useStore: () => ({ dispatch() {}, getState() {} }) },
        '@fluentui/react-components': Object.fromEntries(['Menu', 'MenuItem', 'MenuList', 'MenuPopover', 'MenuTrigger'].map(name => [name, wrapper])),
        '../../io/useRecentProjects': { useRecentProjects: () => [] },
        '../../io/filesystem/filesystemUserManager': { supportsLocalFileAccess: () => nativeFiles },
      });
      const html = renderToStaticMarkup(React.createElement(WorkspaceFileItems));
      const openLabel = target === 'web' ? 'browserStorage.openFile' : 'examples.openFile';
      assert.equal(html.split(openLabel).length - 1, 1, target);
      assert.equal(html.includes('browserStorage.openCloudFile'), target === 'web' && nativeFiles, target);
      assert.ok(!html.includes('browserStorage.localFile'), target);
    }
  } finally {
    if (originalTarget === undefined) delete process.env.TARGET_SYSTEM; else process.env.TARGET_SYSTEM = originalTarget;
  }
});

test('Open Recent preserves a dirty project and does not dispatch a close-project event', () => {
  const originalWindow = globalThis.window;
  globalThis.window = { dispatchEvent() { throw new Error('Do not close the project'); } };
  const { openRecentDrawing } = loadComponent('src/io/files.tsx', {});
  const actions = [];
  try {
    openRecentDrawing({ id: '/outside.dsn', name: 'outside.dsn' })(action => actions.push(action), () => ({
      schematicTabs: { projectRoot: '/project', enabled: true }, altStore: { savedVersion: 1 },
      docStore: { present: { drawingVersion: 2 } },
    }));
    assert.equal(actions.length, 1);
    assert.equal(typeof actions[0], 'function');
  } finally { globalThis.window = originalWindow; }
});

test('Electron routes picker/recent files outside the real project path to a new window, including symlinks', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'tinycad-open-routing-'));
  const root = path.join(directory, 'project');
  await fs.mkdir(root);
  const inside = path.join(root, 'inside.dsn'), outside = path.join(directory, 'outside.dsn');
  await fs.writeFile(inside, '<TinyCADSheets/>');
  await fs.writeFile(outside, '<TinyCADSheets/>');
  await fs.symlink(outside, path.join(root, 'linked.dsn'));
  let chosen = outside;
  globalThis.projectOpenDialog = { showOpenDialog: async () => ({ canceled: false, filePaths: [chosen] }) };
  try {
    const bundle = await build({ entryPoints: ['electron/io.js'], bundle: true, platform: 'node', format: 'esm', write: false,
      plugins: [{ name: 'native-services', setup(builder) {
        builder.onResolve({ filter: /^(electron|electron-store)$/ }, args => ({ path: args.path, namespace: 'mock' }));
        builder.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: args.path === 'electron'
          ? 'export const dialog = globalThis.projectOpenDialog;'
          : 'export default class Store { get(){return [];} set(){} }' }));
      } }],
    });
    const io = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
    const launched = [], loaded = [];
    const window = { webContents: { send(channel, file) { if (channel === 'file-loaded') loaded.push(file); } } };
    io.loadFile(window, { id: outside }, false, file => launched.push(file), undefined, true, root);
    io.loadFile(window, { id: path.join(root, 'linked.dsn') }, false, file => launched.push(file), undefined, true, root);
    io.loadFile(window, undefined, false, file => launched.push(file), undefined, true, root);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(launched, [outside, path.join(root, 'linked.dsn'), outside]);
    assert.equal(loaded.length, 0);
    io.loadFile(window, { id: inside }, false, file => launched.push(file), undefined, true, root);
    for (let attempt = 0; attempt < 50 && !loaded.length; attempt++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(loaded[0].id, inside);
    assert.equal(launched.length, 3);
  } finally { delete globalThis.projectOpenDialog; await fs.rm(directory, { recursive: true, force: true }); }
});
