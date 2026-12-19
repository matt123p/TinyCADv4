import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { layoutRuntime } from '../lib/layout-runtime.mjs';

const api = await layoutRuntime();
const led = await api.decodeBoard(await readFile('examples/pcb/led-classroom/Reference/LED.dpn'));
const [d, j] = led.components;
function contact(board, part) {
  const device = board.deviceDefinitions.find(dev => dev.id === part.deviceId);
  return api.padSignal(board, part.id, device.assignments.find(a => a.kind === 'signal').padId);
}
const free = { ...led, sourceCircuit: undefined, appliedCircuit: undefined, tracks: [],
  components: led.components.map(c => c === d ? { ...c, signals: [] } : c) };

test('a free start adopts the explicitly targeted existing net without keeping its provisional net', () => {
  const source = contact(free, d), end = contact(free, j);
  const draft = api.startPadConnection(free, source);
  assert.equal(draft.board.nets.length, free.nets.length + 1);
  const joined = api.completePadConnection(free, draft.board, draft.netId, source, end);
  assert.equal(contact(joined.board, d).netId, end.netId);
  assert.deepEqual(joined.board.nets, free.nets);
  assert.equal(contact(free, d).netId, undefined);
  assert.throws(() => api.completePadConnection(free, draft.board, draft.netId, source, source), /another/);
  assert.throws(() => api.padSignal(free, d.id, 'mechanical'), /electrical/);
  assert.throws(() => contact({ ...free, appliedCircuit: led.appliedCircuit }, d), /schematic/);
});
