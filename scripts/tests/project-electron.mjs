import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { _electron, expect } from 'playwright/test';

const repository = fileURLToPath(new URL('../../', import.meta.url));
const scratch = await mkdtemp(
  path.join(await realpath(os.tmpdir()), 'tinycad-project-electron-'),
);
const project = path.join(scratch, 'project');
const profile = path.join(scratch, 'profile');
const git = (...args) =>
  execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' }).trim();
const env = { ...process.env, ELECTRON_IS_DEV: '0' };
delete env.ELECTRON_RUN_AS_NODE;
let desktop;
const errors = [];

async function launch(...files) {
  desktop = await _electron.launch({
    executablePath: env.TINYCAD_TEST_ELECTRON,
    // A trailing backslash escapes the closing quote in Windows launch arguments.
    args: [path.resolve(repository), `--user-data-dir=${profile}`, '--no-sandbox', ...files],
    env,
  });
  const page = await desktop.firstWindow();
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.locator('.page-container').waitFor();
  return page;
}

const tableFixtures = [
  ['Comma.csv', ','],
  ['Semicolon.csv', ';'],
  ['Pipe.csv', '|'],
  ['Tabs.tsv', '\t'],
  ['Caret.csv', '^'],
];
const sourceFixtures = [
  ['Gate.VHD', 'entity Gate is end Gate;\n', '.hljs-keyword', 'entity'],
  ['Circuit.vhdl', '-- Test VHDL\narchitecture rtl of Circuit is\nbegin\nend rtl;\n', '.hljs-comment', '-- Test VHDL'],
  ['Config.json', '{"label":"demo","enabled":true}', '.hljs-attr', '"label"'],
  ['Parts.xml', '<parts><part id="a"/></parts>', '.hljs-name', 'parts'],
  ['Config.yaml', 'label: demo\nenabled: true\n', '.hljs-attr', 'label:'],
  ['README', 'Plain extensionless text'],
  ['UTF16.txt', Buffer.from('\ufeffPlain text in UTF-16\r\n', 'utf16le')],
];

