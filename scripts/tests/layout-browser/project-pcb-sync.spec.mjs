import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { createWorkspaceServer } from '../../../server/workspace.mjs';
import { layoutRuntime } from '../../lib/layout-runtime.mjs';
import { serveLayoutApp } from './serve-app.mjs';

let app;
test.beforeAll(async () => {
  test.setTimeout(120000);
  app = process.env.TINYCAD_TEST_WORKSPACE_URL
    ? { baseURL: process.env.TINYCAD_TEST_WORKSPACE_URL }
    : await serveLayoutApp('layout-browser', 'workspace');
});
test.afterAll(async () => app?.close?.());

async function useWorkspace(page, server) {
  await page.route('**/workspace-api', async (route) => {
    const url = 'http://127.0.0.1:' + server.address().port + '/workspace-api';
    await route.fulfill({ response: await route.fetch({ url }) });
  });
}

test('opens a loose board from the workspace picker and undoes only the automatic tracks', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  const api = await layoutRuntime();
  const led = await api.decodeBoard(await fs.readFile(new URL(
    '../../../examples/pcb/led-classroom/Reference/LED.dpn', import.meta.url,
  )));
  const input = Buffer.from(await api.encodeBoard({ ...led, tracks: [], vias: [] }));
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'tinycad-pcb-picker-'));
  const file = path.join(workspace, 'LED.dpn');
  const server = await createWorkspaceServer({ workspace, git: false });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await fs.writeFile(file, input);
    await useWorkspace(page, server);
    await page.goto(new URL('?workspace=pcb&pcb=drawing', app.baseURL).href);
    const button = name => page.getByRole('button', { name, exact: true });
    await expect(button('Place Resistor')).toBeVisible();
    await button('More PCB commands').click();
    await page.getByRole('menuitem', { name: 'Files and libraries', exact: true }).click();
    await expect(button('First board guide')).toHaveCount(0);
    const picker = page.getByRole('dialog', { name: 'Open File' });
    async function openPicker() {
      await button('File').click();
      await page.getByRole('menuitem', { name: /^Open( File)?$/ }).click();
      await picker.getByText('LED.dpn', { exact: true }).click();
    }
    await openPicker();
    await picker.getByRole('button', { name: 'Cancel' }).click();
    await expect(button('File')).toBeFocused();
    await openPicker();
    page.once('dialog', prompt => prompt.message() === 'Discard unsaved edits to the current PCB?'
      ? prompt.accept() : prompt.dismiss());
    await picker.getByRole('button', { name: 'Open', exact: true }).click();
    const missing = page.locator('[data-airwire]');
    await expect(missing).toHaveCount(3);
    await button('Connections').click();
    await button('J1 pad 1 bottom').click();
    await button('R1 pad 1 bottom').click();
    await expect(missing).toHaveCount(2);
    const tracks = page.locator('[data-track]');
    const manual = await tracks.getAttribute('data-track');
    await button('Auto-route remaining').click();
    await button('Keep routes').click();
    await expect(missing).toHaveCount(0);
    await button('Undo').click();
    await expect(missing).toHaveCount(2);
    await expect(tracks).toHaveCount(1);
    await expect(tracks).toHaveAttribute('data-track', manual);
    expect(await fs.readFile(file)).toEqual(input);
  } finally {
    await page.close();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test('opens standalone files and synchronizes its linked project files', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(15000);
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'tinycad-project-pcb-sync-'));
  const project = path.join(workspace, 'Design');
  const circuits = path.join(project, 'Circuits');
  await fs.mkdir(circuits, { recursive: true });
  await fs.mkdir(path.join(workspace, 'Other'));
  await fs.writeFile(path.join(workspace, 'Other', 'Outside.net'), '');
  await fs.copyFile(new URL('../../../examples/pcb/connector/Connector.dpn', import.meta.url),
    path.join(workspace, 'Other', 'Outside.dpn'));
  const netlist = (reference) => `[\n${reference}\nRES\n10k\n]\n(\nSignal\n${reference}-1\n)\n`;
  const netlistFile = path.join(circuits, 'Input.net');
  const schematicFile = path.join(circuits, 'Source.dsn');
  await fs.writeFile(netlistFile, netlist('R1'));
  await fs.copyFile(new URL('../fixtures/pcb-hierarchy/Blocks/Leaf.dsn', import.meta.url), schematicFile);
  await fs.copyFile(new URL('../../../examples/pcb/led-classroom/Exercise/LED.dzn', import.meta.url),
    path.join(circuits, 'LED.dzn'));
  const server = await createWorkspaceServer({ workspace });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await useWorkspace(page, server);
    await page.addInitScript(() => localStorage.setItem('tinycad.showWelcomeOnStartup', 'false'));
    await page.goto(new URL('?workspace=pcb', app.baseURL).href);
    await expect(page.getByRole('img', { name: 'Board layout' })).toBeVisible();
    await expect(page).toHaveTitle('TinyCAD - Untitled.dpn*');
    await page.goto(new URL('?file=/Other/Outside.dpn', app.baseURL).href);
    await expect(page.getByRole('img', { name: 'Board layout' })).toBeVisible();
    await expect(page).toHaveTitle('TinyCAD - Outside.dpn');

    await page.goto(app.baseURL);
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Open project…', exact: true }).click();
    const picker = page.getByRole('dialog', { name: 'Open Project', exact: true });
    await picker.getByText('Design', { exact: true }).click();
    await picker.getByRole('button', { name: 'Open Project', exact: true }).click();
    const explorer = page.getByRole('region', { name: 'Project files' });
    const editor = page.getByRole('region', { name: 'PCB layout' });

    async function createBoard(name) {
      await explorer.getByRole('button', { name: 'Design', exact: true }).click();
      await explorer.getByRole('button', { name: 'New File', exact: true }).click();
      await page.getByRole('menuitem', { name: 'New PCB (.dpn)', exact: true }).click();
      const input = explorer.getByRole('textbox', { name: 'Rename New File.dpn' });
      await input.fill(name);
      await input.press('Enter');
      await expect(page.getByRole('button', { name, exact: true, pressed: true })).toBeVisible();
      await expect(editor.getByRole('img', { name: 'Board layout' })).toBeVisible();
    }

    async function command(name) {
      await editor.getByRole('button', { name: 'Board', exact: true }).click();
      await page.getByRole('menuitem', { name, exact: true }).click();
    }

    async function link(source) {
      await command('Link project circuit…');
      const dialog = page.getByRole('dialog', { name: 'Link PCB to project circuit' });
      const select = dialog.getByLabel('Project circuit source');
      await expect(select.getByRole('option', { name: source, exact: true })).toHaveCount(1);
      await expect(select.getByRole('option', { name: /Outside\.net/ })).toHaveCount(0);
      await select.selectOption(source);
      await dialog.getByRole('button', { name: 'Review circuit' }).click();
      await dialog.getByRole('button', { name: 'Apply to PCB' }).click();
      await expect(dialog).toBeHidden();
      await editor.getByRole('button', { name: 'Save', exact: true }).click();
    }

    await createBoard('Netlist board.dpn');
    const canvas = editor.getByRole('img', { name: 'Board layout' });
    await expect(canvas.locator('[data-drawing-grid]')).toBeVisible();
    await editor.getByRole('button', { name: 'Board', exact: true }).click();
    for (const name of ['Text', 'Add cutout…', 'Hole or slot…', 'Draw round hole', 'Draw slot']) {
      await expect(page.getByRole('menuitem', { name, exact: true })).toHaveCount(0);
    }
    await page.keyboard.press('Escape');
    await editor.getByRole('button', { name: 'Draw', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Hole or slot', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Hole or slot…', exact: true }).click();
    const hole = page.getByRole('dialog', { name: 'Add hole or slot', exact: true });
    await expect(hole).toBeVisible();
    await hole.getByRole('button', { name: 'Cancel', exact: true }).click();

    const outline = canvas.locator('[data-board-profile]');
    await expect.poll(() => outline.evaluate((profile) => {
      const bounds = profile.getBoundingClientRect();
      const visible = profile.ownerSVGElement.getBoundingClientRect();
      return bounds.left > visible.left && bounds.right < visible.right &&
        bounds.top > visible.top && bounds.bottom < visible.bottom &&
        Math.abs(bounds.width / bounds.height - 100 / 80) < 0.02;
    })).toBe(true);
    const paintedOutline = await canvas.screenshot({ path: testInfo.outputPath('complete-board-grid.png') });
    const edgeCoverage = await canvas.evaluate(async (svg, png) => {
      const outline = svg.querySelector('[data-board-profile]').getBoundingClientRect();
      const viewport = svg.getBoundingClientRect();
      const bytes = Uint8Array.from(atob(png), (byte) => byte.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const raster = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = raster.getContext('2d');
      context.drawImage(bitmap, 0, 0);
      const x = (position) => Math.round((position - viewport.left) * bitmap.width / viewport.width);
      const y = (position) => Math.round((position - viewport.top) * bitmap.height / viewport.height);
      const bounds = { left: x(outline.left), right: x(outline.right), top: y(outline.top), bottom: y(outline.bottom) };
      const middleX = Math.round((bounds.left + bounds.right) / 2);
      const middleY = Math.round((bounds.top + bounds.bottom) / 2);
      const edge = (centerX, centerY, horizontal) => Array.from({ length: 9 }, (_, i) => i - 4)
        .filter((along) => [-2, -1, 0, 1, 2].some((across) => {
          const [red, green, blue] = context.getImageData(
            centerX + (horizontal ? along : across),
            centerY + (horizontal ? across : along), 1, 1,
          ).data;
          return red + green + blue < 380;
        })).length;
      return [
        edge(middleX, bounds.top, true), edge(middleX, bounds.bottom, true),
        edge(bounds.left, middleY, false), edge(bounds.right, middleY, false),
      ];
    }, paintedOutline.toString('base64'));
    expect(edgeCoverage).toEqual([9, 9, 9, 9]);

    await command('Settings...');
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
    await settings.getByRole('checkbox', { name: 'Show the grid' }).uncheck();
    await settings.getByRole('checkbox', { name: 'Snap to grid' }).uncheck();
    await settings.getByRole('radio', { name: 'User set grid spacing' }).check();
    await settings.getByRole('spinbutton', { name: 'User set grid spacing' }).fill('0.75');
    await settings.getByRole('button', { name: 'OK' }).click();
    await expect(canvas.locator('[data-drawing-grid]')).toHaveCount(0);
    await command('Settings...');
    await expect(settings.getByRole('spinbutton', { name: 'User set grid spacing' })).toHaveValue('0.75');
    await settings.getByRole('checkbox', { name: 'Show the grid' }).check();
    await settings.getByRole('button', { name: 'OK' }).click();
    await expect(canvas.locator('[data-drawing-grid]')).toBeVisible();

    await editor.getByRole('button', { name: 'Draw', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Text', exact: true }).click();
    const position = await canvas.evaluate((svg) => {
      const point = new DOMPoint(30_000_000, -25_000_000).matrixTransform(svg.querySelector('[data-svg-drawing]').getScreenCTM());
      return { x: point.x, y: point.y };
    });
    await page.mouse.click(position.x, position.y);
    const text = canvas.getByRole('textbox', { name: 'Board text' });
    await expect(text).toBeFocused();
    await text.fill('COPPER');
    await canvas.screenshot({ path: testInfo.outputPath('inline-copper-text.png') });
    await text.press('Control+Enter');
    await expect(text).toHaveCount(0);
    await expect(canvas.locator('[data-board-artwork-index="0"][data-pcb-layer="F.Cu"]')).toBeVisible();
    await editor.getByRole('button', { name: 'Edit on drawing' }).click();
    await text.fill('REVISED');
    await expect(editor.getByText(/^Back to (Components|Netlist)$/)).toHaveCount(0);
    const clickAway = () => canvas.click({ position: { x: 4, y: 4 } });
    await clickAway();
    await expect(text).toHaveCount(0);
    await expect(editor.getByRole('grid', { name: 'Placed components' })).toBeVisible();

    await link('Circuits/Input.net');
    await expect(editor.getByRole('grid', { name: 'Board netlist' })).toBeVisible();
    const artwork = canvas.locator('[data-board-artwork-index="0"]');
    await expect(artwork).toHaveAttribute('pointer-events', 'visiblePainted');
    await artwork.dispatchEvent('click', { button: 0 });
    await expect(editor.getByRole('button', { name: 'Edit on drawing' })).toBeVisible();
    await expect(editor.getByText(/^Back to (Components|Netlist)$/)).toHaveCount(0);
    await clickAway();
    await expect(editor.getByRole('grid', { name: 'Board netlist' })).toBeVisible();
    const netlistRow = explorer.getByRole('button', { name: 'Netlist board.dpn', exact: true });
    const netlistChildren = netlistRow.locator('xpath=ancestor::li[1]').getByRole('button', { name: 'Input.net', exact: true });
    await expect(netlistChildren.locator('[data-circuit-link-direction="to-board"]')).toBeVisible();
    await expect(netlistRow).toHaveAttribute('data-project-file-kind', 'pcb');
    const netlistBoard = path.join(project, 'Netlist board.dpn');
    await expect.poll(() => fs.readFile(netlistBoard, 'utf8')).toContain('<CIRCUITLINK>Circuits/Input.net</CIRCUITLINK>');
    await expect.poll(() => fs.readFile(netlistBoard, 'utf8')).toMatch(/<TEXT[^>]*>REVISED<|text="REVISED"/);
    await expect.poll(() => fs.readFile(netlistBoard, 'utf8')).toContain('grid_nm="750000"');
    await fs.writeFile(netlistFile, netlist('R2'));
    await expect.poll(() => fs.readFile(netlistBoard, 'utf8')).toContain('reference="R2"');
    await fs.writeFile(netlistFile, netlist('R3'));
    await command('Refresh linked circuit');
    await expect.poll(() => fs.readFile(netlistBoard, 'utf8')).toContain('reference="R3"');
    await expect.poll(() => fs.readFile(netlistFile, 'utf8')).toBe(netlist('R3'));
    await editor.getByRole('button', { name: 'Board', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: 'Edit PCB references…' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Close Netlist board.dpn', exact: true }).click();
    await expect(netlistChildren.locator('[data-circuit-link-direction="to-board"]')).toBeVisible();

    await createBoard('Schematic board.dpn');
    await link('Circuits/Source.dsn');
    await explorer.getByRole('button', { name: 'Circuits', exact: true }).click();
    const schematicRow = explorer.getByRole('button', { name: 'Source.dsn', exact: true });
    await expect(schematicRow).toHaveAttribute('data-project-file-kind', 'schematic');
    const boardChild = schematicRow.locator('xpath=ancestor::li[1]').getByRole('button', { name: 'Schematic board.dpn', exact: true });
    await expect(boardChild.locator('[data-circuit-link-direction="both"]')).toBeVisible();
    expect((await boardChild.boundingBox()).x).toBeGreaterThan((await schematicRow.boundingBox()).x);
    const schematicBoard = path.join(project, 'Schematic board.dpn');
    await expect.poll(() => fs.readFile(schematicBoard, 'utf8')).toContain('<CIRCUITLINK>Circuits/Source.dsn</CIRCUITLINK>');
    await command('Edit PCB references…');
    const references = page.getByRole('dialog', { name: 'Edit PCB references' });
    await references.getByRole('textbox', { name: 'R1', exact: true }).fill('R7');
    await references.getByRole('button', { name: 'Apply' }).click();
    await expect.poll(() => fs.readFile(schematicFile, 'utf8')).toMatch(/value="R7"[^>]*description="Ref"|description="Ref"[^>]*value="R7"/);
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => fs.readFile(schematicBoard, 'utf8')).toContain('reference="R7"');
    const savedSchematic = await fs.readFile(schematicFile, 'utf8');
    await fs.writeFile(schematicFile, savedSchematic.replace('value="R7"', 'value="R8"'));
    await expect.poll(() => fs.readFile(schematicBoard, 'utf8')).toContain('reference="R8"');

    await createBoard('Compressed schematic board.dpn');
    await link('Circuits/LED.dzn');
    await expect.poll(() => fs.readFile(path.join(project, 'Compressed schematic board.dpn'), 'utf8'))
      .toContain('<CIRCUITLINK>Circuits/LED.dzn</CIRCUITLINK>');
  } finally {
    await page.close();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(workspace, { recursive: true, force: true });
  }
});
