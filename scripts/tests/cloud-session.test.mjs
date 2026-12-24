import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadComponent } from './load-component.mjs';
import * as projectFiles from '../../shared/projectFiles.js';

const originalTarget = process.env.TARGET_SYSTEM;
const originalWindow = globalThis.window;
const originalFetch = globalThis.fetch;
const account = { id: 'test-account', name: 'Test User' };

function setup(target = 'web', session = { account, installation: false }, dialog) {
  process.env.TARGET_SYSTEM = target;
  globalThis.window = { location: { origin: 'https://localhost:1234' } };
  const disconnected = [];
  const calls = [];
  const events = [];
  globalThis.fetch = async (url, options) => {
    calls.push([url.href, options]);
    return new Response(session ? JSON.stringify(session) : '', { status: session ? 200 : 401 });
  };
  const module = loadComponent('src/io/cloud/cloudSession.tsx', {
    '../../i18n': { t: key => key },
    './cloudActivity': { withCloudActivity: async task => task() },
    '../workspace/browserWorkspace': { showWorkspaceDialog: dialog ?? (async () => undefined) },
    '../google/driveConnection': { disconnectGoogleDrive: async () => { disconnected.push('google'); } },
    './storageProvider': { disconnectStorage: async provider => { disconnected.push(provider); } },
    '../analytics': { trackFeature: (...event) => events.push(event) },
  });
  return { ...module, disconnected, calls, events };
}

