import { expect, test } from '@playwright/test';
import { serveLayoutApp } from './serve-app.mjs';
import { clickPcbCommand, clickPcbPoint } from './pcb-controls.mjs';
import { layoutRuntime } from '../../lib/layout-runtime.mjs';

let app;
test.beforeAll(async () => {
  test.setTimeout(120000);
  app = await serveLayoutApp();
});
test.afterAll(() => app?.close());

const button = (page, name) => page.getByRole('button', { name, exact: true });
async function screen(canvas, x, y) {
  return canvas.evaluate((svg, [x, y]) => {
    const p = new DOMPoint(x * 1e6, -y * 1e6).matrixTransform(svg.querySelector('[data-svg-drawing]').getScreenCTM());
    return [p.x, p.y];
  }, [x, y]);
}

async function draft(page) {
  let file;
  await page.exposeFunction('writeDrawingBoard', data => { file = Uint8Array.from(data); });
  await page.exposeFunction('readDrawingBoard', () => [...file]);
  await page.addInitScript(() => {
    const handle = {
      name: 'Test.dpn',
      getFile: async () => new File([Uint8Array.from(await window.readDrawingBoard())], 'Test.dpn'),
      createWritable: async () => ({
        write: bytes => window.writeDrawingBoard([...bytes]), close: async () => {}, abort: async () => {},
      }),
    };
    window.showSaveFilePicker = async () => handle;
    window.showOpenFilePicker = async () => [handle];
  });
  await page.route('**/*', route => route.request().url().startsWith(app.baseURL) ? route.continue() : route.abort());
  await page.goto(app.baseURL + '?workspace=pcb');
  const canvas = page.getByRole('img', { name: 'Board layout', exact: true });
  await expect(canvas).toBeVisible();
  await expect(page.getByText('Resistor', { exact: true })).toBeVisible();
  return { canvas, file: () => file };
}

for (const width of [1440, 900]) {
  test('place, drag, rotate, flip, resize and drill at ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width === 900 ? 700 : 900 });
    const { canvas, file } = await draft(page);
    const profile = canvas.locator('[data-board-profile]');
    await page.screenshot({ path: info.outputPath('blank.png') });
    const bounds = await profile.boundingBox();
    expect(bounds.width).toBeGreaterThan((await canvas.boundingBox()).width * 0.5);
    await expect(page.getByRole('region', { name: 'Board properties' })).toBeVisible();
    await page.getByText('Resistor', { exact: true }).dblclick();
    const preview = canvas.locator('[data-placement-preview]');
    await expect(preview).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);
    await expect(button(page, 'Undo')).toBeDisabled();
    await page.getByText('LED', { exact: true }).dblclick();
    await expect(preview).toBeVisible();
    await canvas.click({ button: 'right' });
    await expect(preview).toHaveCount(0);
    await page.getByText('Resistor', { exact: true }).dblclick();
    await expect(preview).toBeVisible();
    await page.keyboard.press('r');
    await page.keyboard.press('f');
    await clickPcbPoint(canvas, 12, 10);
    const component = canvas.locator('[data-component]');
    await expect(component).toHaveCount(1);
    await expect(preview).toHaveCount(0);
    expect(await profile.boundingBox()).toEqual(bounds);
    const pad = component.locator('[data-board-pad]').first();
    const box = await component.locator('[data-part-body]').boundingBox();
    const firstPad = await pad.boundingBox();
    const scale = bounds.width / 40;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + scale * 2, box.y + box.height / 2, { steps: 6 });
    await expect(canvas.locator('[data-footprint-move-preview]')).toHaveCount(1);
    await page.mouse.up();
    await expect.poll(async () => Math.round(((await pad.boundingBox()).x - firstPad.x) / scale)).toBe(2);
    await clickPcbCommand(page.getByRole('region', { name: 'PCB layout' }), 'Draw round hole');
    await clickPcbPoint(canvas, 4, 5);
    await expect(canvas.locator('[data-board-opening]').first()).toBeVisible();
    const resize = async (x, y) => {
      const handle = await canvas.locator('[data-resize-board]').boundingBox();
      await page.mouse.move(handle.x + 8, handle.y + 8);
      await page.mouse.down();
      await page.mouse.move(...await screen(canvas, x, y), { steps: 5 });
      await page.mouse.up();
    };
    await resize(8, 0);
    await expect(page.getByRole('alert')).toContainText('Move');
    await resize(36, 1);
    await expect(page.getByText('36 × 21 mm')).toBeVisible();
    await page.screenshot({ path: info.outputPath('placed.png') });
    expect(file()).toBeUndefined();
    await button(page, 'Save').click();
    await expect(page).toHaveTitle('TinyCAD - Test.dpn');
    const api = await layoutRuntime();
    const board = await api.decodeBoard(file());
    expect(board.components.map(c => c.reference)).toEqual(['R1']);
    expect(board.footprints).toMatchObject([{ side: 'bottom', rotationMicrodegree: 90e6, positionNm: { x: 14e6, y: 10e6 } }]);
    expect(board.mechanicalHoles[0].widthNm).toBe(3e6);
    expect(board.modelAssets).toHaveLength(1);
  });
}

