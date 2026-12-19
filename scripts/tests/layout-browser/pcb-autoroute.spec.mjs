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

test('manual 5V plus automatic remaining connections, one Undo and exact reload', async ({ page }, info) => {
  await page.setViewportSize({ width: 900, height: 700 });
  const storage = await openBoard(page);
  const tracks = page.locator('[data-track]');
  await button(page, 'J1 pad 1 bottom').click();
  await button(page, 'R1 pad 1 bottom').click();
  await expect(tracks).toHaveCount(1);
  const hand = await tracks.getAttribute('data-track');
  await expect(page.locator('[data-airwire]')).toHaveCount(2);
  await button(page, 'Auto-route remaining').click();
  await expect(page.getByText(/2 of 2 connections/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('mixed.png') });
  await expect(tracks).toHaveCount(1);
  await button(page, 'Keep routes').click();
  await expect(page.getByText('No open connections', { exact: true })).toBeVisible();
  const ids = () => tracks.evaluateAll(nodes => nodes.map(t => t.dataset.track));
  const kept = await ids();
  expect(kept).toContain(hand);
  expect(kept.length).toBeGreaterThanOrEqual(3);
  await button(page, 'Undo').click();
  await expect(page.locator('[data-airwire]')).toHaveCount(2);
  expect(await ids()).toEqual([hand]);
  await button(page, 'Redo').click();
  expect(await ids()).toEqual(kept);
  expect(storage.writes()).toBe(0);
  await button(page, 'Save').click();
  await expect(page).toHaveTitle('TinyCAD - Test.dpn');
  await openFile(page);
  await expect(tracks).toHaveCount(kept.length);
  expect(await ids()).toEqual(kept);
  await expect(page.locator('[data-airwire]')).toHaveCount(0);
});

test('selection limits work to a net and undo invalidates the pending review', async ({ page }) => {
  const storage = await openBoard(page);
  await page.getByRole('checkbox', { name: 'Select 5V' }).check();
  await button(page, 'Auto-route selected').click();
  await expect(page.getByText(/1 of 1 connections/)).toBeVisible();
  await button(page, 'Keep routes').click();
  await expect(page.locator('[data-track]')).toHaveCount(1);
  await button(page, 'Auto-route remaining').click();
  await expect(button(page, 'Keep routes')).toBeEnabled();
  await button(page, 'Undo').click();
  await expect(page.locator('[data-auto-route-preview], [data-track]')).toHaveCount(0);
  await expect(button(page, 'Keep routes')).toHaveCount(0);
  await expect(button(page, 'Auto-route connection')).toHaveCount(3);
  expect(storage.writes()).toBe(0);
});

test('partial result lists gaps and includes only the verified track', async ({ page }) => {
  const region = { id: crypto.randomUUID(), name: 'Gap', side: 'both', exclusions: ['track', 'via'],
    outline: [{x:24e6,y:0},{x:25e6,y:0},{x:25e6,y:22e6},{x:24e6,y:22e6}] };
  await openBoard(page, { ...led, requiredFeatures: [...led.requiredFeatures, 'routing-regions'], routingRegions: [region] });
  await button(page, 'Auto-route remaining').click();
  await expect(page.getByText(/1 of 3 connections/)).toBeVisible();
  await expect(button(page, 'Show gap')).toHaveCount(2);
  await button(page, 'Show gap').first().click();
  await button(page, 'Keep routes').click();
  await expect(page.locator('[data-track]')).toHaveCount(1);
  await expect(page.locator('[data-airwire]')).toHaveCount(2);
  await button(page, 'Undo').click();
  await expect(page.locator('[data-track]')).toHaveCount(0);
});

test('focus Sensor SDA, edit the signal width and undo without changing the file', async ({ page }, info) => {
  test.setTimeout(60000);
  const sensor = await api.decodeBoard(await readFile('examples/pcb/mcu-sensor/Sensor.dpn'));
  const storage = await openBoard(page, sensor);
  await button(page, 'Parts').click();
  await page.getByRole('textbox', { name: 'Find a part' }).fill('SDA');
  await button(page, 'Focus SDA').click();
  await expect(button(page, 'Exit focus')).toBeVisible();
  await page.screenshot({ path: info.outputPath('sensor.png') });
  await button(page, 'Net rules…').click();
  const dialog = page.getByRole('dialog', { name: 'PCB net rules' });
  const sda = sensor.nets.find(net => net.name === 'SDA');
  await expect(dialog.getByLabel('Edit rules for')).toHaveValue('net:' + sda.id);
  await dialog.locator('[name="preferredWidthNm"]').fill('0.3');
  await button(page, 'Apply').click();
  await expect(dialog).toBeHidden();
  await button(page, 'Net rules…').click();
  await expect(dialog.locator('[name="preferredWidthNm"]')).toHaveValue('0.3');
  await button(page, 'Cancel').click();
  await button(page, 'Undo').click();
  await button(page, 'Net rules…').click();
  const original = sda.routingRules?.preferredWidthNm;
  await expect(dialog.locator('[name="preferredWidthNm"]')).toHaveValue(original ? String(original / 1e6) : '');
  await button(page, 'Cancel').click();
  await button(page, 'Exit focus').click();
  expect(storage.writes()).toBe(0);
});

