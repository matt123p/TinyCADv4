import { spawn } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { packageExamples } from './package-examples.mjs';
import { packageLibraries } from './package-libraries.mjs';

const require = createRequire(import.meta.url);
const parcelManifest = require.resolve('parcel/package.json');
const parcel = path.join(path.dirname(parcelManifest), require(parcelManifest).bin);

const targets = {
  ga: { system: 'google', entry: 'index-ga' },
  fs: { system: 'filesystem', entry: 'index-fs' },
  electron: { system: 'electron', entry: 'index-electron' },
  workspace: {
    system: 'workspace',
    entry: 'index-fs',
    directory: 'build/workspace-web',
    devDirectory: 'build/workspace-dev',
  },
};

const [mode, target, ...extraArgs] = process.argv.slice(2);
if (
  !['start', 'build'].includes(mode) ||
  !Object.hasOwn(targets, target) ||
  (mode === 'build' && extraArgs.length)
) {
  throw new Error('Usage: node scripts/renderer.mjs <start|build> <ga|fs|electron|workspace>');
}

const { system, entry, directory: output, devDirectory } = targets[target];
const building = mode === 'build';
const directory = (building ? output : devDirectory) ?? 'dist';
const desktop = target === 'electron';
const cache = path.join('.parcel-cache', (building ? 'build-' : 'dev-') + system);

function run(script, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], {
      env,
      stdio: 'inherit',
      windowsHide: true,
    });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(script)} exited with ${signal ?? code}`));
    });
  });
}

async function packageAssets() {
  await packageLibraries(undefined, path.resolve(directory, 'bundled-libraries'));
  await packageExamples(undefined, path.resolve(directory, 'bundled-examples'));
}

if (building) {
  const options = { recursive: true, force: true, maxRetries: 3 };
  await rm(directory, options);
  await rm(cache, options);
} else {
  await packageAssets();
}

const parcelArgs = [
  ...(building ? ['build'] : []),
  entry + '.html',
  '--cache-dir', cache,
  '--dist-dir', directory,
];
if (building) {
  parcelArgs.push('--public-url', './');
  if (target !== 'workspace') parcelArgs.push('--no-cache');
  if (desktop || target === 'workspace') parcelArgs.push('--no-source-maps');
}
await run(parcel, [...parcelArgs, ...extraArgs], { ...process.env, TARGET_SYSTEM: system });

if (building) {
  if (desktop) {
    await run('scripts/check-electron-build.mjs', [directory]);
  } else {
    await run('scripts/finalize-pages-build.mjs', [entry, directory]);
    await run('scripts/copy-engine-assets.mjs', [directory]);
  }
  await packageAssets();
}
