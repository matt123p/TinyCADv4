import { test, expect } from '@playwright/test';
import { serveLayoutApp } from './serve-app.mjs';
import { readFile } from 'node:fs/promises';

let app;
test.beforeAll(async () => { test.setTimeout(120000); app = await serveLayoutApp(); });
test.afterAll(async () => { await app?.close(); });

test.beforeEach(async ({ page }) => {
  // File picker only: drawing parsing, save serialization and the app are real.
  await page.addInitScript(() => {
    const xml = `<TinyCADSheets><TinyCAD><NAME>Layout test</NAME>
      <DETAILS><Size width="1455" height="1020"/><GRID spacing="50" snap="1"/></DETAILS>
      <FONT id="0"><HEIGHT>-10</HEIGHT><FACENAME>Arial</FACENAME><WEIGHT>400</WEIGHT><ITALIC>0</ITALIC></FONT>
      <WIRE a="100,100" b="300,100"/><WIRE a="300,100" b="300,300"/><WIRE a="300,100" b="500,100"/>
      <LABEL pos="101,100" direction="3" style="0" font="0">SIGNAL</LABEL>
      <WIRE a="800,500" b="1000,500"/><LABEL pos="801,500" direction="3" style="0" font="0">FIXED</LABEL>
      </TinyCAD></TinyCADSheets>`;
    const handle = {
      name: 'Layout.dsn', kind: 'file',
      getFile: async () => new File([window.layoutDrawingXML ?? xml], 'Layout.dsn', { type: 'application/xml' }),
      createWritable: async () => ({ write: async value => { window.savedLayout = value; }, close: async () => {} }),
    };
    window.showOpenFilePicker = async () => [handle];
    window.showSaveFilePicker = async () => handle;
    window.layoutWorkerErrors = [];
    const OriginalWorker = window.Worker;
    window.Worker = class extends OriginalWorker {
      constructor(...args) {
        super(...args);
        this.addEventListener('error', event => window.layoutWorkerErrors.push(event.message));
      }
    };
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.testErrors = errors;
  await page.route('**/api/cloud-storage/**', (route) => route.fulfill({
    status: route.request().method() === 'OPTIONS' ? 204 : route.request().url().endsWith('/disconnect') ? 404 : 401,
    headers: cloudTestHeaders(page),
  }));
  await page.goto(app.baseURL);
  await expect(page.getByRole('button', { name: 'Auto-layout', exact: true })).toBeVisible();
});

test.afterEach(async ({ page }) => {
  expect(page.testErrors).toEqual([]);
  expect(await page.evaluate(() => window.layoutWorkerErrors)).toEqual([]);
});

const snapshot = page => page.evaluate(() => window.layoutTest.snapshot());
const dialog = page => page.getByRole('dialog');
const openDialog = page => page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
async function clickFileMenuItem(page, name) {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}
async function openCloudFileDialog(page) {
  await clickFileMenuItem(page, 'Open Cloud File');
  return page.getByRole('dialog', { name: 'Open Cloud File', exact: true });
}
async function openLocalFile(page) {
  await clickFileMenuItem(page, 'Open File');
}
async function openDrawing(page, name = 'Layout test') {
  await openLocalFile(page);
  await expect.poll(async () => (await snapshot(page)).drawing.sheets[0].name).toBe(name);
}
async function runLayout(page, timeout = 10000) {
  await dialog(page).getByRole('button', { name: 'Preview', exact: true }).click();
  const apply = dialog(page).getByRole('button', { name: 'Apply', exact: true });
  await expect(apply).toBeEnabled({ timeout });
  await apply.click();
  await expect(dialog(page)).toHaveCount(0, { timeout });
}
function geometry(items) {
  return items.map(({ _id, NodeName, point, d_points, rotation, text }) => ({ _id, NodeName, point, d_points, rotation, text }));
}

for (const fixture of ['amplifier.dsn', 'amplifier-with-pin-loops.dsn']) {
  test(`the real worker leaves the amplifier transistor pins clean: ${fixture}`, async ({ page }) => {
    test.setTimeout(60000);
    const xml = await readFile(new URL('../fixtures/' + fixture, import.meta.url), 'utf8');
    await page.evaluate(xml => { window.layoutDrawingXML = xml; }, xml);
    await openDrawing(page, 'Sheet');
    await openDialog(page);
    await dialog(page).getByRole('radio', { name: 'High', exact: true }).check();
    await runLayout(page, 30000);
    const drawing = (await snapshot(page)).drawing;
    const items = drawing.sheets[0].items;
    const transistors = items.filter(i => i.NodeName === 'symbol' &&
      i.text.some(t => t.description === 'Ref' && ['Q1', 'Q2'].includes(t.value)));
    expect(transistors).toHaveLength(2);
    for (const symbol of transistors) {
      // The fixture's NPN artwork is 40x40, rotated once, with these three anchors.
      const [x, y] = symbol.point, centre = [x - 20, y - 20];
      for (const p of [[x, y], [x, y - 40], [x - 40, y - 20]]) {
        const incident = items.filter(i => i.NodeName === 'wire' &&
          i.d_points.some(q => q[0] === p[0] && q[1] === p[1]));
        expect(incident.length).toBeGreaterThan(0);
        for (const wire of incident) {
          const q = wire.d_points.find(q => q[0] !== p[0] || q[1] !== p[1]);
          expect((q[0] - p[0]) * (p[0] - centre[0]) + (q[1] - p[1]) * (p[1] - centre[1])).toBeGreaterThan(0);
        }
      }
    }
  });
}

for (const [slug, name, duplicateReferences] of [
  ['rc-low-pass', 'RC low pass', false],
  ['nand-chain', 'NAND chain', true],
]) {
  const scope = duplicateReferences ? ' with duplicate references in Selected Items' : ' with repeated pin numbers';
  test(`Compose previews, applies, saves and reopens ${name}${scope} through the editor`, async ({ page }, info) => {
    const fixture = await readFile(new URL(`../fixtures/layout/${slug}.dsn`, import.meta.url), 'utf8');
    const xml = duplicateReferences ? fixture.replaceAll(/value="U\d+" description="Ref"/g,
      'value="U?" description="Ref"') : fixture.replaceAll('number="2"', 'number="1"');
    await page.evaluate(xml => { window.layoutDrawingXML = xml; }, xml);
    await openDrawing(page, name);
    if (duplicateReferences) await page.evaluate(() => window.layoutTest.selectAll());
    const topology = () => page.evaluate(() => window.layoutTest.nativeTopology());
    const originalTopology = await topology(), before = await snapshot(page);
    await openDialog(page);
    if (duplicateReferences)
      await expect(dialog(page).getByRole('radio', { name: 'Selected Items', exact: true })).toBeChecked();
    await dialog(page).getByRole('radio', { name: 'Compose schematic', exact: true }).check();
    await dialog(page).getByRole('button', { name: 'Preview', exact: true }).click();
    await expect(dialog(page).getByRole('img', { name: 'Verified preview' })).toBeVisible();
    expect(await snapshot(page)).toEqual(before);
    await dialog(page).screenshot({ path: info.outputPath(`${slug}-preview.png`) });
    await dialog(page).getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(dialog(page)).toHaveCount(0);
    const applied = await snapshot(page);
    expect(applied.drawing.sheets[0].items).not.toEqual(before.drawing.sheets[0].items);
    if (duplicateReferences) {
      const references = applied.drawing.sheets[0].items.filter((item) => item.NodeName === 'symbol')
        .map((item) => item.text.find((field) => field.description === 'Ref').value);
      expect(references).toEqual(['U?', 'U?', 'U?']);
    }
    expect(applied.past).toBe(before.past + 1);
    expect(await topology()).toBe(originalTopology);
    await page.getByRole('button', { name: /^Undo/ }).click();
    expect((await snapshot(page)).drawing).toEqual(before.drawing);
    await page.getByRole('button', { name: /^Redo/ }).click();
    expect((await snapshot(page)).drawing).toEqual(applied.drawing);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => page.evaluate(() => Boolean(window.savedLayout))).toBe(true);
    await page.evaluate(() => {
      window.showOpenFilePicker = async () => [{
        name: 'Reopened Compose.dsn',
        getFile: async () => new File([window.savedLayout], 'Reopened Compose.dsn'),
      }];
    });
    await openLocalFile(page);
    await expect(page.getByText('Reopened Compose.dsn', { exact: true })).toBeVisible();
    expect(await topology()).toBe(originalTopology);
  });
}

test('the web toolbar opens the TinyCAD ChatGPT add-on in a new tab', async ({ page, context }) => {
  const url = 'https://chatgpt.com/plugins/plugin_asdk_app_6afaa00040cc819194e19167c9b05694';
  await context.route(url, route => route.fulfill({ contentType: 'text/html', body: '<title>TinyCAD ChatGPT add-on</title>' }));
  const editorUrl = page.url();
  const [addOn] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('button', { name: 'ChatGPT', exact: true }).click(),
  ]);
  await expect(addOn).toHaveURL(url);
  expect(page.url()).toBe(editorUrl);
});

