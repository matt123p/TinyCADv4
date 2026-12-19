import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { layoutRuntime } from '../lib/layout-runtime.mjs';

const api = await layoutRuntime();
const binary = await readFile('node_modules/clipper2-wasm/dist/umd/clipper2z.wasm');
const kernel = await api.loadPolygonKernel(binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength));
const sample = await api.decodeBoard(await readFile('examples/pcb/led-classroom/Reference/LED.dpn'));
const led = { ...sample, tracks: [], vias: [] };

function endpoints(board, name, endLayer = 'top') {
  const net = board.nets.find(n => n.name === name);
  const contacts = api.boardCopperGeometry(board).features.filter(f => f.netId === net.id && f.terminalId);
  const sorted = contacts.filter(f => f.layerId === 'top').sort((a,b) => a.anchor.x - b.anchor.x);
  const end = contacts.find(f => f.terminalId === sorted[1].terminalId && f.layerId === endLayer);
  const point = f => ({ featureId: f.id, position: f.anchor });
  return [net.id, point(sorted[0]), point(end)];
}

test('all three classroom joins reach exact pads on one layer, survive reload and retain artwork findings', async () => {
  let board = led;
  for (const [i, name] of ['5V', 'LED_A', '0'].entries()) {
    const pair = endpoints(board, name);
    assert.notEqual((pair[2].position.x - pair[1].position.x) % 250000, 0);
    const result = api.searchConnection(board, kernel, ...pair, { layers: ['top'], widthNm: 500000 });
    assert.equal(result.status, 'routed');
    assert.deepEqual(result.path[0].position, pair[1].position);
    assert.deepEqual(result.path.at(-1).position, pair[2].position);
    assert.ok(result.path.every(node => node.layer === 'top'));
    board = result.board;
    assert.equal(api.boardAirwires(board, kernel).length, 2 - i);
  }
  assert.equal(led.tracks.length, 0);
  const reopened = await api.decodeBoard(await api.encodeBoard(board));
  assert.equal(api.boardAirwires(reopened, kernel).length, 0);
  assert.equal(reopened.vias.length, 0);
  const report = await api.checkBoard(reopened, kernel);
  assert.equal(report.issues.filter(issue => issue.code === 'silk-mask').length, 4);
  assert.deepEqual(report.issues.map(f => f.code).sort(), (await api.checkBoard(sample, kernel)).issues.map(f => f.code).sort());
});

test('flipped, turned and translated devices connect by identity, independent of reference and net order', () => {
  const board = { ...led, nets: [...led.nets].reverse(),
    components: led.components.map((part, i) => ({ ...part, reference: 'P' + (10 + i) })),
    footprints: led.footprints.map((part, i) => ({ ...part, side: 'bottom', rotationMicrodegree: 90e6,
      positionNm: { x: part.positionNm.x + 123456 + i, y: part.positionNm.y + 1000001 } })) };
  const pair = endpoints(board, '5V');
  const result = api.searchConnection(board, kernel, ...pair);
  assert.equal(result.status, 'routed');
  assert.deepEqual(result.path[0].position, pair[1].position);
  assert.deepEqual(result.path.at(-1).position, pair[2].position);
  assert.equal(api.boardAirwires(result.board, kernel).length, 2);
});

function wall(x, side) {
  const at = (dx,y) => ({ x: (x + dx) * 1e6, y: y * 1e6 });
  return { id: crypto.randomUUID(), name: 'Keep out', side, exclusions: ['track','via'],
    outline: [at(0,0),at(1,0),at(1,22),at(0,22)] };
}
const barrier = { ...led, requiredFeatures: [...led.requiredFeatures, 'routing-regions'],
  routingRegions: [wall(8.5,'bottom'),wall(12,'top')] };