test('Check groups the four original silk findings and rechecks a moved reference', async ({ page }, info) => {
  const sample = await api.decodeBoard(await readFile('examples/pcb/led-classroom/Reference/LED.dpn'));
  const storage = await openBoard(page, sample);
  await button(page, 'Check board').click();
  const checks = page.getByRole('region', { name: 'PCB design checks' });
  const groups = checks.locator('.pcb-finding-object');
  await expect(groups).toHaveCount(2);
  const failures = checks.getByRole('button', { name: /Silkscreen touches/ });
  await expect(failures).toHaveCount(4);
  await failures.first().click();
  await expect(page.locator('[data-check-marker]')).toBeVisible();
  const handle = page.locator('[data-footprint-reference-handle][data-selection-handle]').first();
  await expect(handle).toBeVisible();
  await page.screenshot({ path: info.outputPath('checks.png') });
  const box = await handle.boundingBox();
  const scale = await page.locator('[data-svg-drawing]').first().evaluate(svg => svg.getScreenCTM().a);
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 4e6 * scale, { steps: 5 });
  await page.mouse.up();
  await button(page, 'Check board').click();
  await expect(failures).toHaveCount(2);
  await button(page, 'Undo').click();
  await button(page, 'Check board').click();
  await expect(failures).toHaveCount(4);
  expect(storage.writes()).toBe(0);
});

test('saving and checking during a proposal sees only committed copper', async ({ page }) => {
  const storage = await openBoard(page);
  await button(page, 'Auto-route remaining').click();
  await expect(page.getByText(/3 of 3 connections/)).toBeVisible();
  await button(page, 'Save').click();
  await expect.poll(storage.writes).toBe(1);
  const saved = await storage.file();
  expect(saved.tracks ?? []).toHaveLength(0);
  expect(saved.vias ?? []).toHaveLength(0);
  await button(page, 'Check board').click();
  await expect(page.locator('[data-auto-route-preview]')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'PCB design checks' })).toContainText('7 findings');
  await expect(button(page, 'Undo')).toBeDisabled();
});

test('measure checked preview, drawing updates and cancellation in a real worker', async ({ page }, info) => {
  test.setTimeout(60000);
  const storage = await openBoard(page);
  const review = page.getByRole('region', { name: 'Connections', exact: true });
  const samples = [];
  for (let repeat = 0; repeat < 6; repeat++) {
    const time = await button(page, 'Auto-route remaining').evaluate(element => {
      const start = performance.now();
      element.click();
      return start;
    });
    await expect(review).toContainText('3 of 3 connections');
    samples.push(await page.evaluate(start => performance.now() - start, time));
    await button(page, 'Discard').click();
  }
  // Cancel the actual job while the worker is starting.
  const worker = page.waitForEvent('worker');
  await button(page, 'Auto-route remaining').evaluate(element => element.click());
  const instance = await worker;
  const stopped = new Promise(resolve => instance.once('close', () => resolve(performance.now())));
  const before = performance.now();
  await button(page, 'Cancel').evaluate(element => element.click());
  await expect(review).toContainText('Cancelled');
  const cancelMs = performance.now() - before;
  const closeMs = await stopped - before;
  await button(page, 'J1 pad 1 bottom').click();
  const svg = page.getByRole('img', { name: 'Board layout', exact: true });
  const updates = await svg.evaluate(async drawing => {
    const result = [];
    const path = () => drawing.querySelector('[data-route-preview]')?.getAttribute('d');
    const move = async x => {
      const previous = path();
      const point = new DOMPoint(x * 1e6, -8e6).matrixTransform(drawing.querySelector('[data-svg-drawing]').getScreenCTM());
      const before = performance.now();
      drawing.dispatchEvent(new PointerEvent('pointermove', {
        clientX: point.x, clientY: point.y, bubbles: true, cancelable: true, pointerType: 'mouse',
      }));
      while (!path() || path() === previous) {
        if (performance.now() - before > 5000) throw new Error('Preview did not update');
        await new Promise(requestAnimationFrame);
      }
      return performance.now() - before;
    };
    await move(10);
    for (let i = 0; i < 60; i++) result.push(await move(i % 2 ? 10 : 12));
    return result.sort((a,b) => a-b);
  });
  await page.keyboard.press('Escape');
  expect(storage.writes()).toBe(0);
  const data = { firstMs: samples[0], warmMs: samples.slice(1), cancelMs, closeMs, cursorP95Ms: updates[56] };
  console.log('LED timing', JSON.stringify(data));
  await info.attach('routing-timings', { body: JSON.stringify({ ...data, updates }), contentType: 'application/json' });
});

