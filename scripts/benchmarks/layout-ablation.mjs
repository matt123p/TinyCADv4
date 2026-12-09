import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { layoutRuntime } from '../lib/layout-runtime.mjs';

const args = process.argv.slice(2);
const required = (flag) => {
  const value = args[args.indexOf(flag) + 1];
  if (!args.includes(flag) || !value || value.startsWith('--')) throw new Error('Provide ' + flag);
  return path.resolve(value);
};
const elkPath = required('--elk');
const avoidPath = required('--libavoid');
const output = required('--output');
const measure = async (fn) => {
  const start = performance.now(), value = await fn();
  return { value, ms: performance.now() - start };
};
const asset = async (file) => {
  const bytes = await fs.readFile(file);
  return { bytes: bytes.length, gzipBytes: gzipSync(bytes).length, sha256: createHash('sha256').update(bytes).digest('hex') };
};
const elkLoad = await measure(async () => {
  const { default: ELK } = await import(pathToFileURL(elkPath));
  return new ELK();
});
const avoidLoad = await measure(async () => {
  const { AvoidLib } = await import(pathToFileURL(avoidPath));
  await AvoidLib.load();
  return AvoidLib.getInstance();
});
const Avoid = avoidLoad.value;
const api = await layoutRuntime();
await fs.mkdir(output, { recursive: true });
let avoidCalls = 0;
function avoidRoute(request) {
  avoidCalls++;
  const router = new Avoid.Router(Avoid.RouterFlag.OrthogonalRouting);
  try {
    router.setRoutingParameter(Avoid.RoutingParameter.shapeBufferDistance, 0.5);
    router.setRoutingParameter(Avoid.RoutingParameter.segmentPenalty, request.grid * 2);
    for (const { x1, y1, x2, y2 } of request.obstacles) {
      if (x2 > x1 && y2 > y1) router.addShape({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
    }
    const [x, y] = request.start, [ex, ey] = request.end;
    const connection = router.addConnector({ x, y }, { x: ex, y: ey });
    router.processTransaction();
    return connection.displayRoute().map(({ x, y }) => [x, y]);
  } finally {
    router.delete();
  }
}

const union = (boxes) => ({
  x1: Math.min(...boxes.map((r) => r.x1)), y1: Math.min(...boxes.map((r) => r.y1)),
  x2: Math.max(...boxes.map((r) => r.x2)), y2: Math.max(...boxes.map((r) => r.y2)),
});
const gap = 40;
async function elkPlacement(problem, hybrid) {
  const pair = hybrid && api.rcPair(problem);
  const found = hybrid ? api.recognizeComposeGroups(problem).map((group) => group.members) : [];
  const base = hybrid && (pair || found.length) ? api.placeCompose(problem, gap, true) : problem.movable
    .map((symbol) => api.placeComposeLettering(symbol, problem));
  if (!base) return null;
  const groups = pair ? [[pair.series._id, pair.shunt._id], ...found] : found;
  const assigned = new Set(groups.flat());
  for (const { _id } of base) if (!assigned.has(_id)) groups.push([_id]);
  const positions = new Map(), ports = new Map(), children = [];
  for (const [index, members] of groups.entries()) {
    const symbols = base.filter((item) => members.includes(item._id));
    const box = union(symbols.map(api.placementBounds));
    const id = 'group-' + index;
    const child = { id, width: box.x2 - box.x1 || 1, height: box.y2 - box.y1 || 1,
      layoutOptions: { 'elk.portConstraints': 'FIXED_POS' }, ports: [] };
    children.push(child);
    positions.set(id, { symbols, box });
    for (const symbol of symbols) for (const port of api.pins(symbol)) {
      const portId = 'pin-' + symbol._id + '-' + port.pinIndex;
      ports.set(portId, id);
      child.ports.push({
        id: portId, x: port.p[0] - box.x1, y: port.p[1] - box.y1, width: 0.2, height: 0.2,
        layoutOptions: { 'elk.port.side': port.direction[0] < 0 ? 'WEST' : port.direction[0] > 0 ? 'EAST' : port.direction[1] < 0 ? 'NORTH' : 'SOUTH' },
      });
    }
  }
  const edges = [];
  for (const [index, island] of problem.islands.entries()) {
    if (island.frozen || island.terminals.some((p) => p.kind === 'point' && p.power)) continue;
    const ends = island.terminals.flatMap((terminal, i) => {
      if (terminal.kind === 'pin') {
        const id = 'pin-' + terminal.id + '-' + terminal.pinIndex;
        return ports.has(id) ? [{ id, driver: [1, 2, 3].includes(terminal.electrical) }] : [];
      }
      const id = 'anchor-' + index + '-' + i;
      children.push({ id, width: 1, height: 1 });
      return [{ id, driver: /^(?:IN|VIN)/i.test(terminal.name ?? '') }];
    });
    if (ends.length < 2 || new Set(ends.map(({ id }) => ports.get(id) ?? id)).size < 2) continue;
    const hub = 'net-' + index;
    children.push({ id: hub, width: 1, height: 1 });
    const driver = ends.find(({ driver }) => driver) ?? ends[0];
    for (const end of ends) edges.push({
      id: 'edge-' + edges.length, sources: [end === driver ? end.id : hub], targets: [end === driver ? hub : end.id],
    });
  }
  const graph = await elkLoad.value.layout({ id: 'sheet', children, edges, layoutOptions: {
    'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.edgeRouting': 'ORTHOGONAL',
    'elk.layered.spacing.nodeNodeBetweenLayers': String(gap), 'elk.spacing.nodeNode': String(gap),
  } });
  const [xOrigin, yOrigin] = api.placementOrigin(problem, gap);
  const graphBounds = union(graph.children.filter(({ id }) => positions.has(id))
    .map((n) => ({ x1: n.x, y1: n.y, x2: n.x + n.width, y2: n.y + n.height })));
  return graph.children.flatMap(({ id, x, y }) => {
    const group = positions.get(id);
    return group ? group.symbols.map((symbol) => api.refresh({
      ...symbol, point: [
        Math.round((symbol.point[0] - group.box.x1 + x - graphBounds.x1 + xOrigin) / problem.grid) * problem.grid,
        Math.round((symbol.point[1] - group.box.y1 + y - graphBounds.y1 + yOrigin) / problem.grid) * problem.grid,
      ],
    })) : [];
  });
}

function diff(source, result) {
  const before = new Map(source.items.map((i) => [i._id, i]));
  const after = new Map(result.items.map((i) => [i._id, i]));
  return [...new Set([...before.keys(), ...after.keys()])].flatMap((id) =>
    before.get(id) === after.get(id) ? [] : [{ id, before: before.get(id), after: after.get(id) }]);
}
const fixtures = [
  'scripts/tests/fixtures/layout/rc-low-pass.dsn',
  'scripts/tests/fixtures/layout/nand-chain.dsn',
  'bundled-examples/drawings/AMP.dsn',
  'bundled-examples/drawings/embedded-climate-station.dsn',
  'examples/simulation/voltage-divider.dzn',
  'tutorials/spice/circuits/amp-small-signal.dzn',
  'bundled-examples/projects/stereo-transistor-amplifier/Mono amplifier.dsn',
  'scripts/tests/fixtures/layout/inverting-amplifier.dsn',
  'scripts/tests/fixtures/layout/common-emitter.dsn',
  'scripts/tests/fixtures/layout/repeated-channels.dsn',
];
const results = [], pairs = [];
const names = { A: 'Fixed-port ELK', B: 'Circuit rules with row and column placement', C: 'Circuit groups with fixed-port ELK', D: 'Circuit placement with libavoid fallback' };
for (const [index, file] of fixtures.entries()) {
  const drawing = await api.decodeDrawing(await fs.readFile(file));
  const source = drawing.sheets[0];
  const problem = api.extractComposeProblem(source, {});
  if (!problem || !problem.movable.length) {
    results.push({ file, outcome: 'unsupported' });
    continue;
  }
  const local = await measure(() => api.placeCompose(problem, gap, true));
  const baselineMetrics = api.analyseLayout(source, {}, true).metrics;
  const methods = [
    ['A', await measure(() => elkPlacement(problem, false))], ['B', local],
    ['C', await measure(() => elkPlacement(problem, true))], ['D', local],
  ];
  const previews = new Map();
  for (const [method, placement] of methods) {
    const stats = { visibilityCalls: 0, libavoidCalls: 0 };
    const start = performance.now();
    const router = method === 'D' ? (request) => { stats.libavoidCalls++; return avoidRoute(request); }
      : (request) => { stats.visibilityCalls++; return api.visibilityRoute(request); };
    const route = await measure(() => placement.value && api.routeComposePlacement(
      source, problem, placement.value, () => performance.now() - start < 1600, false, router,
    ));
    const verify = await measure(() => route.value
      ? api.verifyNativeLayout(drawing, source, diff(source, route.value))
      : { ok: false, reason: placement.value ? 'routing' : 'placement' });
    const analysis = route.value && api.analyseLayout(route.value, {}, true);
    const quality = analysis && ['wireBodyCollisions', 'textCollisions', 'bodyCollisions', 'overlaps',
      'pinExitViolations', 'diagonalSegments', 'junctionIssues'].every((metric) =>
      analysis.metrics[metric] <= baselineMetrics[metric]);
    const result = { file, method, placementMs: placement.ms, routeMs: route.ms, verifyMs: verify.ms,
      ...stats, outcome: verify.value.ok ? quality ? 'verified' : 'quality' : verify.value.reason, metrics: analysis?.metrics };
    results.push(result);
    if (verify.value.ok && quality) previews.set(method, verify.value.sheet);
  }
  if (previews.size) {
    const bounds = union([source, ...previews.values()].map(api.circuitBounds));
    await fs.writeFile(path.join(output, `${index}-original.svg`), api.renderCircuit(source, bounds));
    for (const [method, schematic] of previews) {
      await fs.writeFile(path.join(output, `${index}-${method}.svg`), api.renderCircuit(schematic, bounds));
      const saved = { ...drawing, sheets: [schematic, ...drawing.sheets.slice(1)] };
      await fs.writeFile(path.join(output, `${index}-${method}.dsn`), new api.ioXML().to_dsn(
        structuredClone(saved), true, true,
      ).tostring());
    }
    if (previews.has('A') && previews.has('B')) pairs.push({ index, file });
  }
}

const obstructed = {
  start: [50, 110], end: [330, 110], page: [420, 220], grid: 5,
  obstacles: [{ x1: 135, y1: 25, x2: 195, y2: 128 }, { x1: 225, y1: 88, x2: 270, y2: 195 }],
  available: () => true,
};
obstructed.clear = ({ a, b }) => obstructed.obstacles.every((r) =>
  Math.max(a[0], b[0]) < r.x1 || Math.min(a[0], b[0]) > r.x2 ||
  Math.max(a[1], b[1]) < r.y1 || Math.min(a[1], b[1]) > r.y2);
const micro = [];
for (const [name, router] of [['visibility', api.visibilityRoute], ['libavoid', avoidRoute]]) {
  const { value, ms } = await measure(() => router(obstructed));
  micro.push({ name, ms, path: value, clear: Boolean(value?.slice(1).every((b, i) =>
    obstructed.clear({ a: value[i], b }))) });
}
let browserAvoid;
if (args.includes('--browser')) {
  const { chromium } = await import('playwright/test');
  const browser = await chromium.launch();
  const origin = 'http://layout-research.invalid';
  const directory = path.dirname(avoidPath);
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await context.route('**/*', (route) => {
      if (!route.request().url().startsWith(origin + '/')) return route.abort();
      switch (new URL(route.request().url()).pathname) {
        case '/': return route.fulfill({ contentType: 'text/html', body: '<title>Layout WASM worker test</title>' });
        case '/index.js': return route.fulfill({ contentType: 'text/javascript', path: path.join(directory, 'index.js') });
        case '/libavoid.wasm': return route.fulfill({ contentType: 'application/wasm', path: path.join(directory, 'libavoid.wasm') });
        case '/probe.mjs': return route.fulfill({ contentType: 'text/javascript', body: `
          import { AvoidLib } from './index.js';
          const entered = performance.now();
          await AvoidLib.load(new URL('./libavoid.wasm', import.meta.url).href);
          const loaded = performance.now();
          const Avoid = AvoidLib.getInstance();
          const router = new Avoid.Router(Avoid.RouterFlag.OrthogonalRouting);
          router.setRoutingParameter(Avoid.RoutingParameter.shapeBufferDistance, 0.5);
          router.setRoutingParameter(Avoid.RoutingParameter.segmentPenalty, 10);
          router.addShape({ x: 135, y: 25, width: 60, height: 103 });
          router.addShape({ x: 225, y: 88, width: 45, height: 107 });
          const connection = router.addConnector({ x: 50, y: 110 }, { x: 330, y: 110 });
          router.processTransaction();
          const points = connection.displayRoute().map(({ x, y }) => [x, y]);
          router.delete();
          postMessage({ loadMs: loaded - entered, routeMs: performance.now() - loaded, points });` });
        default: return route.abort();
      }
    });
    await page.goto(origin + '/');
    browserAvoid = await page.evaluate(() => new Promise((resolve, reject) => {
      const worker = new Worker('/probe.mjs', { type: 'module' });
      worker.addEventListener('message', (event) => { resolve(event.data); worker.terminate(); });
      worker.addEventListener('error', (event) => { reject(new Error(event.message)); worker.terminate(); });
      setTimeout(() => { worker.terminate(); reject(new Error('WASM worker timed out')); }, 10000);
    }));
    browserAvoid.chromium = browser.version();
    browserAvoid.clear = browserAvoid.points.slice(1).every((b, i) =>
      obstructed.clear({ a: browserAvoid.points[i], b }));
  } finally {
    await browser.close();
  }
}
const data = {
  versions: { elk: '0.11.0 (EPL-2.0)', avoid: '0.5.0 (LGPL-2.1-or-later)' },
  assets: { elk: await asset(elkPath), browserAvoid: await asset(path.join(path.dirname(avoidPath), 'index.js')),
    wasm: await asset(path.join(path.dirname(avoidPath), 'libavoid.wasm')) },
  startupMs: { elk: elkLoad.ms, avoid: avoidLoad.ms }, peakRssKiB: process.resourceUsage().maxRSS,
  methods: names, avoidCalls, obstructedMicrofixture: micro, browserAvoid, results,
};
await fs.writeFile(path.join(output, 'ablation.json'), JSON.stringify(data, null, 2) + '\n');
const cards = results.map(({ file, method, outcome }) => {
  const index = fixtures.indexOf(file);
  return `<section><h2>${path.basename(file)} · ${method}</h2><p>${names[method]} · ${outcome}</p>` +
    (outcome === 'verified' ? `<img style="width:100%" src="${index}-${method}.svg" alt="Native proposal">` : '') + '</section>';
});
for (const index of [...new Set(results.filter((result) => result.outcome === 'verified')
  .map(({ file }) => fixtures.indexOf(file)))]) {
  cards.push(`<section><h2>${path.basename(fixtures[index])} · Original</h2>
    <img style="width:100%" src="${index}-original.svg" alt="Original native drawing"></section>`);
}
await fs.writeFile(path.join(output, 'ablation.html'), `<!doctype html><meta charset="utf-8"><title>TinyCAD Compose comparison</title>
<h1>Compose placement and router experiments</h1><main style="display:grid;grid-template-columns:repeat(3,1fr);gap:20px">${cards.join('')}</main>`);
const taskKey = {
  'rc-low-pass.dsn': [
    ['Which component does the signal pass through from IN to OUT?', 'R1'],
    ['Which component and pin connect OUT to GND?', 'C1, pin 2 is on GND'],
  ],
  'nand-chain.dsn': [
    ['Which gate does IN feed first, and which gates does it drive?', 'U83 drives U17 and U42'],
    ['Which output comes from U42?', 'OUT2'],
  ],
  'repeated-channels.dsn': [
    ['Which component lies between IN1 and OUT1?', 'R90'],
    ['Trace IN2 to the corresponding output.', 'IN2 → R1 → OUT2'],
  ],
  'inverting-amplifier.dsn': [
    ['Which resistor carries the signal from OUT to the inverting input?', 'R16 from OUT to U8 pin 2'],
    ['Which power rail feeds U8 pin 7?', 'VCC'],
  ],
};
let random = 1;
const shuffled = [...pairs];
for (let i = shuffled.length - 1; i > 0; i--) {
  random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
  const j = random % (i + 1);
  [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
}
const blind = shuffled.map(({ index, file }, i) => ({
  questionId: 'Drawing ' + (i + 1), source: file, methods: i % 2 ? ['B', 'A'] : ['A', 'B'], index,
  tasks: taskKey[path.basename(file)] ?? [['Trace the input to an output and list the components in order.', 'Check against the original native drawing.']],
}));
await fs.writeFile(path.join(output, 'reader-key.json'), JSON.stringify(blind, null, 2) + '\n');
for (const counterbalanced of [false, true]) {
  const form = counterbalanced ? 'reader-study-reversed.html' : 'reader-study.html';
  const cases = counterbalanced ? [...blind].reverse() : blind;
  await fs.writeFile(path.join(output, form), `<!doctype html><meta charset="utf-8"><title>Schematic reading study</title>
<h1>Schematic reading study</h1><p>Work through the diagrams in order. Record your answer and elapsed time on each side before choosing Left, Right or Tie.</p>
${cases.map(({ questionId, methods, index, tasks }) =>
    `<h2>${questionId}</h2><ol>${tasks.map(([question]) => `<li>${question}</li>`).join('')}</ol>
    <div style="display:grid;grid-template-columns:1fr 1fr">${(counterbalanced ? [...methods].reverse() : methods).map((method, i) => `<figure>
    <figcaption>${i ? 'Right' : 'Left'}</figcaption><img width="100%" alt="Schematic" src="${index}-${method}.svg"></figure>`).join('')}</div>`).join('')}`);
}
console.log(`Compared ${fixtures.length} placements. ${pairs.length} complete A/B pairs. Results in ${output}.`);