test('PCB sheet bar switches copper and reports board size and cursor in millimetres', async ({ page }, info) => {
  const { canvas } = await draft(page);
  const bar = page.locator('.pcb-svg .sheetbar');
  const top = bar.getByRole('tab', { name: 'Top copper' });
  const bottom = bar.getByRole('tab', { name: 'Bottom copper' });
  await expect(top).toHaveAttribute('aria-selected', 'true');
  await bottom.click();
  await expect(bottom).toHaveAttribute('aria-selected', 'true');
  await bottom.press('ArrowLeft');
  await expect(top).toBeFocused();
  await expect(top).toHaveAttribute('aria-selected', 'true');
  await expect(bar.getByLabel('Board size')).toHaveText('40 × 22 mm');
  for (const width of [1440, 900]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(() => bar.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const [x, y] = await screen(canvas, 12, 6);
    await page.mouse.move(x, y);
    await expect(bar.locator('[data-drawing-position]')).toHaveText(/X:\s*1[12]\.\d+ mm\s+Y:\s*[56]\.\d+ mm/);
    await page.screenshot({ path: info.outputPath('sheet-' + width + '.png') });
  }
  await top.hover();
  await expect(bar.locator('[data-drawing-position]')).toContainText('---');
});

test('library drag and keyboard placement each create exactly one part', async ({ page }) => {
  const { canvas, file } = await draft(page);
  const [x, y] = await screen(canvas, 7, 9);
  const rect = await canvas.boundingBox();
  await page.locator('[data-library-preview]:visible').dragTo(canvas, { targetPosition: { x: x - rect.x, y: y - rect.y } });
  const parts = canvas.locator('[data-component]');
  await expect(parts).toHaveCount(1);
  const bounds = await parts.boundingBox();
  await page.mouse.move(...await screen(canvas, 15, 12));
  await expect(canvas.locator('[data-placement-preview]')).toHaveCount(0);
  expect(await parts.boundingBox()).toEqual(bounds);
  await page.getByText('LED', { exact: true }).dblclick();
  await expect(canvas.locator('[data-placement-preview]')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(parts).toHaveCount(2);
  await button(page, 'Undo').click();
  await expect(parts).toHaveCount(1);
  await button(page, 'Redo').click();
  await expect(parts).toHaveCount(2);
  await button(page, 'Save').click();
  await expect(page).toHaveTitle('TinyCAD - Test.dpn');
  const api = await layoutRuntime();
  const board = await api.decodeBoard(file());
  expect(board.components.map(c => c.reference)).toEqual(['J1', 'D1']);
  expect(board.footprints[0].positionNm).toEqual({ x: 7e6, y: 9e6 });
  expect(board.footprints[1].positionNm.x).toBeGreaterThan(20e6);
});

test('draw N1 between two free pads in one undoable edit', async ({ page }, info) => {
  await page.setViewportSize({ width: 900, height: 700 });
  const { canvas, file } = await draft(page);
  await clickPcbCommand(page.getByRole('region', { name: 'PCB layout' }), 'Draw round hole');
  await clickPcbPoint(canvas, 4, 5);
  for (const x of [13,27]) {
    await page.getByText('Resistor', { exact: true }).dblclick();
    await expect(canvas.locator('[data-placement-preview]')).toBeVisible();
    await clickPcbPoint(canvas, x, 10);
    await expect(canvas.locator('[data-placement-preview]')).toHaveCount(0);
  }
  const a = button(page, 'R1 pad 2 bottom');
  const b = button(page, 'R2 pad 1 bottom');
  const track = canvas.locator('[data-track]');
  const line = page.locator('.pcb-action-line');
  await a.hover();
  await expect(line).toContainText('R1.2');
  await a.click();
  await expect(button(page, 'Cancel route')).toBeVisible();
  await clickPcbPoint(canvas, 20, 13);
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Escape');
  await expect(track).toHaveCount(0);
  await a.focus();
  await page.keyboard.press('Enter');
  await b.hover();
  await expect(canvas.locator('[data-route-preview="clear"]')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('route.png') });
  await b.click();
  await expect(track).toHaveCount(1, { timeout: 5000 });
  await button(page, 'Undo').click();
  await expect(track).toHaveCount(0);
  await b.hover();
  await expect(line).toContainText('Free pad');
  await button(page, 'Redo').click();
  await expect(track).toHaveCount(1);
  expect(file()).toBeUndefined();
  await button(page, 'Save').click();
  await expect(page).toHaveTitle('TinyCAD - Test.dpn');
  const api = await layoutRuntime();
  const board = await api.decodeBoard(file());
  expect(board.nets.map(n => n.name)).toEqual(['N1']);
  expect(board.components.flatMap(c => c.signals.map(s => s.netId))).toEqual([board.nets[0].id, board.nets[0].id]);
  expect(board.tracks[0].netId).toBe(board.nets[0].id);
  await clickPcbPoint(canvas, 20, 10);
  await page.keyboard.press('Delete');
  await expect(track).toHaveCount(0);
  await expect(canvas.locator('[data-airwire]')).toHaveCount(1);
});

test('old startup preferences cannot hide the footprint library or bottom panel', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  await page.addInitScript(() => localStorage.setItem('tinycad.pcb.preview', 'previous-once'));
  await draft(page);
  await expect(page.getByLabel('Search footprints')).toBeVisible();
  await expect(button(page, 'Components')).toBeVisible();
  await button(page, 'More PCB commands').click();
  await expect(page.getByRole('menuitem', { name: /layout|guide|preview/i })).toHaveCount(0);
});

test('text undo stays in search and drawing undo affects the board', async ({ page }) => {
  const { canvas } = await draft(page);
  await page.getByText('Resistor', { exact: true }).dblclick();
  await expect(canvas.locator('[data-placement-preview]')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(canvas.locator('[data-component]')).toBeVisible();
  const search = page.getByRole('textbox', { name: 'Search footprints' });
  await search.focus();
  await page.keyboard.type('L');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(search).toHaveValue('');
  await expect(canvas.locator('[data-component]')).toBeVisible();
  await page.getByLabel('Board drawing', { exact: true }).focus();
  await page.keyboard.press('Control+z');
  await expect(canvas.locator('[data-component]')).toHaveCount(0);
});
