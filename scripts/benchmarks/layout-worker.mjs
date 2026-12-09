import { chromium } from 'playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import { layoutRuntime } from '../lib/layout-runtime.mjs';
import { serveLayoutApp } from '../tests/layout-browser/serve-app.mjs';

const tries = Number(process.argv[2] ?? '20');
const output = process.argv[3] ?? 'build/layout-worker.json';
if (!Number.isSafeInteger(tries) || tries < 1) throw new Error('Expected a positive warm trial count.');
const fixtures = [
  ['AMP', 'bundled-examples/drawings/AMP.dsn'],
  ['Climate station', 'bundled-examples/drawings/embedded-climate-station.dsn'],
  ['RC low pass', 'scripts/tests/fixtures/layout/rc-low-pass.dsn'],
  ['Digital fanout', 'scripts/tests/fixtures/layout/nand-chain.dsn'],
  ['Analog feedback', 'scripts/tests/fixtures/layout/inverting-amplifier.dsn'],
];
const api = await layoutRuntime();
const app = await serveLayoutApp();
const browser = await chromium.launch();
const records = [];
try {
  const page = await browser.newPage();
  await page.route('**/*', (route) => route.request().url().startsWith(app.baseURL)
    ? route.continue() : route.abort());
  await page.addInitScript(() => {
    const Native = window.Worker;
    window.Worker = class extends Native {
      postMessage(request, ...rest) {
        const tracked = request?.command === 'auto-layout' || request?.command === 'compose-layout';
        if (!tracked) return super.postMessage(request, ...rest);
        const start = performance.now();
        this.addEventListener('message', ({ data }) => {
          window.workerResult = { start, received: performance.now(), postMs, response: data };
        }, { once: true });
        super.postMessage(request, ...rest);
        const postMs = performance.now() - start;
      }
    };
  });
  await page.goto(app.baseURL);
  const toolbar = page.getByRole('button', { name: 'Auto-layout', exact: true });
  await toolbar.waitFor();
  for (const [name, file] of fixtures) {
    const bytes = await fs.readFile(file);
    const drawing = await api.decodeDrawing(bytes);
    const source = drawing.sheets[0];
    const xml = new api.ioXML().to_dsn(drawing, true, true).tostring();
    for (const mode of ['Tidy existing layout', 'Compose schematic']) {
      await page.evaluate((xml) => window.layoutTest.reopenXml(xml), xml);
      const times = [];
      for (let trial = 0; trial <= tries; trial++) {
        await toolbar.click();
        const dialog = page.getByRole('dialog', { name: 'Auto-layout' });
        await dialog.getByRole('radio', { name: mode, exact: true }).check();
        await page.evaluate(() => {
          window.workerResult = null;
          window.previewResult = null;
          // Capture the first frame with either a verified layout or a status.
          function frame() {
            const panel = document.querySelector('[role=dialog]');
            const done = Array.from(panel?.querySelectorAll('button') ?? [])
              .some((button) => button.textContent === 'Apply') || Boolean(panel?.querySelector('[role=status]'));
            if (done && window.workerResult) window.previewResult = performance.now();
            else requestAnimationFrame(frame);
          }
          requestAnimationFrame(frame);
        });
        await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
        const sample = await page.waitForFunction(() =>
          window.previewResult && { worker: window.workerResult, rendered: window.previewResult });
        const { worker, rendered } = await sample.jsonValue();
        const { timings, verified, changes, reason } = worker.response.data ?? {};
        const elapsed = worker.received - worker.start;
        times.push({
          ...timings, elapsedMs: rendered - worker.start, workerRoundTripMs: elapsed, postMessageMs: worker.postMs,
          rendererMs: rendered - worker.received, startupAndTransferMs: timings
            ? elapsed - timings.fontsMs - timings.searchMs - timings.verifyMs : null,
          status: verified ? 'verified' : reason ?? (changes?.length === 0 ? 'unchanged' : 'error'),
          changes: changes?.length ?? 0,
        });
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      }
      const [cold, ...warm] = times;
      const latency = warm.map((trial) => trial.elapsedMs).sort((a, b) => a - b);
      records.push({
        name, file, mode, cold, warm, warmP50Ms: latency[Math.ceil(tries / 2) - 1],
        warmP95Ms: latency[Math.ceil(tries * 0.95) - 1],
        inputSha256: createHash('sha256').update(bytes).digest('hex'),
        components: source.items.filter((i) => i.NodeName === 'symbol').length,
        pins: source.items.filter((i) => i.NodeName === 'symbol').reduce((n, i) => n + api.pins(i).length, 0),
        wireSegments: source.items.filter((i) => i.NodeName === 'wire').length,
      });
      const result = records.at(-1);
      console.log(`${name} · ${mode} · p95 ${result.warmP95Ms.toFixed(0)} ms`);
    }
  }
  await fs.writeFile(output, JSON.stringify({
    head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    os: os.type() + ' ' + os.release(), node: process.version,
    chromium: browser.version(), cpu: os.cpus()[0]?.model, memoryBytes: os.totalmem(),
    measurement: 'Preview click to first visible verified preview or result. The app creates a fresh worker for each trial.',
    records,
  }, null, 2) + '\n');
} finally {
  await browser.close();
  await app.close();
}