test('opt in, recover a loose board for one launch and restore the preview with no writes', async ({ page }) => {
  const storage = await openBoard(page);
  const item = name => page.getByRole('menuitem', { name, exact: true });
  const more = button(page, 'More PCB commands');
  const startup = async label => {
    await more.click();
    await item('PCB startup layout').click();
    await item(label).click();
  };
  const reopen = async () => {
    await page.goto(app.baseURL);
    await button(page, 'File').click();
    await item('Open File').click();
    await expect(page.locator('[data-airwire]')).toHaveCount(3);
  };
  await startup('Use drawing preview at startup');
  await reopen();
  await expect(button(page, 'Connections')).toBeVisible();
  await startup('Use previous layout once');
  await reopen();
  await expect(button(page, 'Fit board')).toBeVisible();
  await expect(button(page, 'Connections')).toHaveCount(0);
  await reopen();
  await expect(button(page, 'Connections')).toBeVisible();
  await startup('Use previous layout at startup');
  await reopen();
  await expect(button(page, 'Fit board')).toBeVisible();
  expect(storage.writes()).toBe(0);
  expect((await storage.file()).boardId).toBe(led.boardId);
});

test('switching layouts discards only the proposal and preserves the session and Undo', async ({ page }) => {
  const storage = await openBoard(page);
  const more = button(page, 'More PCB commands');
  const item = name => page.getByRole('menuitem', { name, exact: true });
  await button(page, 'J1 pad 1 bottom').click();
  await button(page, 'R1 pad 1 bottom').click();
  const track = page.locator('[data-track]');
  await expect(track).toHaveCount(1);
  const hand = await track.getAttribute('data-track');
  await button(page, 'Auto-route remaining').click();
  await expect(button(page, 'Keep routes')).toBeVisible();
  await more.click();
  await item('Previous PCB layout').click();
  await expect(button(page, 'Fit board')).toBeVisible();
  await expect(track).toHaveAttribute('data-track', hand);
  await expect(page.locator('[data-auto-route-preview]')).toHaveCount(0);
  await more.click();
  await item('Drawing-first preview').click();
  await expect(button(page, 'Connections')).toBeVisible();
  await expect(track).toHaveAttribute('data-track', hand);
  await button(page, 'Undo').click();
  await expect(page.locator('[data-airwire]')).toHaveCount(3);
  await expect(track).toHaveCount(0);
  expect(storage.writes()).toBe(0);
});

test('Board, Copper and Fabrication retain their commands and availability in both layouts', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  const storage = await openBoard(page);
  const more = button(page, 'More PCB commands');
  const item = name => page.getByRole('menuitem', { name, exact: true });
  const inventory = async preview => {
    const result = {};
    for (const name of ['Board', 'Copper', 'Fabrication']) {
      if (preview) {
        await more.click();
        await item(name).click();
      } else {
        await button(page, name).click();
      }
      const menu = page.getByRole('menu').last();
      await expect(menu).toBeVisible();
      result[name] = await menu.getByRole('menuitem').evaluateAll(nodes =>
        nodes.map(n => [n.textContent, n.getAttribute('aria-disabled') === 'true']));
      expect(result[name].length).toBeGreaterThan(2);
      await page.keyboard.press('Escape');
      if (preview) await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
    }
    return result;
  };
  const drawing = await inventory(true);
  await more.click();
  await item('Previous PCB layout').click();
  expect(await inventory(false)).toEqual(drawing);
  expect(storage.writes()).toBe(0);
});
