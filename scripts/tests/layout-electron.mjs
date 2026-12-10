import { strict as assert } from 'node:assert';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron, expect } from 'playwright/test';
import { layoutRuntime } from '../lib/layout-runtime.mjs';

const repository = fileURLToPath(new URL('../../', import.meta.url));
const scratch = await mkdtemp(path.join(tmpdir(), 'tinycad-layout-electron-'));
const env = { ...process.env, ELECTRON_IS_DEV: '0' };
delete env.ELECTRON_RUN_AS_NODE;
const api = await layoutRuntime();
const read = async (file, lockLooseEnds) => {
  const drawing = await api.decodeDrawing(await readFile(file));
  const sheet = new api.updateView().tidy_wires(drawing.sheets[0]);
  return api.nativeTopology(sheet, lockLooseEnds, api.layoutSymbolIds(sheet).map((_, index) => index));
};

try {
  for (const [strength, fixture, repeatedPins] of [
    ['Medium', 'scripts/tests/fixtures/amplifier-with-pin-loops.dsn', false],
    ['High', 'scripts/tests/fixtures/layout/rc-low-pass.dsn', true],
  ]) {
    const copy = path.join(scratch, path.basename(fixture));
    const source = path.join(repository, fixture);
    if (repeatedPins) {
      const xml = await readFile(source, 'utf8');
      await writeFile(copy, xml
        .replaceAll(/value="[RC]1" description="Ref"/g, 'value="R?" description="Ref"')
        .replaceAll('number="2"', 'number="1"'));
    } else {
      await copyFile(source, copy);
    }
    const before = await readFile(copy);
    const topology = await read(copy, repeatedPins);
    const app = await _electron.launch({
      executablePath: env.TINYCAD_TEST_ELECTRON,
      args: [repository, '--no-sandbox', '--headless', '--ozone-platform=headless',
        `--user-data-dir=${path.join(scratch, strength)}`, copy],
      env,
    });
    try {
      const page = await app.firstWindow();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const autoLayout = page.getByRole('button', { name: 'Auto-layout', exact: true });
      await expect(autoLayout).toBeVisible({ timeout: 20000 });
      const fixtureContent = repeatedPins ? 'RC low pass' : 'R5';
      await expect(page.getByText(fixtureContent, { exact: true }).first()).toBeVisible();
      await page.keyboard.press('Escape');
      await app.evaluate(({ session }) => {
        session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_d, cb) => cb({ cancel: true }));
      });
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      }, copy);
      await page.evaluate(() => {
        window.layoutMessages = [];
        const Native = window.Worker;
        window.Worker = class extends Native {
          constructor(url, options) {
            try {
              super(url, options);
            } catch (error) {
              window.layoutMessages.push(String(error));
              throw error;
            }
            this.addEventListener('error', (event) => window.layoutMessages.push(event.message));
            this.addEventListener('message', ({ data }) => {
              window.layoutMessages.push({ ok: data.ok, error: data.error, reason: data.data?.reason });
            });
          }
        };
      });
      await autoLayout.press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Auto-layout' });
      await dialog.getByRole('radio', { name: strength, exact: true }).press('Space');
      await dialog.getByRole('button', { name: 'Apply', exact: true }).press('Enter');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]') ||
        document.querySelector('[role="dialog"] p[role="status"]'));
      assert.equal(await dialog.count(), 0, JSON.stringify(await page.evaluate(() => window.layoutMessages)));
      await page.getByRole('button', { name: /^Undo/ }).press('Enter');
      await page.getByRole('button', { name: /^Redo/ }).press('Enter');
      const save = page.getByRole('button', { name: 'Save', exact: true });
      await expect(save).toBeEnabled();
      await save.press('Space');
      let saved;
      // The bundled RC artwork retains its SPICE metadata. The normal desktop
      // save path can choose the native compressed extension for that drawing.
      await expect.poll(async () => {
        for (const file of [copy, copy.replace(/\.dsn$/, '.dzn')]) {
          const bytes = await readFile(file).catch((error) => {
            if (error.code !== 'ENOENT') throw error;
          });
          if (bytes && !bytes.equals(before)) {
            saved = file;
            return true;
          }
        }
        return false;
      }, { timeout: 15000 }).toBe(true);
      assert.equal(await read(saved, repeatedPins), topology);
      assert.deepEqual(errors, []);
      console.log(strength + ' Auto-layout passed Apply, Undo, Redo and native save with network requests blocked.');
    } finally {
      let timer;
      await Promise.race([
        app.close().catch(() => {}),
        new Promise((resolve) => { timer = setTimeout(() => {
          app.process().kill('SIGKILL');
          resolve();
        }, 3000); }),
      ]);
      clearTimeout(timer);
    }
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