test('toolbar opens the explanation, scopes, levels and default settings', async ({ page }) => {
  await openDialog(page);
  await expect(dialog(page).locator('p').first()).toContainText(/components.*wires.*labels/);
  await expect(dialog(page).getByRole('radio', { name: 'Whole sheet', exact: true })).toBeChecked();
  await expect(dialog(page).getByRole('radio', { name: 'Selected Items', exact: true })).toBeDisabled();
  await expect(dialog(page).getByRole('radio', { name: 'Medium', exact: true })).toBeChecked();
  for (const [level, description] of [
    ['High', 'Allows all components to move, and adjusts wires and labels.'],
    ['Medium', 'Allows up to two large components to move, while adjusting smaller components, wires, and labels.'],
    ['Low', 'Keeps large components fixed, while adjusting smaller components, wires, and labels.'],
  ]) {
    await expect(dialog(page).getByRole('radio', { name: level, exact: true })).toHaveAccessibleDescription(description);
    await dialog(page).getByRole('radio', { name: level, exact: true }).check();
    await expect(dialog(page).getByRole('radio', { name: level, exact: true })).toBeChecked();
  }
  await expect(dialog(page).getByText("If you don't like the result, use Undo to revert the changes.", { exact: true })).toBeVisible();
});

test('a real worker reports a no-op without changing a blank drawing', async ({ page }) => {
  const before = await snapshot(page);
  await openDialog(page);
  await dialog(page).getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(dialog(page).getByRole('status')).toHaveText('No layout improvements were found.');
  const after = await snapshot(page);
  expect(after.drawing).toEqual(before.drawing);
  expect(after.drawingVersion).toBe(before.drawingVersion);
  expect(after.past).toBe(before.past);
});

