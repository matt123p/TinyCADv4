import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { registerProjectFiles } from '../../electron/projectFiles.js';
import * as projectFiles from '../../shared/projectFiles.js';
import { loadComponent } from './load-component.mjs';
import { runRegression } from './run-regression.mjs';

const example = path.resolve('bundled-examples/projects/nibbles');
const fixtures = path.resolve('scripts/tests/fixtures/vhdl');

function ghdl(cwd, ...args) {
  const executable = process.env.GHDL || 'ghdl';
  try {
    return execFileSync(executable, args, { cwd, encoding: 'utf8', stdio: 'pipe', timeout: 30_000 });
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error('Install GHDL or set GHDL to its executable path to run the VHDL suite.', { cause: error });
    }
    throw new Error(
      `${executable} ${args.join(' ')} failed\n${error.stdout ?? ''}${error.stderr ?? ''}`,
      { cause: error },
    );
  }
}

function simulate(cwd, entity, stopTime) {
  const output = ghdl(cwd, '--elab-run', '--std=08', '-Werror', entity, '--assert-level=error', `--stop-time=${stopTime}`);
  assert.match(output, /simulation finished @/, output);
}

async function tempDirectory(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'tinycad-vhdl-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return realpath(directory);
}

async function localProject(t, project) {
  let handle;
  const senderFrame = {};
  const sender = { mainFrame: senderFrame };
  registerProjectFiles({
    ipcMain: { handle: (_, callback) => { handle = callback; } },
    getWindow: () => ({ webContents: sender }),
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [project] }) },
    store: { get: (_, fallback) => fallback, set: () => {} },
    documents: project,
  });
  const request = (payload) => handle({ sender, senderFrame }, payload);
  await request({ operation: 'choose-project-folder' });

  const previousWindow = globalThis.window;
  const events = [];
  globalThis.window = { confirm: () => false, dispatchEvent: (event) => events.push(event) };
  t.after(() => { globalThis.window = previousWindow; });
  const { saveProjectVhdl } = loadComponent('src/io/projectVhdl.ts', {
    '../i18n': { t: (key) => key },
    './projects': { projectRequest: request },
    '../../shared/projectFiles': projectFiles,
    './projectStorage': { projectFilesChanged: 'project-files-changed' },
  });
  return { saveProjectVhdl, events };
}

test('VHDL exports all Nibbles schematics, links every design, and simulates the CPU and adder', async (t) => {
  const project = await tempDirectory(t);
  const { saveProjectVhdl, events } = await localProject(t, project);
  const outputFolder = 'Generated HDL';
  await writeFile(path.join(project, 'Nibbles.tcproject'), JSON.stringify({ vhdlOutputFolder: outputFolder }));
  const drawings = (await readdir(example)).filter((name) => name.endsWith('.dsn')).sort();
  assert.equal(drawings.length, 14);
  const artifacts = path.join(project, 'generated.json');
  await runRegression(`
    import { readFileSync, writeFileSync } from 'node:fs';
    import path from 'node:path';
    import { readSchematic, schematicVhdl } from './scripts/tests/fixtures/vhdl/generate.ts';

    const directory = ${JSON.stringify(example)};
    const filenames = ${JSON.stringify(drawings)};
    const result = filenames.map((name) => [
      name, schematicVhdl(name, readSchematic(readFileSync(path.join(directory, name), 'utf8'))),
    ]);
    writeFileSync(${JSON.stringify(artifacts)}, JSON.stringify(result));
  `);

  const generated = JSON.parse(await readFile(artifacts, 'utf8'));
  const output = path.join(project, outputFolder);
  const files = [];
  for (const [drawing, vhdl] of generated) {
    const filename = drawing.replace(/\.dsn$/, '.vhdl');
    assert.match(vhdl, /\r\n/, drawing);
    assert.doesNotMatch(vhdl, /(?<!\r)\n/, drawing);
    assert.doesNotMatch(vhdl, /ERROR:/, drawing);
    assert.equal(await saveProjectVhdl(project, drawing, () => vhdl, () => true), true);
    const file = path.join(output, filename);
    assert.equal(await readFile(file, 'utf8'), vhdl);
    files.push(file);
  }
  assert.deepEqual((await readdir(output)).sort(), files.map((file) => path.basename(file)).sort());
  assert.equal(events.length, drawings.length);

  const support = (await readdir(example)).filter((name) => name.endsWith('.vhd')).sort();
  ghdl(project, '-a', '--std=08', ...support.map((name) => path.join(example, name)), ...files);
  // Treat unbound components as errors, including components outside the CPU's hierarchy.
  for (const [drawing] of generated) {
    ghdl(project, '--elab-run', '--std=08', '-Werror', drawing.slice(0, -4), '--no-run');
  }
  const bench = path.join(fixtures, 'nibbles-check.vhd');
  ghdl(project, '-a', '--std=08', bench);
  simulate(project, 'nibbles_check', '60us');
});

test('VHDL generator handles pin, net, naming and bus options and rejects invalid wiring', async (t) => {
  const directory = await tempDirectory(t);
  await runRegression(`
    import { writeGeneratorCases } from './scripts/tests/fixtures/vhdl/generator-cases.ts';
    writeGeneratorCases(${JSON.stringify(directory)});
  `);
  ghdl(directory, '-a', '--std=08',
    path.join(fixtures, 'generator-components.vhd'),
    'Wiring.vhdl', 'Empty.vhdl', 'select.vhdl',
    path.join(fixtures, 'generator-check.vhd'),
  );
  simulate(directory, 'generator_check', '100ns');
});