try {
  await test('Dropbox keeps projects and drawings separate for accounts sharing an email', async (t) => {
    const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const saved = new Map();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) },
    });
    t.after(() => {
      if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
      else delete globalThis.localStorage;
    });
    const session = { account: { id: 'dbid:A', email: 'shared@example.com' } };
    const cloud = setup('web', session);
    const fetchSession = globalThis.fetch;
    const requests = [];
    globalThis.fetch = async (url, options) => {
      if (url.pathname.endsWith('/session')) return fetchSession(url, options);
      const id = options.headers.get('X-TinyCAD-Dropbox-Account');
      requests.push([url.pathname, id]);
      if (id !== session.account.id) return new Response(null, { status: 401 });
      if (url.pathname.endsWith('/disconnect')) return new Response(null, { status: 204 });
      // Both accounts contain the same folder, so a leaked history would resolve.
      return Response.json({
        entries: [{ '.tag': 'folder', name: 'Circuit', path_display: '/Circuit' }],
        has_more: false,
      });
    };
    window.dispatchEvent = () => {};
    const drive = loadComponent('src/io/google/driveWorkspace.ts', {
      '../../../shared/projectFiles': projectFiles,
    });
    const remote = loadComponent('src/io/cloud/remoteWorkspace.ts', {
      '../google/driveWorkspace': drive,
      '../workspace/workspacePaths': loadComponent('src/io/workspace/workspacePaths.ts', {}),
      './cloudSession': cloud,
      '../../i18n': { t: key => key },
    });
    const storage = loadComponent('src/io/cloud/storageProvider.ts', {
      './cloudSession': cloud, './remoteWorkspace': remote,
      '../../i18n': { t: key => key },
    });
    const drawings = loadComponent('src/io/recentBrowserDrawings.ts', {
      './cloud/storageProvider': storage,
      '../state/dispatcher/AppDispatcher': { actionMenuSetRecentFileList: files => files },
    });
    const recent = { operation: 'recent-project-folders' };
    const first = await storage.connectStorage('dropbox');
    await first.request({ operation: 'open-recent-project-folder', id: '/Circuit' });
    const drawing = { id: 'dropbox:/Circuit/Main.dsn', name: 'Main.dsn' };
    drawings.rememberBrowserDrawing(drawing)(() => {});

    session.account = { ...session.account, id: 'dbid:B' };
    await assert.rejects(storage.connectStorage('dropbox'), /cloudStorage.sessionExpired/);
    assert.equal(storage.connectedStorage('dropbox'), first);
    await storage.disconnectStorage('dropbox');
    assert.deepEqual(requests.at(-1), ['/api/cloud-storage/dropbox/disconnect', 'dbid:A']);
    assert.equal(storage.connectedStorage('dropbox'), undefined);
    const second = await storage.connectStorage('dropbox');
    assert.notEqual(second, first);
    await assert.rejects(first.download('/Circuit/Main.dsn'), /cloudStorage.sessionExpired/);
    await assert.rejects(first.upload({ id: '/Circuit/Main.dsn', data: new Uint8Array() }), /cloudStorage.sessionExpired/);
    assert.deepEqual(requests.slice(-2), [
      ['/api/cloud-storage/dropbox/files/files/download', 'dbid:A'],
      ['/api/cloud-storage/dropbox/files/files/upload', 'dbid:A'],
    ]);
    assert.deepEqual(await second.request(recent), []);
    drawings.publishRecentBrowserDrawings(files => assert.deepEqual(files, []));

    await storage.disconnectStorage('dropbox');
    session.account = { id: 'dbid:A', email: 'changed@example.com' };
    const restored = await storage.connectStorage('dropbox');
    assert.deepEqual(await restored.request(recent), [{ id: '/Circuit', name: 'Circuit' }]);
    drawings.publishRecentBrowserDrawings(files => assert.deepEqual(files, [drawing]));
  });

  for (const provider of ['google', 'onedrive', 'dropbox']) {
    await test(`connecting ${provider} disconnects the other two providers`, async () => {
      const cloud = setup();
      assert.deepEqual(await cloud.connectCloud(provider), { account, installation: false });
      assert.deepEqual(cloud.disconnected, ['google', 'onedrive', 'dropbox'].filter(other => other !== provider));
    });
  }
  await test('canceling a new connection preserves the existing provider', async () => {
    const cloud = setup('web', null);
    assert.equal(await cloud.connectCloud('dropbox'), undefined);
    assert.deepEqual(cloud.disconnected, []);
  });
  await test('cloud usage records each provider once after a successful file request', async () => {
    const cloud = setup();
    await cloud.cloudSession('google');
    assert.deepEqual(cloud.events, []);
    globalThis.fetch = async () => new Response(null, { status: 401 });
    await cloud.cloudFileFetch('google', 'drive/v3/files');
    assert.deepEqual(cloud.events, []);

    globalThis.fetch = async () => new Response('{}');
    await cloud.googleFileFetch('https://www.googleapis.com/drive/v3/files');
    await cloud.cloudFileFetch('google', 'drive/v3/files');
    await cloud.cloudFileFetch('onedrive', 'me/drive/root');
    await assert.rejects(cloud.cloudFileFetch('dropbox', 'files/list_folder'), /connectionFailed/);
    await cloud.cloudFileFetch('dropbox', 'files/list_folder', {}, 'dbid:A');
    assert.deepEqual(cloud.events, ['google', 'onedrive', 'dropbox'].map((provider) =>
      ['cloud_provider_used', { cloud_provider: provider }],
    ));
  });
  await test('a failed sign-in leaves the current connection intact', async () => {
    const cloud = setup('web', null, async () => { throw new Error('Sign-in failed'); });
    await assert.rejects(cloud.connectCloud('onedrive'), /Sign-in failed/);
    assert.deepEqual(cloud.disconnected, []);
  });
  await test('overlapping sign-ins cannot activate two different providers', async () => {
    let finish;
    const cloud = setup('web', null, () => new Promise(resolve => { finish = resolve; }));
    const first = cloud.connectCloud('dropbox');
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(cloud.connectCloud('dropbox'), first);
    await assert.rejects(cloud.connectCloud('onedrive'));
    finish({ account, installation: false });
    await first;
    assert.deepEqual(cloud.disconnected, ['google', 'onedrive']);
  });
  for (const target of ['electron', 'workspace']) {
    await test(`${target} cannot start, restore, or use a cloud connection`, async () => {
      const cloud = setup(target);
      assert.equal(await cloud.connectCloud('google'), undefined);
      assert.equal(await cloud.cloudSession('dropbox'), undefined);
      await assert.rejects(cloud.cloudFileFetch('onedrive', 'me/drive/root'));
      assert.deepEqual(cloud.calls, []);
      assert.deepEqual(cloud.disconnected, []);
    });
  }
  for (const target of ['electron', 'workspace']) {
    await test(`${target} initializes its filesystem manager without restoring providers`, async () => {
      process.env.TARGET_SYSTEM = target;
      globalThis.window = { location: { search: '' } };
      const initialized = [];
      class ElectronFiles { async initialize() { initialized.push('electron-files'); } }
      class WorkspaceFiles { async initialize() { initialized.push('workspace-files'); } }
      const unexpectedCloud = () => { throw new Error('Cloud integration reached a non-web build'); };
      const files = loadComponent('src/io/files.tsx', {
        './electron/electronUserManager': { ElectronUserManager: ElectronFiles },
        './workspace/workspaceFiles': { ServerUserManager: WorkspaceFiles },
        './projects': { browserProjectHost: target === 'workspace', supportsProjects: true },
        './recentBrowserDrawings': { publishRecentBrowserDrawings() {} },
        './welcomePreferences': { showWelcomeOnStartup: () => false },
        './cloud/cloudPreferences': { rememberedCloudProviders: unexpectedCloud },
        './cloud/storageProvider': { restoreStorage: unexpectedCloud },
        './google/driveConnection': { restoreGoogleDrive: unexpectedCloud },
      });
      await files.initialise()(() => {}, () => ({ altStore: {}, docStore: {} }));
      assert.deepEqual(initialized, [target + '-files']);
      assert.ok(files.userManager instanceof (target === 'electron' ? ElectronFiles : WorkspaceFiles));
    });
  }
  await test('project refreshes do not connect a provider or follow paths from another provider', async () => {
    process.env.TARGET_SYSTEM = 'web';
    const connections = [];
    const reads = [];
    const storage = loadComponent('src/io/cloud/storageProvider.ts', {});
    const { projectRequest } = loadComponent('src/io/projects.ts', {
      './cloud/cloudActivity': { withCloudActivity: async task => task() },
      './cloud/storageProvider': {
        ...storage,
        connectStorage: async provider => { connections.push(provider); },
      },
      './google/driveConnection': {
        connectedDrive: () => ({ workspace: { request: async input => { reads.push(input); } } }),
        connectGoogleDrive: async () => { connections.push('google'); },
      },
      '../i18n': { t: key => key },
    });
    const linkedDrawing = { operation: 'read-hierarchical-drawing', project: '/Drive project', filename: 'child.dsn' };
    await projectRequest(linkedDrawing);
    await assert.rejects(
      projectRequest({ ...linkedDrawing, filename: 'dropbox:/Old project/child.dsn' }),
      /browserStorage.fileUnavailable/,
    );
    await assert.rejects(
      projectRequest({ operation: 'list', folder: 'dropbox:/Old project', tree: true }),
      /cloudStorage.sessionExpired/,
    );
    assert.deepEqual(reads, [linkedDrawing]);
    assert.deepEqual(connections, []);
  });
  for (const provider of ['google', 'dropbox', 'onedrive']) {
    await test(`VHDL export uses the configured ${provider} project output folder`, async () => {
      process.env.TARGET_SYSTEM = 'web';
      const storage = loadComponent('src/io/cloud/storageProvider.ts', {});
      const project = provider === 'google' ? '/Circuit' : storage.storagePath(provider, '/Circuit');
      const folderName = provider === 'google' ? 'output' : 'Generated';
      const folder = '/Circuit/' + folderName;
      const marker = '/Circuit/.tcproject';
      const filename = 'Main.vhdl';
      const id = folder + '/' + filename;
      const version = 'original-revision';
      const contents = 'entity Main is end Main;';
      const writes = [];
      let generated = 0;
      let folderExists = false;
      let written = false;
      let allowReplace = false;
      let configured = provider === 'google' ? {} : { vhdlOutputFolder: folderName };
      globalThis.window = { dispatchEvent() {}, confirm: () => allowReplace };
      const workspace = {
        async request(input) {
          switch (input.operation) {
            case 'list':
              if (input.folder === '/Circuit') return [
                { id: marker, name: '.tcproject', folder: false },
                ...(folderExists ? [{ id: folder, name: folderName, folder: true }] : []),
              ];
              assert.equal(input.folder, folder);
              return written ? [{ id, name: filename, folder: false }] : [];
            case 'read':
              assert.equal(input.id, marker);
              return { data: projectFiles.encodeProjectSettings(configured) };
            case 'mkdir':
              assert.equal(input.folder, '/Circuit');
              assert.equal(input.name, folderName);
              assert.equal(folderExists, false);
              folderExists = true;
              return { id: folder, name: folderName };
            case 'fingerprint':
              assert.equal(input.id, id);
              return version;
            case 'write':
              writes.push(input);
              written = true;
              return { id, name: filename, version };
            default:
              assert.fail(`Unexpected operation ${input.operation}`);
          }
        },
      };
      const projects = loadComponent('src/io/projects.ts', {
        './cloud/cloudActivity': { withCloudActivity: task => task() },
        './cloud/storageProvider': {
          ...storage,
          connectedStorage: value => {
            assert.equal(value, provider);
            return workspace;
          },
        },
        './google/driveConnection': {
          connectedDrive: () => {
            assert.equal(provider, 'google');
            return { workspace };
          },
        },
      });
      const vhdl = loadComponent('src/io/projectVhdl.ts', {
        './projects': projects,
        '../i18n': { t: key => key },
        '../../shared/projectFiles': projectFiles,
        './projectStorage': { projectFilesChanged: 'project-files-changed' },
      });
      const { saveNetlist } = loadComponent('src/io/files.tsx', {
        './projects': { ...projects, readCurrentHierarchy: async () => ({}) },
        './projectVhdl': vhdl,
        './designExports': {
          designExportSource: () => ({ project, drawingId: project + '/Logic/Main.dsn', name: 'Main.dsn' }),
        },
        '../web-worker/worker': { wkrGenerateNetlist: async () => ({}) },
        './netlists/netlistFiles': { netlistContents: () => { generated++; return contents; } },
      });
      const state = {
        schematicTabs: { projectRoot: project },
        docStore: { present: { drawing: {} } },
      };
      const save = () => saveNetlist('VHDL', false)(() => {}, () => state);
      assert.equal(await save(), true);
      assert.equal(await save(), false);
      assert.equal(generated, 1);
      allowReplace = true;
      assert.equal(await save(), true);
      const expected = {
        operation: 'write',
        folder,
        name: filename,
        data: new TextEncoder().encode(contents),
        mediaType: 'text/plain',
      };
      assert.deepEqual(writes, [
        { ...expected, id: undefined, version: undefined },
        { ...expected, id, version },
      ]);
      configured = { vhdlOutputFolder: '../Outside' };
      await assert.rejects(vhdl.saveProjectVhdl(project, 'Main.dsn', () => contents, () => true), /vhdlOutputFolder/);
      assert.equal(writes.length, 2);
    });
  }
  await test('overlapping operations keep activity visible until both settle, including errors', async () => {
    process.env.TARGET_SYSTEM = 'web';
    const activity = loadComponent('src/io/cloud/cloudActivity.ts', {});
    let finishFirst, finishSecond;
    const first = activity.withCloudActivity(() => new Promise(resolve => { finishFirst = resolve; }));
    const second = activity.withCloudActivity(() => new Promise((_, reject) => { finishSecond = reject; }));
    assert.equal(activity.cloudActivityPending(), true);
    finishFirst();
    await first;
    assert.equal(activity.cloudActivityPending(), true);
    finishSecond(new Error('Network failed'));
    await assert.rejects(second, /Network failed/);
    assert.equal(activity.cloudActivityPending(), false);
  });
} finally {
  if (originalTarget === undefined) delete process.env.TARGET_SYSTEM;
  else process.env.TARGET_SYSTEM = originalTarget;
  globalThis.window = originalWindow;
  globalThis.fetch = originalFetch;
}