for (const level of ['High', 'Medium', 'Low']) {
  test(`Selected Items at ${level} preserves everything outside the selection`, async ({ page }) => {
    await openDrawing(page);
    await page.evaluate(() => window.layoutTest.selectLabel('SIGNAL'));
    const before = await snapshot(page);
    await openDialog(page);
    await expect(dialog(page).getByRole('radio', { name: 'Selected Items', exact: true })).toBeChecked();
    await dialog(page).getByRole('radio', { name: level, exact: true }).check();
    await runLayout(page);
    const after = await snapshot(page);
    const excluded = items => items.filter(item => !before.selectedIds.includes(item._id));
    expect(excluded(after.drawing.sheets[0].items)).toEqual(excluded(before.drawing.sheets[0].items));
    expect(geometry(after.drawing.sheets[0].items)).not.toEqual(geometry(before.drawing.sheets[0].items));
    expect(after.selectedIds).toEqual(before.selectedIds);
    expect(after.past).toBe(1);
    await page.getByRole('button', { name: /^Undo/ }).click();
    expect((await snapshot(page)).drawing).toEqual(before.drawing);
    await page.getByRole('button', { name: /^Redo/ }).click();
    expect((await snapshot(page)).drawing).toEqual(after.drawing);
  });
}

test('Whole sheet overrides selection and improves both independent sections', async ({ page }) => {
  await openDrawing(page);
  await page.evaluate(() => window.layoutTest.selectLabel('SIGNAL'));
  const before = await snapshot(page);
  await openDialog(page);
  await dialog(page).getByRole('radio', { name: 'Whole sheet', exact: true }).check();
  await dialog(page).getByRole('radio', { name: 'High', exact: true }).check();
  await runLayout(page);
  const after = await snapshot(page);
  for (const text of ['SIGNAL', 'FIXED']) {
    const label = drawing => drawing.sheets[0].items.find(item => item.NodeName === 'label' && item.text === text);
    expect(label(after.drawing).point).not.toEqual(label(before.drawing).point);
  }
});

test('a selection rectangle limits layout to a subsection with several wires and labels', async ({ page }) => {
  await openDrawing(page);
  await page.evaluate(() => window.layoutTest.selectSection());
  const before = await snapshot(page);
  expect(before.selectedIds.length).toBeGreaterThanOrEqual(4);
  const fixed = before.drawing.sheets[0].items.find(item => item.NodeName === 'label' && item.text === 'FIXED');
  expect(before.selectedIds).not.toContain(fixed._id);
  await openDialog(page);
  await expect(dialog(page).getByRole('radio', { name: 'Selected Items', exact: true })).toBeChecked();
  await runLayout(page);
  const after = await snapshot(page);
  const excluded = items => items.filter(item => !before.selectedIds.includes(item._id));
  expect(excluded(after.drawing.sheets[0].items)).toEqual(excluded(before.drawing.sheets[0].items));
  expect(geometry(after.drawing.sheets[0].items)).not.toEqual(geometry(before.drawing.sheets[0].items));
});

