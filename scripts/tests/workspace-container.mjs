// Run on the agent side of the shared network namespace. No host port required.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const base = 'http://127.0.0.1:8080';
const folder = '/Lab';
const drawing = '<?xml version="1.0"?><TinyCADSheets><TinyCAD><NAME>Lab</NAME></TinyCAD></TinyCADSheets>';
const headers = { 'X-TinyCAD-Workspace': '1', 'Content-Type': 'application/json' };
async function call(input, data) {
  const res = await fetch(base + '/workspace-api', {
    method: 'POST',
    headers: data ? {
      ...headers, 'Content-Type': 'application/octet-stream',
      'X-TinyCAD-Request': Buffer.from(JSON.stringify(input)).toString('base64'),
    } : headers,
    body: data ?? JSON.stringify(input),
  });
  const text = await res.text();
  assert.ok(res.ok, input.operation + ' ' + text.slice(0, 200));
  return data || input.operation !== 'read' ? JSON.parse(text) : text;
}
const git = (command, args = {}) => call({ operation: 'git', folder, request: { command, ...args } });
for (let i = 0; i < 40; i++) {
  if (await fetch(base + '/healthz').then(r => r.ok).catch(() => false)) break;
  await delay(500);
}
assert.equal((await (await fetch(base + '/healthz')).json()).status, 'ok');
const html = await (await fetch(base)).text();
assert.match(html, /name="tinycad-workspace" content="git native"/);
const script = html.match(/<script[^>]+src=["']?([^"' >]+)/)?.[1];
assert.ok(script && (await fetch(new URL(script, base))).ok);
assert.notEqual(process.getuid(), 0);
const seed = process.argv[2] === 'seed';
if (seed) await call({ operation: 'mkdir', folder: '/', name: 'Lab' });
assert.equal((await call({ operation: 'open-project-folder', id: folder })).id, folder);
if (seed) {
  await call({ operation: 'write', folder, name: 'Main.dsn' }, drawing);
  await git('init');
  const staged = await git('stage', { path: 'Main.dsn' });
  await git('commit', { token: staged.stagedToken, message: 'Initial drawing' });
}
assert.equal(await call({ operation: 'read', id: folder + '/Main.dsn' }), drawing);
assert.equal(await fs.readFile('/home/coder/projects/Lab/Main.dsn', 'utf8'), drawing);
const status = await git('status');
assert.equal(status.root, folder);
const pair = await git('review-file', { id: status.head, path: 'Main.dsn' });
assert.equal(Buffer.from(pair.after, 'base64').toString(), drawing);
if (seed) {
  await fs.writeFile('/home/coder/projects/Lab/Notes.md', 'Written from Coder');
  assert.equal(await call({ operation: 'read', id: folder + '/Notes.md' }), 'Written from Coder');
}
assert.ok(status.head && (await git('status')).changes.some(c => c.path === 'Notes.md'));
if (seed) {
  const simulate = (deck, signal) => fetch(base + '/workspace-api/simulation', {
    method: 'POST', headers, signal,
    body: JSON.stringify({ runId: 'cancel-test', files: {}, deck }),
  });
  assert.equal((await simulate('Invalid\n.include outside.lib\n.end')).status, 400);
  const long = 'Transient\nV1 in 0 PULSE(0 1 0 1n 1n 1m 2m)\nR1 in out 1k\nC1 out 0 1u\n.tran 1u 10\n.end';
  const controller = new AbortController();
  const running = await simulate(long, controller.signal);
  assert.equal(running.status, 200);
  const busy = await simulate(long);
  assert.equal(busy.status, 400);
  assert.match((await busy.json()).message, /already running/);
  controller.abort();
  for (let i = 0; i < 50; i++) {
    const probe = await simulate('Invalid\n.include outside.lib\n.end');
    if ((await probe.json()).message.includes('outside this drawing')) break;
    await delay(100);
  }
}
for (const [name, circuit] of [
  ['analog', 'V1 in 0 4\nR1 in out 1k\nR2 out 0 1k'],
  ['xspice', 'V1 in 0 1\nA1 in out amplifier\n.model amplifier gain(gain=2)\nR1 out 0 1k'],
]) {
  const res = await fetch(base + '/workspace-api/simulation', {
    method: 'POST', headers,
    body: JSON.stringify({ runId: name, files: {}, deck: name + '\n' + circuit + '\n.save v(out)\n.op\n.end\n' }),
  });
  const events = (await res.text()).trim().split('\n').map(line => JSON.parse(line));
  assert.equal(events[0].info?.backend, 'native', JSON.stringify(events).slice(-500));
  const names = events.find(e => e.type === 'vectors')?.names;
  const voltage = events.find(e => e.type === 'data')?.rows[0][names.indexOf('out')];
  assert.ok(Math.abs(voltage - 2) < 0.001, name + ' ' + JSON.stringify(events).slice(-600));
  assert.equal(events.at(-1).type, 'finished');
  assert.equal(events.at(-1).state, 'complete');
}
console.log('PASS', process.argv[2], 'editor assets, shared project, Git history, native SPICE and XSPICE');
