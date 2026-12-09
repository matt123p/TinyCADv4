import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { layoutRuntime } from '../lib/layout-runtime.mjs';

const manifest = JSON.parse(await fs.readFile(new URL('./layout-corpus.json', import.meta.url), 'utf8'));
const args = process.argv.slice(2);
const value = (flag, fallback) => args.includes(flag) ? args[args.indexOf(flag) + 1] : fallback;
const output = path.resolve(value('--output', 'build/layout-corpus'));
const trials = Number(value('--trials', 1));
const withGallery = !args.includes('--metrics-only');
const suite = value('--suite', 'starter');
if (!['starter', 'held-out', 'all'].includes(suite) || !Number.isSafeInteger(trials) || trials < 1)
  throw new Error('Use --suite starter|held-out|all and a positive --trials value.');
const fixtures = suite === 'held-out' ? [] : [...manifest.starter];
if (suite !== 'starter') {
  for (const { directory, family, exclude = [] } of manifest.heldOutGroups) {
    for (const name of (await fs.readdir(directory)).sort()) {
      if (/\.d[sz]n$/i.test(name) && !exclude.includes(name))
        fixtures.push({ file: path.join(directory, name), family, group: directory });
    }
  }
}
if (fixtures.some(({ file }) => path.dirname(path.resolve(file)) === output))
  throw new Error('Choose an output directory outside the source drawing directory.');
await fs.mkdir(output, { recursive: true });
const api = await layoutRuntime();
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const options = { seed: manifest.seed, maxEvaluations: manifest.fixedWorkEvaluations, profile: true };
const run = (fn) => {
  const start = performance.now(), result = fn();
  return { result, ms: performance.now() - start };
};
const quantile = (xs, q) => [...xs].sort((a, b) => a - b)[Math.ceil(q * xs.length) - 1];
const timings = (runs) => ({ trials: runs, median: quantile(runs, 0.5), p95: quantile(runs, 0.95) });
const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);