test('VHDL links and simulates two independent instances of the same schematic', async (t) => {
  const directory = await tempDirectory(t);
  await runRegression(`
    import { writeHierarchyCase } from './scripts/tests/fixtures/vhdl/hierarchy.ts';
    module.exports = writeHierarchyCase(${JSON.stringify(directory)}, ${JSON.stringify(example)});
  `);
  ghdl(directory, '-a', '--std=08',
    path.join(example, 'BUF.vhd'), 'Linked.vhdl', path.join(fixtures, 'hierarchy-check.vhd'),
  );
  simulate(directory, 'hierarchy_check', '100ns');
});

test('VHDL export validates project settings and rejects path and file collisions', async (t) => {
  const project = await tempDirectory(t);
  const { saveProjectVhdl, events } = await localProject(t, project);
  const settings = path.join(project, 'Settings.tcproject');
  const save = () => saveProjectVhdl(project, 'Circuit.dzn', () => 'generated', () => true);

  for (const value of [null, [], 42, '', '..', '../outside', 'nested/path', 'nested\\path', '.git']) {
    await writeFile(settings, JSON.stringify({ vhdlOutputFolder: value }));
    await assert.rejects(save, /vhdlOutputFolder/, JSON.stringify(value));
  }
  await writeFile(settings, '[]');
  await assert.rejects(save, /JSON object/);
  await writeFile(settings, '{');
  await assert.rejects(save, SyntaxError);
  await writeFile(settings, ' '.repeat(projectFiles.MAX_PROJECT_SETTINGS_BYTES + 1));
  await assert.rejects(save, /projectFileTooLarge/);
  await writeFile(settings, '{}');
  const duplicate = path.join(project, 'Other.tcproject');
  await writeFile(duplicate, '{}');
  await assert.rejects(save, /oneProjectSettingsFile/);
  await rm(duplicate);
  assert.deepEqual(await readdir(project), ['Settings.tcproject']);

  const output = path.join(project, 'output');
  await writeFile(output, 'existing file');
  await assert.rejects(save, /nameTaken/);
  assert.equal(await readFile(output, 'utf8'), 'existing file');
  await rm(output);
  assert.equal(await save(), true);
  assert.equal(await readFile(path.join(output, 'Circuit.vhdl'), 'utf8'), 'generated');
  await rm(path.join(output, 'Circuit.vhdl'));
  await mkdir(path.join(output, 'Circuit.vhdl'));
  await assert.rejects(save, /nameTaken/);
  assert.equal(events.length, 1);
});

test('VHDL export guards replacement and preserves files after cancellation, generator errors, or concurrent edits', async (t) => {
  const project = await tempDirectory(t);
  const { saveProjectVhdl, events } = await localProject(t, project);
  const file = path.join(project, 'output', 'Main.vhdl');
  let current = true;
  let generated = 0;
  const save = (generate = () => 'first') => saveProjectVhdl(project, 'Main.dsn', async () => {
    generated++;
    return generate();
  }, () => current);

  current = false;
  assert.equal(await save(), false);
  assert.equal(generated, 0);
  assert.deepEqual(await readdir(project), []);
  current = true;
  assert.equal(await save(), true);
  assert.equal(await save(), false);
  assert.equal(generated, 1);

  window.confirm = () => true;
  assert.equal(await save(() => {
    current = false;
    return 'wrong project';
  }), false);
  current = true;
  await assert.rejects(save(() => { throw new Error('Invalid VHDL wiring'); }), /Invalid VHDL wiring/);
  assert.equal(await readFile(file, 'utf8'), 'first');

  await assert.rejects(save(async () => {
    await writeFile(file, 'concurrent change');
    return 'stale VHDL';
  }), /project changed on disk/i);
  assert.equal(await readFile(file, 'utf8'), 'concurrent change');
  assert.equal(await save(() => 'last'), true);
  assert.equal(await readFile(file, 'utf8'), 'last');
  assert.deepEqual(events.map(({ type, detail }) => [type, detail.id]), [
    ['project-files-changed', file],
    ['project-files-changed', file],
  ]);
});

test('VHDL exports running together can share a new output folder', async (t) => {
  const project = await tempDirectory(t);
  const { saveProjectVhdl, events } = await localProject(t, project);
  const save = (name) => saveProjectVhdl(project, `${name}.dsn`, () => name, () => true);
  assert.deepEqual(await Promise.all([save('First'), save('Second')]), [true, true]);
  const folder = path.join(project, 'output');
  assert.equal(await readFile(path.join(folder, 'First.vhdl'), 'utf8'), 'First');
  assert.equal(await readFile(path.join(folder, 'Second.vhdl'), 'utf8'), 'Second');
  assert.equal(events.length, 2);
});

test('VHDL command is unavailable outside a project or while editing symbols or libraries', async () => {
  let project;
  let generationAttempts = 0;
  const { saveNetlist } = loadComponent('src/io/files.tsx', {
    './designExports': { designExportSource: () => ({ project, name: 'Circuit.dsn' }) },
    './projectVhdl': { saveProjectVhdl: () => { generationAttempts++; } },
  });
  const invoke = (present) => saveNetlist('VHDL', false)(
    () => assert.fail('An unavailable command should not dispatch'),
    () => ({ docStore: { present } }),
  );
  assert.equal(await invoke({ drawing: {} }), false);
  project = '/project';
  assert.equal(await invoke({ drawing: {}, editSymbol: true }), false);
  assert.equal(await invoke({ drawing: {}, editLibrary: true }), false);
  assert.equal(generationAttempts, 0);
});