test('opposite restrictions force a legal via, and no-new-vias and visit limits are honoured', () => {
  const pair = endpoints(barrier, '5V', 'bottom');
  const result = api.searchConnection(barrier, kernel, ...pair);
  assert.equal(result.status, 'routed');
  assert.equal(result.board.vias.length, 1);
  assert.equal(api.boardAirwires(result.board, kernel).length, 2);
  const via = result.board.vias[0];
  assert.ok(via.positionNm.x > 9.5e6 && via.positionNm.x < 12e6);
  const blocked = api.searchConnection(barrier, kernel, ...pair, { allowVias: false });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.board, undefined);
  assert.equal(api.searchConnection(barrier, kernel, ...pair, { maxVisits: 1 }).status, 'budget');
  assert.equal(barrier.vias.length, 0);
});

test('refuse narrowed tracks, unavailable layers, moved endpoints and wrong-net pads', () => {
  const [net, a, b] = endpoints(led, '5V');
  assert.throws(() => api.searchConnection(led, kernel, net, a, b, { widthNm: 1 }), /minimum/);
  assert.throws(() => api.searchConnection(led, kernel, net, a, b, { layers: ['inner'] }), /layer/);
  assert.throws(() => api.searchConnection(led, kernel, net, a, { ...b, position: a.position }), /contacts/);
  assert.throws(() => api.searchConnection(led, kernel, net, a, endpoints(led, '0')[2]), /contacts/);
});

test('a locked existing via can bridge the same barrier without drilling', () => {
  const pair = endpoints(barrier, '5V', 'bottom');
  const via = { id: crypto.randomUUID(), netId: pair[0], locked: true,
    positionNm: { x: 10500000, y: 7750000 }, diameterNm: 800000, drillNm: 400000 };
  const board = { ...barrier, vias: [via] };
  const result = api.searchConnection(board, kernel, ...pair, { allowVias: false });
  assert.equal(result.status, 'routed');
  assert.deepEqual(result.board.vias, [via]);
  assert.equal(api.boardAirwires(result.board, kernel).length, 2);
  const unknown = { ...board, requiredFeatures: [...board.requiredFeatures, 'unknown-constraint'] };
  assert.throws(() => api.searchConnection(unknown, kernel, ...pair), /Unsupported/);
});

function request(scope, settings = {}) {
  return { job: crypto.randomUUID(), session: crypto.randomUUID(), scope, settings };
}
const wires = board => api.openConnections(api.routeGroups(board, kernel));
test('one checked suggestion carries no models or document changes and requires the exact input', async () => {
  const target = wires(led)[0];
  const input = api.routingInput(led);
  const task = request({ kind: 'connection', id: target.id });
  const progress = [];
  const result = await api.runAutoRoute(input, kernel, task, p => progress.push(p.phase));
  assert.equal(input.modelAssets, undefined);
  assert.equal(result.joined, 1, JSON.stringify(result.results));
  assert.equal(result.total, 1);
  assert.deepEqual(progress, ['Preparing', 'Searching', 'Refilling', 'Checking']);
  assert.equal(result.findings.filter(f => f === 'silk-mask').length, 4);
  assert.equal(wires(led).length, 3);
  const accepted = await api.acceptRoutes(led, task, result);
  assert.equal(wires(accepted).length, 2);
  assert.equal(accepted.modelAssets, led.modelAssets);
  assert.ok(accepted.tracks.every(t => t.netId === target.netId));
  await assert.rejects(api.acceptRoutes(led, { ...task, session: 'other' }, result), /out of date/);
  await assert.rejects(api.acceptRoutes(led, { ...task, settings: { allowVias: false } }, result), /out of date/);
  await assert.rejects(api.acceptRoutes({ ...led, revision: led.revision + 1 }, task, result), /out of date/);
  await assert.rejects(api.acceptRoutes({ ...led, title: 'different input' }, task, result), /out of date/);
  const changed = structuredClone(result);
  changed.edit.addedTracks[0].widthNm++;
  await assert.rejects(api.acceptRoutes(led, task, changed), /geometry/);
});

async function auto(board, scope = { kind: 'remaining' }, settings = {}) {
  const task = request(scope, settings);
  const candidate = await api.runAutoRoute(api.routingInput(board), kernel, task);
  return { candidate, board: candidate.joined ? await api.acceptRoutes(board, task, candidate) : board };
}

