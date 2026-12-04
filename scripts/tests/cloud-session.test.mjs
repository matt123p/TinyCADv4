import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadComponent } from './load-component.mjs';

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
    await cloud.cloudFileFetch('dropbox', 'files/list_folder');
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
    await test(`VHDL export writes to the active ${provider} project subfolder`, async () => {
      process.env.TARGET_SYSTEM = 'web';
      globalThis.window = { dispatchEvent() {} };
      const storage = loadComponent('src/io/cloud/storageProvider.ts', {});
      const project = provider === 'google' ? '/Circuit' : storage.storagePath(provider, '/Circuit');
      const folder = project + '/Logic';
      const owner = folder + '/Main.dsn';
      const name = 'Circuit.VHD';
      const version = 'original-revision';
      const contents = 'entity Circuit is end Circuit;';
      const storageRequests = [];
      const workspace = {
        async request(input) {
          storageRequests.push(input);
          return { id: input.id, name: input.name, version: 'new-revision' };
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
        './workspace/browserWorkspace': {
          async browserProjectSelection(input, selectedProvider) {
            assert.equal(selectedProvider, provider);
            assert.deepEqual(input, {
              operation: 'choose-vhdl-save', project, owner, name: 'Main.vhdl',
            });
            return { id: folder + '/' + name, folder, name, version };
          },
        },
      });
      const { saveNetlist } = loadComponent('src/io/files.tsx', {
        './projects': {
          ...projects,
          readCurrentHierarchy: async () => ({}),
        },
        './designExports': {
          designExportSource: () => ({ project, drawingId: owner, name: 'Main.dsn' }),
        },
        '../../shared/designExports': { vhdlExtension: '.vhdl' },
        '../web-worker/worker': { wkrGenerateNetlist: async () => ({}) },
        './netlists/netlistFiles': { netlistContents: () => contents },
      });
      const state = {
        schematicTabs: { projectRoot: project },
        docStore: { present: { drawing: {} } },
      };
      assert.equal(await saveNetlist('VHDL', true)(() => {}, () => state), true);
      assert.deepEqual(storageRequests, [{
        operation: 'write',
        id: '/Circuit/Logic/' + name,
        folder: '/Circuit/Logic',
        name,
        version,
        data: new TextEncoder().encode(contents),
        mediaType: 'text/plain',
      }]);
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
