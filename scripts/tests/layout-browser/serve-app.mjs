import { packagePdfAssets } from '../../lib/pdf-assets.mjs';
import { Parcel } from '@parcel/core';
import { FSCache } from '@parcel/cache';
import parcelFS from '@parcel/fs';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function serveLayoutApp(fixture = 'layout-browser', targetSystem = 'web', nodeEnv = 'production', { testStartupWelcome = false } = {}) {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  await mkdir(path.join(root, '.tmp'), { recursive: true });
  const directory = await mkdtemp(path.join(root, '.tmp/layout-browser-'));
  let server;
  const close = async () => {
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
    await rm(directory, { recursive: true, force: true });
  };
  try {
    const dist = path.join(directory, 'dist');
    // An explicit target keeps this build separate from a developer's dist and
    // cache, while production optimization exercises Parcel's worker bundling.
    const bundler = new Parcel({
      entries: path.join(root, `scripts/tests/fixtures/${fixture}.html`),
      defaultConfig: '@parcel/config-default',
      mode: 'production',
      env: { TARGET_SYSTEM: targetSystem, NODE_ENV: nodeEnv },
      shouldDisableCache: true,
      cacheDir: path.join(directory, 'cache'),
      // A filesystem cache releases files after each operation. LMDB keeps its
      // database open after run(), preventing temporary-directory cleanup on Windows.
      cache: new FSCache(new parcelFS.NodeFS(), path.join(directory, 'cache')),
      shouldAutoInstall: false,
      logLevel: 'error',
      targets: { layoutTests: {
        context: 'browser', outputFormat: 'esmodule', distDir: dist,
        publicUrl: './', sourceMap: false, optimize: true,
      } },
    });
    const { bundleGraph } = await bundler.run();
    await packagePdfAssets(dist);
    const sourceBundles = new Map();
    for (const bundle of bundleGraph.getBundles()) {
      const file = path.relative(dist, bundle.filePath).split(path.sep).join('/');
      bundle.traverseAssets((asset) => {
        const files = sourceBundles.get(asset.filePath) ?? new Set();
        files.add(file);
        sourceBundles.set(asset.filePath, files);
      });
    }
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
      '.json': 'application/json', '.ttf': 'font/ttf', '.wasm': 'application/wasm' };
    server = createServer(async (request, response) => {
      try {
        const url = new URL(request.url, 'http://localhost');
        const relative = decodeURIComponent(url.pathname).replace(/^\/layout\//, '');
        const filename = path.resolve(dist, relative || `${fixture}.html`);
        if (!filename.startsWith(dist + path.sep)) { response.writeHead(403); response.end(); return; }
        const extension = path.extname(filename);
        response.setHeader('Content-Type', mime[extension] || 'application/octet-stream');
        if (extension === '.html' && !testStartupWelcome) {
          const html = await readFile(filename, 'utf8');
          // Parcel can omit <head> in production output. Set the test preference
          // before the fixture's first script instead.
          response.end(html.replace(/<script\b/i, '<script>localStorage.setItem("tinycad.showWelcomeOnStartup", "false")</script><script'));
        } else {
          response.end(await readFile(filename));
        }
      } catch { response.writeHead(404); response.end(); }
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    return {
      baseURL: `http://127.0.0.1:${server.address().port}/layout/`,
      hasSourceAsset: (relative) => sourceBundles.has(path.join(root, relative)),
      bundlesForSource: (relative) => [...(sourceBundles.get(path.join(root, relative)) ?? [])],
      close,
    };
  } catch (error) { await close(); throw error; }
}