test('a mixed LED board keeps locked hand-drawn 5V unchanged through the entire batch', async () => {
  const [netId, a, b] = endpoints(led, '5V');
  const power = { id: crypto.randomUUID(), netId, start: a.position, end: b.position,
    locked: true, widthNm: 500000, layerId: 'top' };
  const input = { ...led, tracks: [power] };
  const { candidate, board } = await auto(input);
  assert.equal(candidate.joined, 2);
  assert.equal(candidate.total, 2);
  assert.equal(wires(board).length, 0);
  const saved = await api.decodeBoard(await api.encodeBoard(board));
  assert.deepEqual(saved.tracks.filter(t => t.netId === netId), [power]);
  assert.equal(wires(saved).length, 0);
  assert.deepEqual(input.tracks, [power]);
});

test('all automatic LED joins are reproducible and the job preserves the four existing findings', async () => {
  const one = await auto(led);
  const two = await auto({ ...led, nets: [...led.nets].reverse() });
  const traces = board => board.tracks.map(({ id, ...shape }) => shape);
  assert.equal(one.candidate.joined, 3);
  assert.deepEqual(traces(one.board), traces(two.board));
  assert.equal(one.candidate.findings.filter(code => code === 'silk-mask').length, 4);
  assert.deepEqual(wires(one.board), []);
});

test('partial routing keeps verified work, distinguishes budget and supports stop after a join', async () => {
  const trapped = { ...barrier, routingRegions: [wall(24, 'both')] };
  const result = await auto(trapped, { kind: 'remaining' }, { layers: ['top'], maxVisits: 2000 });
  assert.equal(result.candidate.joined, 1);
  assert.equal(result.candidate.remaining.length, 2);
  assert.ok(result.candidate.results.some(r => r.reason === 'Search limit reached'));
  assert.ok(result.board.tracks.every(t => t.netId === endpoints(led, '5V')[0]));
  const task = request({ kind: 'remaining' });
  let stop = false;
  const partial = await api.runAutoRoute(led, kernel, task, progress => {
    if (progress.attempted === 1) stop = true;
  }, () => stop);
  assert.equal(partial.joined, 1);
  assert.equal(partial.stopped, true);
  assert.equal(wires(await api.acceptRoutes(led, task, partial)).length, 2);
});

test('Sensor joins all three SDA terminals without touching other tracks, vias or the antenna restriction', async () => {
  const sensor = await api.decodeBoard(await readFile('examples/pcb/mcu-sensor/Sensor.dpn'));
  const sda = sensor.nets.find(n => n.name === 'SDA').id;
  const unrelated = t => t.netId !== sda;
  const input = { ...sensor, tracks: sensor.tracks.filter(unrelated), vias: sensor.vias.filter(unrelated) };
  assert.equal(wires(input).filter(w => w.netId === sda).length, 2);
  const result = await auto(input, { kind: 'selected', nets: [sda] });
  assert.equal(result.candidate.joined, 2, JSON.stringify(result.candidate.results));
  assert.equal(wires(result.board).length, 0);
  assert.deepEqual(result.board.tracks.filter(unrelated), input.tracks);
  assert.deepEqual(result.board.vias.filter(unrelated), input.vias);
  assert.deepEqual(result.board.routingRegions, sensor.routingRegions);
  assert.ok(sensor.routingRegions.length > 0);
});

test('do not accept increased clearance violations, missing coverage or mismatched source versions', async () => {
  const before = await api.checkBoard(led, kernel);
  const after = structuredClone(before);
  after.issues[0].measurement.measured--;
  assert.throws(() => api.verifyRouteChecks(before, after), /New finding/);
  assert.throws(() => api.verifyRouteChecks(before, { ...before, coverage: [] }), /Cannot verify/);
  const { candidate } = await auto(led);
  await assert.rejects(api.acceptRoutes({ ...led, sourceCircuit: { ...led.sourceCircuit, revision: 55 } },
    candidate.request, candidate), /out of date/);
});
