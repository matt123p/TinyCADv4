// Exercise the production renderer through the same relative URLs used by
// Coder's path proxy. The image tests separately cover the shared volume.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { chromium, expect } from '@playwright/test';
import { createWorkspaceServer } from '../../server/workspace.mjs';

const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'tinycad-coder-'));
const server = await createWorkspaceServer({
  workspace,
  assets: 'build/workspace-web',
  git: true,
  nativeEngine: 'build/engines/native',
});
let browser;
try {
  process.env.GIT_AUTHOR_NAME = 'Test user';
  process.env.GIT_AUTHOR_EMAIL = 'test@example.invalid';
  await fs.mkdir(path.join(workspace, 'Lab'));
  await fs.copyFile('tutorials/xspice/circuits/logic-buffer.dzn', path.join(workspace, 'Lab', 'Buffer.dzn'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const prefix = '/@tester/electronics/apps/tinycad/';
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400) errors.push(response.status() + ' ' + response.url());
  });
  await page.route(base + '/**', route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith(prefix)) {
      errors.push('Outside app prefix: ' + url.pathname);
      return route.abort();
    }
    url.pathname = '/' + url.pathname.slice(prefix.length);
    return route.continue({ url: url.href });
  });
  await page.goto(base + prefix);
  const button = name => page.getByRole('button', { name, exact: true });
  await page.getByText(/open project/i).first().click();
  await page.getByText('Lab', { exact: true }).first().click();
  await button('Open Project').click();
  await button('Git').click();
  await button('Initialize Repository').click();
  await page.getByRole('textbox', { name: 'Commit message' }).fill('Initial project');
  await button('Commit').click();
  await button('Stage all and commit').click();
  await page.locator('.project-source-control .project-git-graph').getByText('Initial project').first().click();
  await page.locator('.git-changed-files').getByRole('button', { name: 'Buffer.dzn' }).click();
  await expect(page.locator('.git-inline-review')).toContainText('logic-buffer');
  await button('Files').click();
  await page.locator('.project-file-row[aria-label="Buffer.dzn"]').dblclick();
  await page.getByText(/◷ logic-buffer/).click();
  const simulation = page.waitForResponse(r => r.url().endsWith('/workspace-api/simulation'));
  await button('Run').click();
  assert.equal((await simulation).status(), 200);
  await page.getByText('Diagnostics', { exact: true }).click();
  await expect(page.getByText(/Solver:.*native/)).toBeVisible();
  await expect(page.getByText(/No. of Data Rows/)).toBeVisible();
  assert.deepEqual(errors, []);
  console.log('PASS workspace editor, project Git preview and native XSPICE under a Coder app prefix');
} finally {
  await browser?.close();
  server.close();
  await fs.rm(workspace, { recursive: true, force: true });
}