function perturb(sheet) {
  const symbol = sheet.items.find((item) => item.NodeName === 'symbol' && item.text.some((t) => t.show));
  if (!symbol) return sheet;
  const item = api.refresh({
    ...symbol,
    text: symbol.text.map((t, index) => index === symbol.text.findIndex((f) => f.show)
      ? { ...t, position: [t.position[0] - 12, t.position[1] + 15] } : t),
  });
  const changed = { ...sheet, items: sheet.items.map((i) => i === symbol ? item : i) };
  return api.sameConnectivity(sheet, changed) ? changed : sheet;
}
function sharedBounds(variants) {
  const bounds = variants.map(({ sheet }) => api.circuitBounds(sheet));
  return {
    x1: Math.min(...bounds.map((r) => r.x1)), y1: Math.min(...bounds.map((r) => r.y1)),
    x2: Math.max(...bounds.map((r) => r.x2)), y2: Math.max(...bounds.map((r) => r.y2)),
  };
}
function markDiagnostics(svg, sheet, diagnostics) {
  const marked = new Set(diagnostics.flatMap((issue) => issue.itemIds));
  const boxes = sheet.items.filter(({ _id }) => marked.has(_id)).flatMap((item) => [
    api.bodyRect(item), ...api.texts(item),
    ...('d_points' in item ? item.d_points.slice(1).map(([x, y], index) => {
      const [a, b] = item.d_points[index];
      return { x1: Math.min(x, a), x2: Math.max(x, a), y1: Math.min(y, b), y2: Math.max(y, b) };
    }) : []),
  ].filter(Boolean));
  const layer = boxes.map(({ x1, y1, x2, y2 }) =>
    `<rect x="${x1 - 2}" y="${y1 - 2}" width="${x2 - x1 + 4}" height="${y2 - y1 + 4}" rx="2"/>`).join('');
  return svg.replace('</svg>', `<g stroke="#b91c1c" fill="none" stroke-width="1.5">${layer}</g></svg>`);
}
const records = [], cards = [];
for (const fixture of fixtures) {
  const bytes = await fs.readFile(fixture.file);
  const parseStart = performance.now();
  const drawing = await api.decodeDrawing(bytes);
  const parseMs = performance.now() - parseStart;
  for (const [index, disk] of drawing.sheets.entries()) {
    if (disk.hierarchicalSymbol || disk.kind === 'simulation') continue;
    const { result: source, ms: normaliseMs } = run(() => new api.updateView().tidy_wires(disk));
    const { result: original, ms: analyseMs } = run(() => api.analyseLayout(source));
    const { result: input, ms: perturbMs } = run(() => perturb(source));
    const { result: problem, ms: topologyMs } = run(() => api.extractComposeProblem(source, {}));
    const { result: perturbed } = run(() => api.analyseLayout(input));
    const lockedIds = fixture.lockWires
      ? source.items.filter((item) => item.NodeName === 'wire').map((item) => item._id) : undefined;
    const tidy = () => {
      const search = run(() => api.optimiseLayout(input, { ...options, lockedIds }));
      const verification = run(() => search.result.changes.length
        ? api.verifyNativeLayout({ ...drawing, sheets: drawing.sheets.map((s, n) => n === index ? input : s) },
          input, search.result.changes, search.result.sheet.symbols, false)
        : { ok: true, sheet: input });
      return { search, verification };
    };
    const compose = () => {
      const search = run(() => api.composeLayout(source, { lockedIds }));
      const verification = run(() => search.result.ok
        ? api.verifyNativeLayout({ ...drawing, sheets: drawing.sheets.map((s, n) => n === index ? source : s) },
          source, search.result.changes)
        : { ok: false, reason: search.result.reason });
      return { search, verification };
    };
    const execute = (fn) => {
      let last, times = [];
      const cold = fn();
      for (let trial = 0; trial < trials; trial++) {
        last = fn();
        times.push(last.search.ms + last.verification.ms);
      }
      return { cold, last, times };
    };
    const tidyRun = execute(tidy), composeRun = execute(compose);
    const { search: t, verification: tv } = tidyRun.last;
    const { search: c, verification: cv } = composeRun.last;
    const id = String(records.length + 1).padStart(2, '0') + '-' + path.basename(fixture.file, path.extname(fixture.file)).replace(/[^a-z0-9-]/gi, '-');
    const variants = [
      { name: 'Original', sheet: source, analysis: original },
      { name: 'Perturbed', sheet: input, analysis: perturbed },
    ];
    if (tv.result.ok) variants.push({ name: 'Tidy', sheet: tv.result.sheet, analysis: t.result.after });
    if (cv.result.ok) variants.push({ name: 'Compose', sheet: cv.result.sheet, analysis: c.result.analysis });
    const startRender = performance.now();
    if (withGallery) {
      const bounds = sharedBounds(variants);
      const figures = [];
      for (const { name, sheet, analysis } of variants) {
        const file = id + '-' + name.toLowerCase() + '.svg';
        const svg = api.renderCircuit(sheet, bounds);
        const marked = file.replace('.svg', '-diagnostics.svg');
        await fs.writeFile(path.join(output, file), svg);
        await fs.writeFile(path.join(output, marked), markDiagnostics(svg, sheet, analysis.diagnostics));
        figures.push(`<figure><figcaption>${name}</figcaption><img class="plain" src="${file}" alt="${name} schematic">` +
          `<img class="marked" src="${marked}" alt="${name} schematic with diagnostic overlays"></figure>`);
      }
      const details = [original, perturbed, t.result.after, c.result.analysis].filter(Boolean)
        .map((a) => a.diagnostics.map(({ code, itemIds }) => [code, itemIds]));
      cards.push(`<article><h2>${escape(source.name)} · ${escape(fixture.family)}</h2>` +
        `<p>${escape(fixture.expect || fixture.file)}</p><div class="pair">${figures.join('')}</div>` +
        `<details><summary>Diagnostics with native item IDs</summary><pre>${escape(JSON.stringify(details, null, 2))}</pre></details></article>`);
    }
    records.push({
      id, ...fixture, sheet: source.name, inputSha256: sha256(bytes), parseMs, normaliseMs,
      analyseMs, perturbMs, topologyMs, renderMs: performance.now() - startRender,
      components: source.items.filter((i) => i.NodeName === 'symbol').length,
      pins: source.items.filter((i) => i.NodeName === 'symbol').reduce((n, i) => n + api.pins(i).length, 0),
      segments: source.items.filter((i) => i.NodeName === 'wire').length,
      maxPhysicalFanout: problem ? Math.max(0, ...problem.islands.map((net) => net.terminals.length)) : null,
      feedbackGroups: problem ? api.composeSignalGroups(problem) : [],
      original, perturbed, tidy: {
        ...timings(tidyRun.times), coldMs: tidyRun.cold.search.ms + tidyRun.cold.verification.ms,
        searchMs: t.ms, verifyMs: tv.ms, stop: t.result.stopped,
        changes: t.result.changes.length, evaluations: t.result.evaluations,
        phases: t.result.phaseProgress, verification: tv.result.ok ? 'ok' : tv.result.reason,
        profile: t.result.profile,
        analysis: t.result.after,
      },
      compose: {
        ...timings(composeRun.times), coldMs: composeRun.cold.search.ms + composeRun.cold.verification.ms,
        searchMs: c.ms, verifyMs: cv.ms, candidates: c.result.candidates,
        verification: cv.result.ok ? 'ok' : cv.result.reason, stop: c.result.stopped ?? c.result.reason,
        analysis: c.result.analysis ?? null,
      },
    });
    if (withGallery && cv.result.ok) {
      const document = { ...drawing, sheets: drawing.sheets.map((sheet, n) => n === index ? cv.result.sheet : sheet) };
      const xml = new api.ioXML().to_dsn(structuredClone(document), true, true).tostring();
      await fs.writeFile(path.join(output, id + '-compose.dsn'), xml);
    }
  }
}
const sha = (arg) => execFileSync('git', ['rev-parse', arg], { encoding: 'utf8' }).trim();
await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({
  suite, head: sha('HEAD'), node: process.version, kernel: os.release(), system: os.platform(),
  cpu: os.cpus()[0]?.model, cores: os.availableParallelism(), memoryBytes: os.totalmem(),
  peakRssKiB: process.resourceUsage().maxRSS, options, records,
}, null, 2) + '\n');
if (withGallery) await fs.writeFile(path.join(output, 'index.html'), `<!doctype html><html lang="en"><meta charset="utf-8">
<title>TinyCAD schematic layout review</title>
<style>body{font:15px system-ui;margin:24px;color:#17233b;background:#eff2f6}article{margin:20px 0;padding:16px;background:white}
.pair{display:grid;grid-template-columns:repeat(2, minmax(0,1fr));gap:12px}figure{margin:0;overflow:auto}
figcaption{font-weight:bold}img{display:block}#fit:checked~main img{max-width:100%}
.marked,#issues:checked~main .plain{display:none}#issues:checked~main .marked{display:block}pre{white-space:pre-wrap}</style>
<h1>TinyCAD schematic layout review</h1><input type="checkbox" id="fit" checked><label for="fit">Fit drawings to panels</label>
<input type="checkbox" id="issues"><label for="issues">Show diagnostic overlays</label>
<main>${cards.join('')}</main></html>`);
console.log(`Measured ${records.length} schematic sheets. Results are in ${output}.`);