try {
  await mkdir(project);
  const marker = path.join(project, '.tcproject');
  const pdf = new PDFDocument();
  const pdfOutput = pdf.pipe(createWriteStream(path.join(project, 'Datasheet.pdf')));
  pdf.text('Project PDF preview').addPage().text('Second page').end();
  await Promise.all([
    finished(pdfOutput),
    copyFile(
      path.join(repository, 'examples/simulation/voltage-divider.dzn'),
      path.join(project, 'Divider.dzn'),
    ),
    copyFile(
      path.join(repository, 'examples/simulation/rc-charging.dzn'),
      path.join(project, 'Charging.dzn'),
    ),
    writeFile(path.join(project, 'Notes.md'), '# Initial\n'),
    writeFile(
      path.join(project, 'Long table.csv'),
      'Part,Description\r\n' + Array.from({ length: 125 }, (_, index) =>
        `P${index + 1},Part ${index + 1}\r\n`).join(''),
    ),
    writeFile(path.join(project, 'tCad2.dzn'), ''),
    writeFile(
      path.join(project, 'Preview.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
    ),
    writeFile(marker, '{}\n'),
    ...sourceFixtures.map(([name, content]) =>
      writeFile(path.join(project, name), content),
    ),
    ...tableFixtures.map(([name, separator]) =>
      writeFile(
        path.join(project, name),
        `Part${separator}Description\r\n001${separator}"first${separator}value\r\nsecond ""line"""\r\n`,
      ),
    ),
  ]);
  let page = await launch();
  await page.evaluate(() => {
    const endpoint = 'http://localhost:11434/v1';
    localStorage.setItem('tinycad.chat.settings.v1', JSON.stringify({
      provider: 'ollama', endpoint, model: 'test-local',
    }));
    localStorage.setItem('tinycad.chat.connection.v1', JSON.stringify({
      kind: 'local', provider: 'ollama', endpoint, models: ['test-local'],
    }));
  });
  await page.reload();
  const toolbarFileMenu = () =>
    page.getByRole('toolbar').getByRole('button', { name: 'File', exact: true });
  await expect(toolbarFileMenu()).toHaveCount(0);
  const welcome = page.getByRole('dialog', { name: /TinyCAD/ });
  await expect(welcome).toBeVisible();
  await desktop.evaluate(({ BrowserWindow, dialog, Menu }, folder) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [folder],
    });
    const window = BrowserWindow.getAllWindows()[0];
    const file = Menu.getApplicationMenu().items.find(
      ({ label }) => label.replaceAll('&', '') === 'File',
    );
    file.submenu.items
      .find(({ label }) => label === 'Open Project Folder…')
      .click(undefined, window);
  }, project);
  await expect(welcome).toBeHidden();

  const files = () => page.getByRole('region', { name: 'Project Files' });
  const tabs = () => page.getByLabel('Open files');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const tab = (name) => tabs().getByRole('button', { name, exact: true });
  const saveAll = () => tab('Save All');
  const open = (name) =>
    files().getByRole('button', { name, exact: true }).click();
  const edit = (name) => page.getByRole('textbox', { name: `Edit ${name}` });
  const toolbar = () => page.getByRole('toolbar', { name: 'Editor toolbar' });
  const view = (name) => page.getByRole('tab', { name, exact: true });
  const tokens = (name, token) =>
    page.getByRole('region', { name, exact: true }).locator(token);
  const menu = (...labels) =>
    desktop.evaluate(({ BrowserWindow, Menu }, labels) => {
      let items = Menu.getApplicationMenu().items;
      let target;
      for (const name of labels) {
        target = items.find(({ label }) => label.replaceAll('&', '').replace(/ \(Ctrl-[A-Z]\)$/, '') === name);
        items = target.submenu?.items;
      }
      target.click(undefined, BrowserWindow.getAllWindows()[0]);
    }, labels);

  const activityBar = () =>
    page.getByRole('navigation', { name: 'Project views' });
  const librarySearch = () =>
    page.getByPlaceholder(/Search (libraries|TinyCAD\.net)/);
  const sidebar = () =>
    page.getByRole('complementary', { name: 'Project sidebar' });
  const tabOffset = async (left) =>
    (await tabs().boundingBox()).x - (left.x + left.width);
  await expect(page.locator('.side-panel-container')).toHaveCount(1);
  await expect(files()).toBeVisible();
  await expect(toolbar()).toBeVisible();
  await expect(toolbarFileMenu()).toHaveCount(0);
  await expect(activityBar().getByRole('button').first()).toHaveAccessibleName(
    'Hide side panel',
  );
  await expect(librarySearch()).toBeHidden();
  await expect
    .poll(async () => tabOffset(await sidebar().boundingBox()))
    .toBeCloseTo(1, 0);
  await activityBar().getByRole('button', { name: 'Libraries' }).click();
  await expect(librarySearch()).toBeVisible();
  await expect(files()).toBeHidden();
  await button('Hide side panel').click();
  await expect(sidebar()).toBeHidden();
  await expect
    .poll(async () => tabOffset(await activityBar().boundingBox()))
    .toBeCloseTo(0, 0);
  await button('Show side panel').click();
  await expect(librarySearch()).toBeVisible();
  await activityBar().getByRole('button', { name: 'Git' }).click();
  await button('Initialize Repository').click();
  await expect(button('Stage new files')).toBeEnabled();
  await expect(button('Unstage project files')).toHaveCount(0);
  await expect(button('Commit (0)')).toHaveCount(0);
  await expect(button('Synchronize repository')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Changes', exact: true })).toHaveCount(0);
  await page.getByText('Add new files', { exact: true }).click();
  const additions = page.getByRole('list', { name: 'Add new files', exact: true });
  const preview = page.locator('.git-review');
  await additions.getByText('Notes.md', { exact: true }).click();
  await expect(preview.locator('pre')).toHaveText('# Initial');
  await button('Close Notes.md · New file').click();
  await additions.getByText('Divider.dzn', { exact: true }).click();
  await expect(preview.locator('.git-canvas svg .base')).toBeVisible();
  await expect(tab('Divider.dzn · New file')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.git-summary')).toHaveCount(0);
  await expect(button('Side by side')).toHaveCount(0);
  await expect(button('File history')).toHaveCount(0);
  await button('Close Divider.dzn · New file').click();
  git('config', 'user.name', 'TinyCAD Test');
  git('config', 'user.email', 'test@example.invalid');
  const firstCommit = page.getByRole('textbox', { name: 'Commit message' });
  await firstCommit.fill('Initial project');
  await button('Commit').click();
  const stageAll = page.getByRole('dialog', { name: 'Stage all and commit?' });
  await expect(stageAll).toContainText('Divider.dzn');
  await stageAll.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(git('ls-files'), '');
  await expect(firstCommit).toHaveValue('Initial project');
  await firstCommit.press('ControlOrMeta+Enter');
  await stageAll.getByRole('button', { name: 'Stage all and commit' }).click();
  await expect(page.locator('.project-source-control .project-git-graph')).toContainText('Initial project');
  assert.equal(git('log', '-1', '--format=%s'), 'Initial project');
  await button('Refresh source control').click();
  await expect(button('Stage new files')).toHaveCount(0);
  await expect(button('Stage project files')).toHaveCount(0);
  const initialBranch = git('branch', '--show-current');
  await button(`Current branch ${initialBranch}`).click();
  await page.getByRole('textbox', { name: 'Branch name' }).fill('experiment');
  await button('Create branch').click();
  await expect(button('Current branch experiment')).toBeEnabled();
  assert.equal(git('branch', '--show-current'), 'experiment');
  await button('Current branch experiment').click();
  await button(initialBranch).click();
  await expect(button('Current branch ' + initialBranch)).toBeEnabled();
  await activityBar().getByRole('button', { name: 'Files' }).click();

  await open('Config.json');
  await expect(tab('Config.json')).toHaveClass(/preview/);
  await open('Parts.xml');
  await expect(tab('Config.json')).toHaveCount(0);
  await tab('Parts.xml').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pin', exact: true }).click();
  await open('Config.json');
  await expect(tab('Parts.xml')).toBeVisible();
  await tab('Config.json').dblclick();
  await open('Config.yaml');
  await expect(tab('Config.json')).toBeVisible();
  await tab('Config.yaml').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Close All', exact: true }).click();
  await expect(tab('Config.json')).toHaveCount(0);
  await expect(tab('Parts.xml')).toBeVisible();
  await button('Close Parts.xml').click();
  await expect(page.getByText('Open a project file to get started.')).toBeVisible();
  await menu('File', 'New', 'New Design');
  await expect(tab('tCad1.dsn')).toBeVisible();

  const background = files().locator('.project-tree-background');
  await background.click({ button: 'right' });
  await expect(
    page.getByRole('menuitem', { name: 'New Folder' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');

  await menu('File', 'New', 'New Design');
  await expect(tab('tCad3.dsn')).toBeVisible();
  await menu('File', 'New', 'New Design');
  await expect(tab('tCad4.dsn')).toBeVisible();
  await button('Close tCad4.dsn').click();
  await button('Close tCad3.dsn').click();
  const toolbarHeight = (
    await page.locator('.toolbar-container:visible').boundingBox()
  ).height;
  const [pdfFrame] = await Promise.all([
    page.waitForEvent('framenavigated', (frame) =>
      frame.url().startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/')),
    open('Datasheet.pdf'),
  ]);
  await expect(page.locator('iframe[title="Datasheet.pdf"]')).toBeVisible();
  await expect(pdfFrame.locator('pdf-viewer viewer-page-selector input')).toBeVisible();
  await button('Close Datasheet.pdf').click();
  await open('Preview.svg');
  await expect(page.getByRole('img', { name: 'Preview.svg' })).toBeVisible();
  await expect(
    toolbar().getByRole('button', { name: 'Save', exact: true }),
  ).toBeDisabled();
  const chat = toolbar().getByRole('button', { name: 'Chat', exact: true });
  await desktop.evaluate(({ Menu }) => {
    const popup = Menu.prototype.popup;
    globalThis.editableContextMenus = [];
    Menu.prototype.popup = function (...args) {
      if (this.items.some(({ role }) => role === 'cut')) {
        globalThis.editableContextMenus.push(this.items.map(({ label }) =>
          label.replaceAll('&', '').split(' (')[0],
        ));
        return;
      }
      return popup.apply(this, args);
    };
  });
  const editableContextMenus = () => desktop.evaluate(() => globalThis.editableContextMenus);
  const textContextMenu = expect.arrayContaining(['Undo', 'Redo', 'Cut', 'Copy', 'Paste']);
  await chat.click();
  await expect(page.locator('#tinycad-chat')).toBeVisible();
  await expect(chat).toHaveAttribute('aria-expanded', 'true');
  const message = page.getByRole('textbox', { name: 'Message', exact: true });
  await expect(message).toBeEditable();
  await message.click({ button: 'right' });
  await expect.poll(editableContextMenus).toEqual([textContextMenu]);
  await chat.click();
  await expect(page.locator('#tinycad-chat')).toBeHidden();
  await toolbar().getByRole('button', { name: 'Language menu' }).click();
  await page.getByRole('menuitemradio', { name: 'Français', exact: true }).click();
  await page.getByRole('button', { name: 'Menu de langue' }).click();
  await page.getByRole('menuitemradio', { name: 'English', exact: true }).click();
  await expect(
    toolbar().getByRole('button', { name: 'Language menu' }),
  ).toBeVisible();
  expect(
    (await page.locator('.toolbar-container:visible').boundingBox()).height,
  ).toBe(toolbarHeight);
  await button('Zoom in').click();
  await expect(
    page.getByRole('slider', { name: 'Zoom percentage' }),
  ).toHaveAttribute('aria-valuetext', '125%');
  await button('Fit').click();
  await expect(
    page.getByRole('slider', { name: 'Zoom percentage' }),
  ).toHaveAttribute('aria-valuetext', '100%');
  await expect(saveAll()).toBeVisible();
  await activityBar().getByRole('button', { name: 'Libraries' }).click();
  await expect(librarySearch()).toBeVisible();
  await button('Hide side panel').click();
  await expect(sidebar()).toBeHidden();
  await expect(page.getByRole('img', { name: 'Preview.svg' })).toBeVisible();
  await button('Show side panel').click();
  await activityBar().getByRole('button', { name: 'Files' }).click();
  await button('Close Preview.svg').click();
  const circuitTabClass = await page
    .locator('.sheetbar:visible .sheet-heading-on')
    .getAttribute('class');

  for (const [name, content, token, expected] of sourceFixtures) {
    await open(name);
    await expect(edit(name)).toHaveValue(
      typeof content === 'string' ? content : 'Plain text in UTF-16\n',
    );
    if (token) await expect(tokens(name, token).first()).toHaveText(expected);
    if (name === 'Parts.xml') {
      const undo = toolbar().getByRole('button', { name: 'Undo' });
      const redo = toolbar().getByRole('button', { name: 'Redo' });
      await expect(undo).toBeDisabled();
      await expect(redo).toBeDisabled();
      await edit(name).fill('<updated/>');
      await expect(undo).toBeEnabled();
      await expect(redo).toBeDisabled();
      await undo.click();
      await expect(edit(name)).toHaveValue(content);
      await expect(undo).toBeDisabled();
      await expect(redo).toBeEnabled();
      await redo.click();
      await expect(edit(name)).toHaveValue('<updated/>');
      await expect(redo).toBeDisabled();
      await undo.click();
    }
    if (name === 'UTF16.txt') {
      await edit(name).fill('Revised UTF-16\n');
      await edit(name).click({ button: 'right' });
      await expect.poll(editableContextMenus).toEqual([textContextMenu, textContextMenu]);
      await menu('Edit', 'Undo');
      await expect(edit(name)).toHaveValue('Plain text in UTF-16\n');
      await menu('Edit', 'Redo');
      await expect(edit(name)).toHaveValue('Revised UTF-16\n');
      await edit(name).press('ControlOrMeta+a');
      await edit(name).press('ControlOrMeta+x');
      await expect(edit(name)).toHaveValue('');
      await edit(name).press('ControlOrMeta+v');
      await expect(edit(name)).toHaveValue('Revised UTF-16\n');
      await menu('File', 'Save');
      await expect(tab('UTF16.txt')).toBeVisible();
      assert.deepEqual(
        await readFile(path.join(project, name)),
        Buffer.from('\ufeffRevised UTF-16\r\n', 'utf16le'),
      );
    }
    await button(`Close ${name}`).click();
  }
  for (const [name, separator] of tableFixtures) {
    await open(name);
    await expect(view('Table')).toHaveAttribute('aria-selected', 'true');
    const table = page.getByRole('table', { name, exact: true });
    await expect(table.getByRole('columnheader')).toHaveText(['Part', 'Description']);
    await view('Table').press('ArrowLeft');
    await expect(view('Text')).toBeFocused();
    await expect(edit(name)).toBeEditable();
    await expect(tokens(name, '.hljs-punctuation')).toHaveCount(2);
    assert.equal(
      await tokens(name, '.hljs-punctuation').first().textContent(),
      separator,
    );
    await expect(tokens(name, '.hljs-string')).toHaveCount(1);
    await expect(view('Text')).toHaveAttribute('aria-selected', 'true');
    await expect(view('Text')).toHaveClass(circuitTabClass);
    await view('Text').press('ArrowRight');
    await expect(view('Table')).toBeFocused();
    await expect(view('Table')).toHaveAttribute('aria-selected', 'true');
    const cells = table.getByRole('row')
      .nth(1)
      .getByRole('cell');
    await expect(cells.first()).toHaveText('001');
    assert.equal(
      await cells.last().textContent(),
      `first${separator}value\nsecond "line"`,
    );
    await expect(edit(name)).toBeHidden();
    await view('Text').click();
    if (name === 'Comma.csv') {
      await edit(name).fill('Part,Description\n002,Updated\n');
      await view('Table').click();
      await expect(cells.last()).toHaveText('Updated');
      await expect(button('Undo')).toBeDisabled();
      await view('Text').click();
      await expect(button('Undo')).toBeEnabled();
      await toolbar()
        .getByRole('button', { name: 'Save', exact: true })
        .click();
      await expect(tab(name)).toBeVisible();
      assert.equal(
        await readFile(path.join(project, name), 'utf8'),
        'Part,Description\r\n002,Updated\r\n',
      );
    }
    await button(`Close ${name}`).click();
  }

  await open('Long table.csv');
  const tableRegion = page.getByRole('region', { name: 'Delimited data' });
  const header = tableRegion.getByRole('columnheader', { name: 'Part', exact: true });
  const resize = tableRegion.getByRole('separator', { name: 'Resize Part column', exact: true });
  const originalWidth = Number(await resize.getAttribute('aria-valuenow'));
  await resize.press('ArrowRight');
  await expect(resize).toHaveAttribute('aria-valuenow', String(originalWidth + 10));
  const headerTop = (await header.boundingBox()).y;
  await tableRegion.evaluate((element) => { element.scrollTop = 200; });
  await expect.poll(() => tableRegion.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect.poll(async () => (await header.boundingBox()).y).toBeCloseTo(headerTop);
  await expect.poll(() => tableRegion.evaluate((element) => {
    const outer = [element.closest('.project-document-editor'), element.closest('.project-document-area')];
    return outer.every((container) =>
      !['auto', 'scroll'].includes(getComputedStyle(container).overflowY));
  })).toBe(true);
  await button('Next').click();
  await expect(header).toBeVisible();
  await expect(tableRegion.getByRole('cell', { name: 'P101', exact: true })).toBeVisible();
  await button('Separator').click();
  await page.getByRole('menuitemradio', { name: 'Semicolon (;)', exact: true }).click();
  await expect(tableRegion.getByRole('columnheader', { name: 'Part,Description', exact: true })).toBeVisible();
  await button('Separator').click();
  await page.getByRole('menuitemradio', { name: 'Auto', exact: true }).click();
  await expect(header).toBeVisible();
  await button('Close Long table.csv').click();

  await files().getByRole('button', { name: 'Divider.dzn' }).dblclick();
  await files().getByRole('button', { name: 'Charging.dzn' }).dblclick();
  await expect(tab('Charging.dzn')).toHaveAttribute('aria-pressed', 'true');
  await expect(saveAll()).toBeVisible();
  await tab('Divider.dzn').click();
  await expect(tab('Divider.dzn')).toHaveAttribute('aria-pressed', 'true');
  const bomFile = path.join(project, 'Divider.csv');
  await menu('Tools', 'Bill of Materials');
  let bomOptions = page.getByRole('dialog', { name: 'Choose BOM columns' });
  await expect(tabs().getByRole('button', { name: 'Divider.csv •', exact: true })).toHaveCount(0);
  const quantity = bomOptions.getByRole('listitem').filter({ hasText: 'Quantity' });
  const reference = bomOptions.getByRole('listitem').filter({ hasText: 'Reference' });
  await bomOptions.evaluate(element => Promise.allSettled(element.getAnimations().map(animation => animation.finished)));
  const grip = await quantity.locator('.bom-column-grip').boundingBox();
  const target = await reference.boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 50, target.y + target.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(bomOptions.getByRole('listitem').first()).toContainText('Quantity');
  await bomOptions.getByRole('button', { name: 'Generate BOM' }).click();
  await expect(tab('Divider.csv •')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('table', { name: 'Divider.csv', exact: true })
    .getByRole('columnheader', { name: 'Reference', exact: true })).toBeVisible();
  await expect(page.locator('table.bomTable')).toHaveCount(0);
  await assert.rejects(stat(bomFile), { code: 'ENOENT' });
  await menu('File', 'Save');
  await expect(tab('Divider.csv')).toHaveAttribute('aria-pressed', 'true');
  assert.match(await readFile(bomFile, 'utf8'), /^Quantity,Reference,Name,/);
  await button('Close Divider.csv').click();
  await tab(/^Divider\.dzn(?: •)?$/).click();
  const originalDrawing = await readFile(path.join(project, 'Divider.dzn'));
  await desktop.evaluate(({ BrowserWindow, Menu }) => {
    const window = BrowserWindow.getAllWindows()[0];
    const settings = Menu.getApplicationMenu().items.find(
      ({ label }) => label.replaceAll('&', '') === 'Settings',
    );
    settings.submenu.items
      .find(({ label }) =>
        label.replaceAll('&', '').startsWith('Design Details'),
      )
      .click(undefined, window);
  });
  const details = page.getByRole('dialog', { name: 'Design Details' });
  await details
    .getByRole('textbox', { name: 'Title' })
    .fill('Project smoke test');
  await details.getByRole('button', { name: 'OK' }).click();
  await tab('Charging.dzn').click();
  await expect(tab('Divider.dzn •')).toBeVisible();

  await files().getByRole('button', { name: 'Notes.md' }).click();
  await expect(view('Preview')).toHaveAttribute('aria-selected', 'true');
  await expect(view('Preview')).toHaveClass(circuitTabClass);
  await expect(page.getByRole('heading', { name: 'Initial' })).toBeVisible();
  await view('Source').click();
  await edit('Notes.md').fill('# Reopened notes\n');
  await tab('Charging.dzn').click();
  await tab('Notes.md •').click();
  await button('Undo').click();
  await expect(edit('Notes.md')).toHaveValue('# Initial\n');
  await button('Redo').click();
  await expect(edit('Notes.md')).toHaveValue('# Reopened notes\n');
  await view('Preview').click();
  await expect(
    page.getByRole('heading', { name: 'Reopened notes' }),
  ).toBeVisible();
  await saveAll().click();
  await expect(tab('Notes.md')).toHaveAttribute('aria-pressed', 'true');
  await expect(tab('Divider.dzn')).toBeVisible();
  assert.notDeepEqual(
    await readFile(path.join(project, 'Divider.dzn')),
    originalDrawing,
  );
  assert.equal(
    await readFile(path.join(project, 'Notes.md'), 'utf8'),
    '# Reopened notes\n',
  );

  const row = (name) => files().getByRole('button', { name, exact: true });
  const context = async (name, action) => {
    await row(name).click({ button: 'right' });
    await page.getByRole('menuitem', { name: action, exact: true }).click();
  };
  const inlineName = async (from, to) => {
    const name = page.getByRole('textbox', {
      name: `Rename ${from}`,
      exact: true,
    });
    await expect(name).toBeFocused();
    await name.fill(to);
    await name.press('Enter');
    await expect(row(to)).toBeVisible();
  };
  await row('project').click();
  await button('New Folder').click();
  await expect
    .poll(async () =>
      stat(path.join(project, 'New Folder')).then((s) => s.isDirectory()),
    )
    .toBe(true);
  if (process.env.TINYCAD_TEST_PROJECT_SCREENSHOTS) {
    await page
      .getByRole('textbox', { name: 'Rename New Folder', exact: true })
      .waitFor();
    await page.screenshot({
      path: path.join(
        process.env.TINYCAD_TEST_PROJECT_SCREENSHOTS,
        'explorer.png',
      ),
    });
  }
  await inlineName('New Folder', 'Assets');
  await row('Assets').focus();
  await page.keyboard.press('F2');
  await inlineName('Assets', 'Assets renamed');

  for (const [label, extension] of [
    ['Schematic (.dsn)', 'dsn'],
    ['Compressed schematic (.dzn)', 'dzn'],
    ['Symbol library (.tclib)', 'tclib'],
    ['JSON (.json)', 'json'],
  ]) {
    await row('project').click();
    await button('New File').click();
    await page.getByRole('menuitem', { name: label, exact: true }).click();
    await inlineName(`New File.${extension}`, `Empty.${extension}`);
    assert.equal(
      (await readFile(path.join(project, `Empty.${extension}`))).byteLength,
      0,
    );
  }
  await open('Empty.dzn');
  await expect(tab('Empty.dzn')).toHaveAttribute('aria-pressed', 'true');
  await context('Empty.dzn', 'Rename');
  await inlineName('Empty.dzn', 'Renamed.dzn');
  await expect(tab('Renamed.dzn')).toHaveAttribute('aria-pressed', 'true');
  await button('Close Renamed.dzn').click();

  await context('Notes.md', 'Copy');
  await context('Assets renamed', 'Paste');
  await expect(row('Assets renamed')).toHaveAttribute('aria-expanded', 'true');
  assert.equal(
    await readFile(path.join(project, 'Assets renamed', 'Notes.md'), 'utf8'),
    '# Reopened notes\n',
  );
  await context('Assets renamed', 'Copy');
  await button('Project file actions').click();
  await page.getByRole('menuitem', { name: 'Paste', exact: true }).click();
  await expect(row('Assets renamed copy')).toBeVisible();
  assert.equal(
    await readFile(
      path.join(project, 'Assets renamed copy', 'Notes.md'),
      'utf8',
    ),
    '# Reopened notes\n',
  );

  await row('Empty.json').focus();
  await page.keyboard.press('Control+x');
  await row('Assets renamed').focus();
  await page.keyboard.press('Control+v');
  await expect(
    row('Assets renamed')
      .locator('xpath=..')
      .getByRole('button', { name: 'Empty.json' }),
  ).toBeVisible();
  assert.equal(
    (await readFile(path.join(project, 'Assets renamed', 'Empty.json')))
      .byteLength,
    0,
  );
  await assert.rejects(readFile(path.join(project, 'Empty.json')), {
    code: 'ENOENT',
  });

  // Dispatch HTML drag events directly so this also works in background windows.
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  await row('Renamed.dzn').dispatchEvent('dragstart', { dataTransfer: transfer });
  for (const event of ['dragover', 'drop'])
    await row('Assets renamed').dispatchEvent(event, { dataTransfer: transfer });
  await transfer.dispose();
  await expect(
    row('Assets renamed')
      .locator('xpath=..')
      .getByRole('button', { name: 'Renamed.dzn' }),
  ).toBeVisible();
  assert.equal(
    (await readFile(path.join(project, 'Assets renamed', 'Renamed.dzn')))
      .byteLength,
    0,
  );

  await desktop.evaluate(({ shell }, directory) => {
    const fs = process.getBuiltinModule('fs');
    shell.showItemInFolder = (filename) =>
      fs.writeFileSync(directory + '/revealed', filename);
    shell.openPath = async (filename) => {
      fs.writeFileSync(directory + '/opened', filename);
      return '';
    };
    shell.trashItem = async (filename) =>
      fs.renameSync(filename, directory + '/trashed');
  }, scratch);
  const manager = process.platform === 'win32' ? 'File Explorer' :
    process.platform === 'darwin' ? 'Finder' : 'File Manager';
  await context('Empty.tclib', 'Reveal in ' + manager);
  await expect
    .poll(() => readFile(path.join(scratch, 'revealed'), 'utf8'))
    .toBe(path.join(project, 'Empty.tclib'));
  await button('Project file actions').click();
  await page
    .getByRole('menuitem', { name: 'Open in ' + manager, exact: true })
    .click();
  await expect
    .poll(() => readFile(path.join(scratch, 'opened'), 'utf8'))
    .toBe(project);
  await row('Assets renamed copy').click({ button: 'right' });
  const deleteItem = page.getByRole('menuitem', {
    name: 'Delete',
    exact: true,
  });
  await expect(
    deleteItem.locator('xpath=preceding-sibling::*[1]'),
  ).toHaveClass(/\bfui-MenuDivider\b/);
  await deleteItem.click();
  const deleteDialog = page.getByRole('dialog', {
    name: 'Delete',
    exact: true,
  });
  await expect(deleteDialog).toBeVisible();
  await expect(deleteItem).toHaveCount(0);
  await deleteDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(row('Assets renamed copy')).toBeVisible();
  await row('Assets renamed copy').press('Delete');
  await deleteDialog
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await expect(row('Assets renamed copy')).toHaveCount(0);
  assert.equal(
    await readFile(path.join(scratch, 'trashed', 'Notes.md'), 'utf8'),
    '# Reopened notes\n',
  );

  await row('Assets renamed').click();
  await open('Notes.md');
  const gitFooter = files().locator('.git-status-bar');
  await expect(gitFooter).toContainText(initialBranch);
  await expect(page.locator('.main-content-area .git-status-bar')).toHaveCount(0);
  await gitFooter.click();
  const source = page.getByRole('region', { name: 'Source Control' });
  const working = source.getByRole('list', { name: 'Changes', exact: true });
  const staged = source.getByRole('list', {
    name: 'Staged Changes',
    exact: true,
  });
  // The comparison uses the same editor chrome as an editable drawing.
  await working.getByText('Divider.dzn', { exact: true }).click();
  await expect(tab('Divider.dzn · Changes')).toHaveAttribute('aria-pressed', 'true');
  const canvas = preview.locator('.git-canvas .circuit-drawing');
  await expect(canvas).toBeVisible();
  const panel = page.locator('.bottom-panel-wrapper');
  await expect(panel.locator('.compact-data-grid')).toBeVisible();
  const bounds = await panel.boundingBox();
  await page.mouse.move(bounds.x + 20, bounds.y + 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 20, bounds.y - 38, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await panel.boundingBox()).height).toBeCloseTo(bounds.height + 40, 0);
  const width = () => canvas.locator('svg').first().evaluate(el => el.getBoundingClientRect().width);
  const originalCanvasWidth = await width();
  await canvas.click({ button: 'right', position: { x: 60, y: 60 } });
  await page.getByRole('menuitem', { name: 'Zoom In', exact: true }).click();
  await expect.poll(width).toBeGreaterThan(originalCanvasWidth);
  await button('Side by side').click();
  await expect(canvas).toHaveCount(2);
  await canvas.last().evaluate(el => el.scrollTo(140, 120));
  await expect.poll(() => canvas.first().evaluate(el => el.scrollLeft)).toBe(140);
  await tab('Divider.dzn').click();
  await expect(panel.locator('.git-summary')).toHaveCount(0);
  await expect.poll(async () => (await panel.boundingBox()).height).toBeCloseTo(bounds.height + 40, 0);
  await tab('Notes.md').click();
  const changedNotes = working.locator('.project-git-file').filter({
    hasText: 'Notes.md',
  }).first();
  await changedNotes.getByRole('button', { name: 'Notes.md' }).click();
  await expect(page.locator('.git-patch')).toContainText('Reopened notes');
  await tab('Notes.md').click();
  await expect(source.getByText('Open Saved Changes', { exact: true })).toHaveCount(0);
  if (process.env.TINYCAD_TEST_PROJECT_SCREENSHOTS)
    await page.screenshot({
      path: path.join(
        process.env.TINYCAD_TEST_PROJECT_SCREENSHOTS,
        'source-control.png',
      ),
    });

  await view('Source').click();
  await edit('Notes.md').fill('# Unsaved notes\n');
  const stageWarning = page.getByRole('dialog', { name: 'Stage with unsaved edits?' });
  await source
    .getByRole('button', { name: 'Stage project files', exact: true })
    .click();
  await expect(stageWarning).toContainText('unsaved edits');
  await stageWarning.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(git('diff', '--cached', '--name-only'), '');

  await changedNotes.getByRole('button', { name: 'Stage', exact: true }).click();
  await stageWarning.getByRole('button', { name: 'Stage Saved Changes' }).click();
  await expect(staged.getByText('Notes.md', { exact: true })).toBeVisible();
  assert.equal(git('show', ':Notes.md'), '# Reopened notes');
  await source.getByRole('textbox', { name: 'Commit message' }).fill('Update notes');

  const commitReview = page.getByRole('dialog', { name: 'Commit staged changes' });
  await source.getByRole('button', { name: 'Commit (1)' }).click();
  await expect(commitReview).toContainText('Unsaved edits');
  await commitReview.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(git('log', '-1', '--format=%s'), 'Initial project');

  await source.getByRole('button', { name: 'Commit (1)' }).click();
  await commitReview.getByRole('button', { name: 'Commit', exact: true }).click();
  await expect.poll(() => git('log', '-1', '--format=%s')).toBe('Update notes');
  assert.equal(git('show', 'HEAD:Notes.md'), '# Reopened notes');
  await expect(edit('Notes.md')).toHaveValue('# Unsaved notes\n');
  await edit('Notes.md').fill('# Reopened notes\n');
  await view('Preview').click();
  await expect(source.getByRole('list', { name: 'Commit graph' })).toContainText('Update notes');
  await button('Files').click();
  await row('Notes.md').click({ button: 'right' });
  await expect(deleteItem).toBeVisible();
  await page.getByRole('menuitem', { name: 'Git', exact: true }).hover();
  await page.getByRole('menuitem', { name: 'File history and restore' }).click();
  await expect(page.locator('.git-log')).toContainText('Update notes');
  const historyTab = tab('Notes.md · History');
  const historySearch = page.getByPlaceholder('Search message, author or hash');
  await historySearch.fill('Update notes');
  await expect(page.locator('.git-changed-files .project-git-file-code')).toHaveText('M');
  await page.locator('.git-changed-files').getByRole('button', { name: 'Notes.md' }).click();
  await expect(historyTab).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.git-inline-review .git-patch')).toContainText('Reopened notes');
  await expect(page.locator('.git-log [aria-pressed=true]')).toContainText('Update notes');
  await button('Expand preview').click();
  await button('Show commit list').click();
  await button('Close preview').click();
  await expect(historySearch).toHaveValue('Update notes');
  await expect(historyTab).toHaveAttribute('aria-pressed', 'true');
  await tab('Notes.md').click();

  await desktop.close();
  desktop = undefined;
  page = await launch();
  await expect(tab('Divider.dzn')).toBeVisible();
  await expect(tab('Charging.dzn')).toBeVisible();
  await expect(tab('Notes.md')).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('heading', { name: 'Reopened notes' }),
  ).toBeVisible();
  await button('Close project').click();
  await expect(tabs()).toHaveCount(0);

  const resistorDrawing = path.join(scratch, 'Resistors.dsn');
  const fixture = await readFile(path.join(repository, 'scripts/tests/fixtures/simple-spice.dsn'), 'utf8');
  const resistorSymbol = fixture.match(/<SYMBOL pos="53\.6,65\.8"[\s\S]*?<\/SYMBOL>/)[0];
  const resistors = [
    ['R55', '220k HV', 'Mouser UK', '594-VR37000002203JA1'],
    ['R56', '220k HV ', 'Mouser UK', '594-VR37000002203JA1'],
    ['R57', '2.2M HV', 'Mouser UK', '594-VR68000002204JAC'],
    ['R58', '2.2M\u00a0HV', 'Mouser\u00a0UK', '594-VR68000002204\u200bJAC'],
  ];
  await writeFile(resistorDrawing, fixture.replace(resistorSymbol, resistors.map(([ref, name, vendor, sku]) =>
    resistorSymbol.replace('value="R1"', `value="${ref}"`).replace('value="1K"', `value="${name}"`)
      .replace('</SYMBOL>', [['Vendor', vendor], ['SKU', sku], ['Purchasing Notes', `Note for ${ref}`]]
        .map(([description, value]) => `<FIELD pos="1,-1.2" type="0" show="0" description="${description}" value="${value}"/>`)
        .join('') + '</SYMBOL>'),
  ).join('')).replace('</DSNSETTINGS>',
    '<BOM_COLUMNS>reference,quantity,name,vendor,sku,unitCost,totalCost,purchasingNotes</BOM_COLUMNS></DSNSETTINGS>',
  ));
  await desktop.close();
  desktop = undefined;
  page = await launch(resistorDrawing);
  bomOptions = page.getByRole('dialog', { name: 'Choose BOM columns' });
  await menu('Tools', 'Bill of Materials');
  await bomOptions.getByText('Purchasing Notes', { exact: true }).click();
  await bomOptions.getByRole('button', { name: 'Remove Purchasing Notes', exact: true }).click();
  await bomOptions.getByRole('button', { name: 'Generate BOM' }).click();
  const bomTable = page.locator('table.bomTable');
  await expect(page.locator('.sheetbar').getByText('BOM', { exact: true })).toBeVisible();
  await expect(bomTable.getByRole('columnheader', { name: 'Purchasing Notes' })).toHaveCount(0);
  await expect(bomTable.getByRole('row').filter({ hasText: 'R55, R56' }).getByRole('cell'))
    .toHaveText(['R55, R56', '2', '220k HV', 'Mouser UK', '594-VR37000002203JA1', '', '']);
  await expect(bomTable.getByRole('row').filter({ hasText: 'R57, R58' }).getByRole('cell'))
    .toHaveText(['R57, R58', '2', '2.2M HV', 'Mouser UK', '594-VR68000002204JAC', '', '']);

  // Changing the exported columns also changes this temporary drawing.
  const closing = desktop.close();
  await page.getByRole('button', { name: 'Continue Without Saving' }).click();
  await closing;
  desktop = undefined;
  page = await launch(marker);
  await expect(
    files().getByRole('button', { name: '.tcproject' }),
  ).toBeVisible();
  await desktop.close();
  desktop = undefined;
  page = await launch(path.join(project, 'Empty.tclib'));
  await expect(page.getByTitle('New Symbol')).toBeVisible();
  await expect(page.getByText('Empty.tclib', { exact: true })).toBeVisible();
  assert.deepEqual(errors, []);
  console.log('Electron project smoke test passed');
} catch (error) {
  if (errors.length) console.error(errors);
  throw error;
} finally {
  await desktop?.close();
  await rm(scratch, { recursive: true, force: true });
}