test('auto-layout is hidden while editing library symbols', async ({ page }) => {
  await page.goto(app.baseURL + '?action=new-library');
  await expect(page.getByRole('button', { name: 'Duplicate Symbol', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Auto-layout', exact: true })).toHaveCount(0);
});

for (const running of [false, true]) {
  test(`Cancel ${running ? 'during computation' : 'before Go'} leaves the drawing and history untouched`, async ({ page }) => {
    await openDrawing(page);
    const before = await snapshot(page);
    await openDialog(page);
    if (running) {
      // Both clicks occur in one task, before any worker response can be handled.
      await dialog(page).evaluate(node => {
        const buttons = [...node.querySelectorAll('button')];
        buttons.find(button => button.textContent === 'Preview').click();
        buttons.find(button => button.textContent === 'Cancel').click();
      });
    } else await dialog(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(await snapshot(page)).toEqual(before);
    // A subsequent real run proves the terminated worker cannot interfere.
    await openDialog(page); await runLayout(page);
    expect((await snapshot(page)).past).toBe(1);
  });
}

test('Escape dismisses the dialog without changing the drawing', async ({ page }) => {
  await openDrawing(page);
  const before = await snapshot(page);
  await openDialog(page); await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  expect(await snapshot(page)).toEqual(before);
});

test('changing the document during computation discards the pending result', async ({ page }) => {
  await openDrawing(page); await openDialog(page);
  await dialog(page).evaluate(node => {
    [...node.querySelectorAll('button')].find(button => button.textContent === 'Preview').click();
    window.layoutTest.replaceSheet();
  });
  const replaced = await snapshot(page);
  await expect(dialog(page).getByRole('status')).toHaveText(
    'The sheet changed while auto-layout was running. Run it again to use the current sheet.',
  );
  expect(await snapshot(page)).toEqual(replaced);
  await runLayout(page);
});

test('saving and reopening a layout retains its native wire and label geometry', async ({ page }) => {
  await openDrawing(page); await openDialog(page); await runLayout(page);
  const laidOut = await snapshot(page);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const saved = window.savedLayout;
    return typeof saved === 'string' ? saved : saved ? new TextDecoder().decode(saved) : '';
  })).toContain('<TinyCADSheets>');
  await page.evaluate(() => {
    const xml = window.savedLayout;
    window.showOpenFilePicker = async () => [{ name: 'Reopened.dsn', getFile: async () => new File([xml], 'Reopened.dsn') }];
  });
  await openLocalFile(page);
  await expect(page.getByText('Reopened.dsn', { exact: true })).toBeVisible();
  const reopened = await snapshot(page);
  const persisted = drawing => geometry(drawing.sheets[0].items).map(({ _id, ...item }) => item);
  expect(persisted(reopened.drawing)).toEqual(persisted(laidOut.drawing));
});

test('local files use drag and drop and download saving when direct file access is unavailable', async ({ page }) => {
  const xml = await page.evaluate(async () => {
    const [handle] = await window.showOpenFilePicker();
    window.showOpenFilePicker = undefined;
    window.showSaveFilePicker = undefined;
    return (await handle.getFile()).text();
  });

  await openLocalFile(page);
  const open = page.getByRole('dialog', { name: 'Open File', exact: true });
  const sources = open.getByRole('group', { name: 'Storage provider' });
  const surface = await open.elementHandle();
  await expect(sources.getByRole('button')).toHaveText(['Local File', 'Google Drive', 'Microsoft OneDrive', 'Dropbox']);
  await sources.getByRole('button', { name: 'Google Drive', exact: true }).click();
  await expect(open.getByRole('button', { name: 'Connect to Google Drive', exact: true })).toBeEnabled();
  await sources.getByRole('button', { name: 'Local File', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  expect(await open.evaluate((node, original) => node === original, surface)).toBe(true);
  await expect(open.getByText('For a better experience, use Chrome, Edge, or a Chromium-based browser.')).toBeVisible();
  const target = open.getByRole('group', { name: 'Drop a TinyCAD file' });
  const drop = (name, content) => target.evaluate((element, { name, content }) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([content], name));
    element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
  }, { name, content });

  await drop('Wrong file.txt', 'not a drawing');
  await expect(open.getByRole('alert')).toContainText('Choose one TinyCAD file');
  await drop('Dropped drawing.dsn', xml);
  await expect(open).toHaveCount(0);
  await expect(page.getByText('Dropped drawing.dsn', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save As', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Save As…' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Open Cloud File', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await openDialog(page);
  await runLayout(page);
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const download = await downloaded;
  const name = download.suggestedFilename();
  expect(name).toMatch(/^Dropped drawing\.d[sz]n$/);
  const content = await readFile(await download.path());
  if (name.endsWith('.dzn')) expect(content.subarray(0, 2).toString()).toBe('PK');
  else expect(content.toString()).toContain('<TinyCADSheets>');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
});

test('the local file drop dialog uses the selected language', async ({ page }) => {
  await page.getByRole('button', { name: 'Language menu' }).click();
  await page.getByRole('menuitemradio', { name: 'Français' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');

  await page.evaluate(() => {
    window.showOpenFilePicker = undefined;
    window.showSaveFilePicker = undefined;
  });
  await page.getByRole('button', { name: 'Fichier', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Ouvrir un fichier', exact: true }).click();
  await page.getByRole('dialog', { name: 'Ouvrir un fichier', exact: true })
    .getByRole('button', { name: 'Fichier local', exact: true }).click();

  const open = page.getByRole('dialog', { name: 'Ouvrir un fichier', exact: true });
  const target = open.getByRole('group', { name: 'Déposer un fichier TinyCAD' });
  await expect(target.getByText('Glissez un schéma ou une bibliothèque TinyCAD ici')).toBeVisible();
  await expect(open.getByText(/utilisez Chrome, Edge ou un navigateur basé sur Chromium/)).toBeVisible();
  await target.getByRole('button', { name: 'Choisir un fichier' }).focus();
  await open.locator('input[type=file]').setInputFiles({
    name: 'wrong.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('invalid file'),
  });
  await expect(open.getByRole('alert')).toContainText('Choisissez un seul fichier TinyCAD');
  await open.getByRole('button', { name: 'Annuler' }).click();
  await expect(open).toHaveCount(0);

  await page.getByRole('button', { name: 'Fichier', exact: true }).click();
  await page.route('**/api/cloud-storage/google/session', (route) => {
    const headers = cloudTestHeaders(page);
    return route.fulfill({ status: route.request().method() === 'OPTIONS' ? 204 : 401, headers });
  });
  await page.getByRole('menuitem', { name: 'Ouvrir un projet…', exact: true }).click();
  const source = page.getByRole('dialog', { name: 'Ouvrir un projet', exact: true });
  await source.getByRole('button', { name: 'Se connecter à Google Drive', exact: true }).click();
  const signIn = page.getByRole('dialog', { name: 'Se connecter à Google Drive' });
  await expect(signIn.getByRole('button', { name: 'Se connecter', exact: true })).toBeVisible();
  await signIn.getByRole('button', { name: 'Annuler' }).click();
  await expect(signIn).toHaveCount(0);
  await expect(source.getByRole('button', { name: 'Se connecter à Google Drive', exact: true })).toBeEnabled();
});

function cloudTestHeaders(page) {
  return {
    'Access-Control-Allow-Origin': new URL(page.url()).origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Headers': 'X-TinyCAD-Cloud, Content-Type, If-Match, Dropbox-API-Arg',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    'Access-Control-Expose-Headers': 'ETag',
  };
}

test('OneDrive opens a project from the signed-out picker and restores recents after reload', async ({ page }) => {
  await page.route('**/api/cloud-storage/**', route => {
    const request = route.request();
    const headers = cloudTestHeaders(page);
    const status = request.method() === 'OPTIONS' ? 204 : request.url().endsWith('/disconnect') ? 404 : 401;
    return route.fulfill({ status, headers });
  });
  const folder = { id: 'folder-id', name: 'Remote project', folder: {}, eTag: 'folder-v1', parentReference: { id: 'root' } };
  let signedIn = false;
  let uploaded = false;
  let design;
  const file = { id: 'uploaded-id', name: 'Uploaded.txt', file: { mimeType: 'text/plain' } };
  const root = { id: 'root', name: 'OneDrive', folder: {}, eTag: 'root-v1' };
  await page.route('**/api/cloud-storage/onedrive/**', async (route) => {
    const request = route.request();
    const headers = cloudTestHeaders(page);
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    expect(request.headers()['x-tinycad-cloud']).toBe('1');
    const suffix = new URL(request.url()).pathname.split('/onedrive/').pop();
    if (suffix === 'start') {
      signedIn = true;
      return route.fulfill({ headers, json: { url: 'about:blank' } });
    }
    if (suffix === 'files/me/drive/items/folder-id:/New%20File.dsn:/content' && request.method() === 'PUT') {
      design = { id: 'design-id', name: 'New File.dsn', file: {}, parentReference: { id: folder.id } };
      return route.fulfill({ headers, json: design });
    }
    if (suffix === 'files/me/drive/items/design-id' && request.method() === 'PATCH') {
      design = { ...design, name: request.postDataJSON().name };
      return route.fulfill({ headers, json: design });
    }
    if (suffix === 'session' && !signedIn) return route.fulfill({ status: 401, headers });
    const payload = {
      session: { account: { id: 'test-one-drive', name: 'Test' } },
      'files/me/drive/root': root,
      'files/me/drive/root/children': { value: [folder] },
      'files/me/drive/items/folder-id': folder,
      'files/me/drive/items/folder-id/children': { value: [design, uploaded && file].filter(Boolean) },
    }[suffix];
    return route.fulfill({ status: payload ? 200 : 404, headers, json: payload ?? {} });
  });

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Open project…', exact: true }).click();
  await page.getByRole('dialog', { name: 'Open Project' }).getByRole('button', { name: 'Microsoft OneDrive' }).click();
  const picker = page.getByRole('dialog', { name: 'Open Project' });
  await expect(picker.getByText('In TinyCAD Web, a project must be a folder in cloud storage.')).toBeVisible();
  await picker.getByRole('button', { name: 'Connect to Microsoft OneDrive', exact: true }).click();
  const signIn = page.getByRole('dialog', { name: 'Connect to Microsoft OneDrive', exact: true });
  await signIn.getByRole('button', { name: 'Sign in', exact: true }).click();
  const folderRow = page.getByText(folder.name, { exact: true });
  await folderRow.dblclick();
  await expect(page.getByRole('navigation', { name: 'Project views' })).toBeVisible();
  const explorer = page.getByRole('region', { name: 'Project Files' });
  await expect(explorer).toContainText('Remote project');
  await page.locator('.project-sidebar-toggle').click();
  await expect(explorer).toBeHidden();
  await expect(page.getByRole('button', { name: 'New Design', exact: true })).toBeVisible();
  await page.locator('.project-sidebar-toggle').click();
  await expect(explorer.getByText('Drop files here to add them to the project.')).toBeVisible();
  const create = explorer.getByRole('button', { name: 'or click here to create a new file', exact: true });
  await create.press('Enter');
  const filename = explorer.getByRole('textbox', { name: 'Rename New File.dsn', exact: true });
  await expect(filename).toBeFocused();
  await filename.fill('Main.dsn');
  await filename.press('Enter');
  await expect(explorer.getByText('Main.dsn', { exact: true })).toBeVisible();
  await expect(create).toHaveCount(0);
  await expect(explorer.getByText(file.name, { exact: true })).toHaveCount(0);
  uploaded = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(explorer.getByText(file.name, { exact: true })).toBeVisible();
  await expect(explorer.getByText('Microsoft OneDrive · Test', { exact: true })).toBeVisible();
  const topbar = page.locator('.top-bar-right');
  await expect(topbar.getByText('Microsoft OneDrive · Test', { exact: true })).toBeVisible();

  const fileMenu = page.getByRole('button', { name: 'File', exact: true });
  await fileMenu.click();
  await expect(page.getByRole('menuitem', { name: 'Open File', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Open Cloud File', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Open project…', exact: true })).toBeVisible();

  await page.reload();
  await expect(topbar.getByText('Microsoft OneDrive · Test', { exact: true })).toBeVisible();
  await fileMenu.click();
  await expect(page.getByRole('menuitem', { name: 'Open File', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Open Cloud File', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Recent projects', exact: true }).hover();
  const recentProject = page.getByRole('menuitem', { name: folder.name, exact: true });
  await expect(recentProject.getByTitle('Microsoft OneDrive', { exact: true })).toBeVisible();
  await recentProject.click();
  await expect(explorer.getByText(folder.name, { exact: true })).toBeVisible();
  await expect(explorer.getByText(file.name, { exact: true })).toBeVisible();
});

test('refocusing a Google Drive project drops stale Dropbox folder paths without prompting', async ({ page }) => {
  const folderMime = 'application/vnd.google-apps.folder';
  const project = { id: 'drive-project', name: 'Drive project', mimeType: folderMime, parents: ['root'] };
  const folder = { id: 'parts-folder', name: 'Parts', mimeType: folderMime, parents: [project.id] };
  const filename = 'Updated parts list.txt';
  let showUpdatedFile = false;
  let dropboxSessionRequests = 0;
  await page.route('**/api/cloud-storage/**', route => {
    const request = route.request();
    const headers = cloudTestHeaders(page);
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const url = new URL(request.url());
    if (url.pathname.endsWith('/dropbox/session')) dropboxSessionRequests++;
    if (url.pathname.endsWith('/disconnect')) return route.fulfill({ status: 204, headers });
    if (url.pathname.endsWith('/google/session'))
      return route.fulfill({ headers, json: { account: { id: 'drive-refresh', name: 'Drive User' } } });
    if (!url.pathname.endsWith('/google/files/drive/v3/files'))
      return route.fulfill({ status: 401, headers });
    const parent = url.searchParams.get('q')?.match(/^'([^']+)' in parents/)?.[1];
    const files = {
      root: [project],
      [project.id]: [folder],
      [folder.id]: showUpdatedFile
        ? [{ id: 'parts-list', name: filename, mimeType: 'text/plain', parents: [folder.id] }]
        : [],
    };
    return route.fulfill({ headers, json: { files: files[parent] ?? [] } });
  });

  await page.evaluate(() => {
    localStorage.setItem('tinycad.projectFolders./Drive project',
      JSON.stringify(['dropbox:/Old project/Parts', '/Drive project/Parts']));
  });
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Open project…', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Open Project', exact: true });
  await picker.getByRole('button', { name: 'Drive project', exact: true }).click();
  await picker.getByRole('button', { name: 'Open Project', exact: true }).click();
  const explorer = page.getByRole('region', { name: 'Project Files' });
  await expect(explorer.getByRole('button', { name: 'Parts', exact: true })).toHaveAttribute('aria-expanded', 'true');

  showUpdatedFile = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(explorer.getByText(filename, { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Connect to Dropbox' })).toHaveCount(0);
  expect(dropboxSessionRequests).toBe(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('tinycad.projectFolders./Drive project'))))
    .toEqual(['/Drive project/Parts']);
});

test('Dropbox opens and saves a drawing through the proxy', async ({ page }) => {
  const xml = await page.evaluate(async () => (await (await window.showOpenFilePicker())[0].getFile()).text());
  let revision = 'r1';
  let saved;
  let finishUpload;
  const uploadAllowed = new Promise(resolve => { finishUpload = resolve; });
  const entry = () => ({ '.tag': 'file', id: 'id:abc', name: 'Dropbox drawing.dsn', path_display: '/Dropbox drawing.dsn', rev: revision, size: xml.length });
  await page.route('**/api/cloud-storage/dropbox/**', async (route) => {
    const request = route.request();
    const headers = cloudTestHeaders(page);
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    expect(request.headers().authorization).toBeUndefined();
    const suffix = new URL(request.url()).pathname.split('/dropbox/').pop();
    if (suffix === 'files/files/download') return route.fulfill({ status: 200, headers, body: xml });
    if (suffix === 'files/files/upload') {
      const args = JSON.parse(request.headers()['dropbox-api-arg']);
      expect(args.mode.update).toBe('r1');
      expect(args.path).toBe('/Dropbox drawing.dsn');
      await uploadAllowed;
      saved = request.postDataBuffer();
      revision = 'r2';
      return route.fulfill({ status: 200, headers, json: entry() });
    }
    const payload = {
      session: { account: { id: 'test-dropbox', name: 'Test' } },
      'files/files/list_folder': { entries: [entry()], has_more: false },
      'files/files/get_metadata': entry(),
    }[suffix];
    return route.fulfill({ status: payload ? 200 : 404, headers, json: payload ?? {} });
  });
  const picker = await openCloudFileDialog(page);
  await picker.getByRole('button', { name: 'Dropbox', exact: true }).click();
  await expect(picker.getByRole('navigation', { name: 'Current folder' })).toHaveText('Dropbox');
  const files = picker.getByRole('list', { name: 'Files and folders' });
  await files.getByRole('button', { name: 'Dropbox drawing.dsn', exact: true }).click();
  await picker.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByText('Dropbox drawing.dsn', { exact: true })).toBeVisible();
  await openDialog(page);
  await runLayout(page);
  const topbar = page.locator('.top-bar');
  const activity = topbar.getByRole('status');
  const resistors = topbar.locator('.topbar-cloud-resistor');
  const resistorAnimation = () => resistors.first().evaluate(node => getComputedStyle(node).animationName);
  try {
    await expect(activity).toBeEmpty();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(activity).toHaveText('Working with cloud storage…');
    await expect(resistors).toHaveCount(5);
    await expect.poll(resistorAnimation).toBe('topbar-cloud-race');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(resistorAnimation).toBe('none');
    await expect(resistors.first()).toBeVisible();
    await expect(resistors.nth(1)).toBeHidden();
    await expect.poll(() => topbar.evaluate(node => getComputedStyle(node, '::before').backgroundImage))
      .toContain('radial-gradient');
  } finally {
    finishUpload();
  }
  await expect.poll(() => saved?.toString()).toContain('<TinyCADSheets>');
  await expect(activity).toBeEmpty();
  await expect(resistors).toHaveCount(0);
});

test('Google sign-in requests Open with installation and opens Drive without a browser token', async ({ page, context }) => {
  const root = { id: 'root', name: 'My Drive', mimeType: 'application/vnd.google-apps.folder', version: 'root-v1' };
  let authorized = false;
  let installRequested;
  let legacyScripts = 0;
  context.on('request', (request) => {
    if (/accounts\.google\.com\/gsi|apis\.google\.com\/js/.test(request.url())) legacyScripts++;
  });
  await context.route('https://accounts.google.com/o/oauth2/v2/auth?**', async (route) => {
    authorized = true;
    await route.fulfill({ body: 'Mock provider consent' });
  });
  await page.route('**/api/cloud-storage/**/disconnect', route =>
    route.fulfill({
      status: route.request().method() === 'OPTIONS' ? 204 : 200,
      headers: cloudTestHeaders(page),
    }));
  await page.route('**/api/cloud-storage/google/**', async (route) => {
    const request = route.request();
    const headers = cloudTestHeaders(page);
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    expect(request.headers().authorization).toBeUndefined();
    const url = new URL(request.url());
    const path = url.pathname.split('/google/').pop();
    if (path === 'session') return route.fulfill({ headers, status: authorized ? 200 : 401,
      json: authorized ? { account: { id: 'test-drive', name: 'Test' }, installation: false } : {} });
    if (path === 'start') {
      installRequested = url.searchParams.get('install');
      return route.fulfill({ headers, json: { url: 'https://accounts.google.com/o/oauth2/v2/auth?state=fake' } });
    }
    return route.fulfill({ status: 200, headers, json: path.endsWith('/root') ? root : { files: [] } });
  });
  const picker = await openCloudFileDialog(page);
  const sources = picker.getByRole('group', { name: 'Storage provider' });
  await expect(sources.getByRole('button')).toHaveText(['Google Drive', 'Microsoft OneDrive', 'Dropbox']);
  const surface = await picker.elementHandle();
  await sources.getByRole('button', { name: 'Microsoft OneDrive' }).click();
  await expect(picker.getByRole('button', { name: 'Connect to Microsoft OneDrive', exact: true })).toBeEnabled();
  expect(await picker.evaluate((node, original) => node === original, surface)).toBe(true);
  await sources.getByRole('button', { name: 'Google Drive' }).click();
  expect(await picker.evaluate((node, original) => node === original, surface)).toBe(true);
  const files = picker.getByRole('group', { name: 'Files and folders' });
  await expect(files).toBeDisabled();
  await expect(picker.getByRole('button', { name: 'Up', exact: true })).toBeDisabled();
  await expect(picker.getByRole('button', { name: 'Open', exact: true })).toBeDisabled();
  const connect = picker.getByRole('button', { name: 'Connect to Google Drive', exact: true });
  await connect.click();
  const signIn = page.getByRole('dialog', { name: 'Connect to Google Drive', exact: true });
  await signIn.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(connect).toBeEnabled();
  await expect(files).toBeDisabled();
  await connect.click();
  await signIn.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(files).toBeEnabled();
  await expect(picker.getByRole('navigation', { name: 'Current folder' })).toHaveText('My Drive');
  expect(authorized).toBe(true);
  expect(installRequested).toBe('true');
  await picker.getByRole('button', { name: 'Cancel', exact: true }).click();
  const reopened = await openCloudFileDialog(page);
  await expect(reopened.getByRole('navigation', { name: 'Current folder' })).toHaveText('My Drive');
  await expect(reopened.getByRole('button', { name: 'Connect to Google Drive', exact: true })).toHaveCount(0);
  await reopened.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Google Drive · Test', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Disconnect Google Drive', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Enable Open with in Google Drive' })).toHaveCount(0);
  expect(legacyScripts).toBe(0);
});


test('Google Drive restores recents and shows provider icons in the welcome dialog and File menu', async ({ page }) => {
  const project = {
    id: 'google-project', name: 'Saved Drive project',
    mimeType: 'application/vnd.google-apps.folder', parents: ['root'],
  };
  const drawing = { id: '/Saved drawing.dsn', name: 'Saved drawing.dsn' };
  await page.evaluate(({ project, drawing }) => {
    localStorage.setItem('tinycad.drive-project.drive-recent', JSON.stringify(['/' + project.name]));
    localStorage.setItem('tinycad.recentDrawings.["google","drive-recent"]', JSON.stringify([drawing]));
  }, { project, drawing });

  let sessionRequests = 0;
  await page.route('**/api/cloud-storage/google/**', async (route) => {
    const request = route.request();
    const headers = cloudTestHeaders(page);
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const url = new URL(request.url());
    if (url.pathname.endsWith('/session')) {
      sessionRequests++;
      return route.fulfill({ headers, json: { account: { id: 'drive-recent', name: 'Drive User' } } });
    }
    expect(url.pathname).toContain('/files/drive/v3/files');
    return route.fulfill({ headers, json: {
      files: url.searchParams.get('q')?.includes("'root' in parents") ? [project] : [],
    } });
  });

  await page.reload();
  await expect(page.locator('.top-bar-right').getByText('Google Drive · Drive User')).toBeVisible();
  await page.getByRole('button', { name: 'Open Example', exact: true }).click();
  const welcome = page.getByRole('dialog', { name: /TinyCAD/ });
  await expect(welcome.getByRole('button', { name: 'Open project ' + project.name })
    .getByTitle('Google Drive', { exact: true })).toBeVisible();
  await expect(welcome.getByRole('button', { name: drawing.name, exact: true })
    .getByTitle('Google Drive', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(welcome).toHaveCount(0);

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Recent projects', exact: true }).hover();
  await expect(page.getByRole('menuitem', { name: project.name, exact: true })
    .getByTitle('Google Drive', { exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Open Recent', exact: true }).hover();
  await expect(page.getByRole('menuitem', { name: drawing.name, exact: true })
    .getByTitle('Google Drive', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Connect to Google Drive' })).toHaveCount(0);
  expect(sessionRequests).toBe(1);
});

test('Amplifier waits for a provider and a new project folder before copying files', async ({ page }) => {
  const exampleRoot = new URL('../../../bundled-examples/', import.meta.url);
  const catalog = JSON.parse(await readFile(new URL('config.json', exampleRoot), 'utf8'));
  const group = catalog.groups.find(({ id }) => id === 'electronics');
  const example = group.examples.find(({ id }) => id === 'stereo-transistor-amplifier');
  await page.route('**/bundled-examples/**', async (route) => {
    const resource = decodeURIComponent(new URL(route.request().url()).pathname.split('/bundled-examples/')[1]);
    if (resource === 'config.json')
      return route.fulfill({ json: { ...catalog, groups: [{ ...group, examples: [example] }] } });
    return route.fulfill({ body: await readFile(new URL(resource, exampleRoot)) });
  });

  const existing = { id: 'existing', name: 'Taken', folder: {}, eTag: 'existing' };
  const root = { id: 'root', name: 'OneDrive', folder: {}, eTag: 'root' };
  const files = new Map();
  let destination;
  let cloudRequests = 0;
  await page.route('**/api/cloud-storage/onedrive/**', async (route) => {
    const request = route.request();
    const headers = cloudTestHeaders(page);
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    cloudRequests++;
    const suffix = decodeURIComponent(new URL(request.url()).pathname.split('/onedrive/').pop());
    if (suffix === 'session') return route.fulfill({ headers, json: { account: { id: 'amplifier-test', name: 'Example Tester' } } });
    if (suffix === 'files/me/drive/root') return route.fulfill({ headers, json: root });
    if (suffix === 'files/me/drive/root/children') {
      if (request.method() === 'POST') {
        destination = { id: 'destination', name: request.postDataJSON().name, folder: {}, eTag: 'destination' };
        return route.fulfill({ headers, json: destination });
      }
      return route.fulfill({ headers, json: { value: destination ? [existing, destination] : [existing] } });
    }
    if (suffix === 'files/me/drive/items/destination/children')
      return route.fulfill({ headers, json: { value: [...files.values()].map(({ entry }) => entry) } });
    if (suffix.startsWith('files/me/drive/items/destination:/') && request.method() === 'PUT') {
      const name = suffix.split(':/')[1];
      const entry = { id: 'example-file-' + files.size, name, eTag: name, file: { mimeType: 'application/octet-stream' } };
      const bytes = request.postDataBuffer();
      entry.size = bytes.length;
      files.set(entry.id, { entry, bytes });
      return route.fulfill({ headers, json: entry });
    }
    const file = files.get(suffix.split('/')[4]);
    if (file) {
      if (suffix.endsWith('/content')) return route.fulfill({ headers, body: file.bytes });
      return route.fulfill({ headers, json: file.entry });
    }
    return route.fulfill({ status: 404, headers });
  });

  await page.getByRole('button', { name: 'Open Example', exact: true }).click();
  const welcome = page.getByRole('dialog', { name: /TinyCAD/ });
  await welcome.getByRole('button', { name: group.title, exact: true }).click();
  await welcome.getByRole('button', { name: example.title, exact: true }).click();
  await welcome.getByRole('button', { name: 'Open project', exact: true }).click();
  const providerPicker = page.getByRole('dialog', { name: 'Open Project', exact: true });
  await expect(providerPicker.getByRole('button', { name: 'Google Drive' })).toBeVisible();
  await expect(providerPicker.getByRole('button', { name: 'Dropbox' })).toBeVisible();
  expect(cloudRequests).toBe(0);
  await providerPicker.getByRole('button', { name: 'Microsoft OneDrive' }).click();

  const newProject = page.getByRole('dialog', { name: 'New project', exact: true });
  await newProject.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(welcome.getByRole('heading', { name: example.title, exact: true, level: 2 })).toBeVisible();
  expect(destination).toBeUndefined();
  expect(files.size).toBe(0);
  await welcome.getByRole('button', { name: 'Open project', exact: true }).click();
  await providerPicker.getByRole('button', { name: 'Microsoft OneDrive' }).click();

  const name = newProject.getByRole('textbox', { name: 'New project name' });
  await expect(name).toHaveValue('Amplifier Example');
  expect(destination).toBeUndefined();
  expect(files.size).toBe(0);
  const create = newProject.getByRole('button', { name: 'Create and open' });
  await name.fill(existing.name);
  await create.click();
  await expect(newProject.getByRole('alert')).toHaveText('A file or folder already has that name.');
  expect(files.size).toBe(0);

  await name.fill('My amplifier project');
  await create.click();
  const explorer = page.getByRole('region', { name: 'Project Files' });
  await expect(explorer.getByText('My amplifier project', { exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Project views' })).toBeVisible();
  await expect(explorer.getByText('Mono amplifier.dsn', { exact: true })).toBeVisible();
  expect(destination.name).toBe('My amplifier project');
  expect([...files.values()].map(({ entry }) => entry.name).sort()).toEqual(
    [example.path, ...example.project.files].map((resource) => resource.split('/').at(-1)).sort(),
  );
});
