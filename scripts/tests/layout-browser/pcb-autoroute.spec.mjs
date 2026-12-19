import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { layoutRuntime } from '../../lib/layout-runtime.mjs';
import { serveLayoutApp } from './serve-app.mjs';

let app, api, led;
test.beforeAll(async () => {
  test.setTimeout(120000);
  app = await serveLayoutApp();
  api = await layoutRuntime();
  const sample = await api.decodeBoard(await readFile('examples/pcb/led-classroom/Reference/LED.dpn'));
  led = { ...sample, tracks: [], vias: [] };
});
test.afterAll(() => app?.close());

const button = (page, name) => page.getByRole('button', { name, exact: true });
async function openFile(page) {
  await page.goto(app.baseURL + '?pcb=drawing');
  await button(page, 'File').click();
  await page.getByRole('menuitem', { name: 'Open File', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Board layout', exact: true })).toBeVisible();
}

async function openBoard(page, board = led) {
  let bytes = await api.encodeBoard(board);
  let writes = 0;
  await page.exposeFunction('writeFileBytes', data => { bytes = Uint8Array.from(data); writes++; });
  await page.exposeFunction('readFileBytes', () => [...bytes]);
  await page.addInitScript(() => {
    const handle = {
      name: 'Test.dpn',
      getFile: async () => new File([Uint8Array.from(await window.readFileBytes())], 'Test.dpn'),
      createWritable: async () => ({
        write: data => window.writeFileBytes([...data]), close: async () => {}, abort: async () => {},
      }),
    };
    window.showOpenFilePicker = async () => [handle];
    window.showSaveFilePicker = async () => handle;
  });
  await page.route('**/*', route => route.request().url().startsWith(app.baseURL) ? route.continue() : route.abort());
  await openFile(page);
  await button(page, 'Connections').click();
  return { writes: () => writes, file: () => api.decodeBoard(bytes) };
}

test('review one connection, compare, discard, keep, undo and reopen', async ({ page }, info) => {
  await page.setViewportSize({ width: 900, height: 700 });
  const storage = await openBoard(page);
  const action = button(page, 'Auto-route connection');
  const track = page.locator('[data-track]');
  const preview = page.locator('[data-auto-route-preview]');
  await expect(action).toHaveCount(3);
  await action.first().click();
  await expect(preview).toHaveCount(1);
  await expect(track).toHaveCount(0);
  await expect(button(page, 'Undo')).toBeDisabled();
  await expect(page).toHaveTitle('TinyCAD - Test.dpn');
  await page.screenshot({ path: info.outputPath('proposal.png') });
  await button(page, 'Show original').click();
  await expect(preview).toHaveCount(0);
  await button(page, 'Show preview').click();
  await expect(preview).toHaveCount(1);
  await button(page, 'Discard').click();
  await expect(preview).toHaveCount(0);
  await expect(button(page, 'Undo')).toBeDisabled();
  await action.first().click();
  await button(page, 'Keep routes').click();
  await expect(action).toHaveCount(2);
  const id = await track.first().getAttribute('data-track');
  await button(page, 'Undo').click();
  await expect(action).toHaveCount(3);
  await expect(track).toHaveCount(0);
  await button(page, 'Redo').click();
  await expect(track.first()).toHaveAttribute('data-track', id);
  expect(storage.writes()).toBe(0);
  await button(page, 'Save').click();
  await expect(page).toHaveTitle('TinyCAD - Test.dpn');
  expect((await storage.file()).tracks[0].id).toBe(id);
  await openFile(page);
  await expect(track.first()).toHaveAttribute('data-track', id);
  await expect(page.locator('[data-airwire]')).toHaveCount(2);
});

test('progress, cancellation, late replies and worker failure leave manual editing available', async ({ page }) => {
  await page.addInitScript(() => {
    window.mode = 'delay';
    window.stops = 0;
    window.Worker = class extends Worker {
      postMessage(message, ...rest) {
        if (message.kind !== 'auto-route' || window.mode === 'normal') return super.postMessage(message, ...rest);
        this.routing = true;
        const { id, task } = message;
        const send = data => this.dispatchEvent(new MessageEvent('message', { data: { id, ...data } }));
        send({ kind: 'routing-progress', progress: { phase: 'Searching', attempted: 1, remaining: 1 } });
        if (window.mode === 'failure') send({ kind: 'error', error: 'Routing worker unavailable' });
        else window.late = () => send({ kind: 'routing-result', candidate: { request: task, joined: 1 } });
      }
      terminate() {
        if (this.routing) window.stops++;
        super.terminate();
      }
    };
  });
  const storage = await openBoard(page);
  const action = button(page, 'Auto-route connection').first();
  await action.click();
  const review = page.getByRole('region', { name: 'Connections', exact: true });
  await expect(review).toContainText('Searching');
  await button(page, 'Cancel').click();
  await expect(review).toContainText('Cancelled');
  expect(await page.evaluate(() => window.stops)).toBe(1);
  await page.evaluate(() => { window.late(); window.mode = 'failure'; });
  await action.click();
  await expect(review).toContainText('Routing worker unavailable');
  await expect(page.locator('[data-auto-route-preview], [data-track]')).toHaveCount(0);
  await expect(button(page, 'Undo')).toBeDisabled();
  await button(page, 'J1 pad 1 bottom').click();
  await button(page, 'R1 pad 1 bottom').click();
  await expect(page.locator('[data-track]')).toHaveCount(1);
  expect(storage.writes()).toBe(0);
});
