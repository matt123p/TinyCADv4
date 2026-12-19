// Run from the repository root with Gerbonara on the selected Python's path.
// All release archives are temporary fixtures. No example or project is written.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { positionSensorReferences } from './sensor-reference-labels.mjs';
import { layoutRuntime } from '../lib/layout-runtime.mjs';

const api = await layoutRuntime();
const binary = await readFile('node_modules/clipper2-wasm/dist/umd/clipper2z.wasm');
const kernel = await api.loadPolygonKernel(binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength));
const sample = await api.decodeBoard(await readFile('examples/pcb/led-classroom/Reference/LED.dpn'));
const project = { state: 'resolved', snapshot: sample.appliedCircuit, applied: sample.appliedCircuit };
const before = await api.prepareCamPreview(sample, kernel, project);
assert.deepEqual(before.report.issues.map(issue => issue.code), Array(4).fill('silk-mask'));

// Move just the references on a copy, then draw every connection again.
const blank = {
  ...sample, tracks: [], vias: [],
  requiredFeatures: [...sample.requiredFeatures, 'footprint-reference-position'],
  footprints: sample.footprints.map(f => ({ ...f, referencePositionNm: { x: 0, y: 4e6 } })),
};
let manual = blank;
for (const { netId, widthNm, layerId: layer, start, end } of sample.tracks) {
  manual = api.commitManualRoute(manual, {
    netId, widthNm, path: [{ position: start, layer }, { position: end, layer }],
    viaDiameterNm: 650000, viaDrillNm: 300000,
  }, kernel);
}
const request = { job: 'all', session: 'cam', scope: { kind: 'remaining' }, settings: {} };
const proposal = await api.runAutoRoute(api.routingInput(blank), kernel, request);
assert.equal(proposal.joined, 3);
assert.equal(blank.tracks.length, 0);
const automatic = await api.acceptRoutes(blank, request, proposal);
const folder = await mkdtemp(path.join(tmpdir(), 'tinycad-routing-'));
try {
  for (const [kind, board] of Object.entries({ manual, automatic })) {
    const native = path.join(folder, kind + '.dpn');
    const archive = path.join(folder, kind + '.zip');
    await writeFile(native, await api.encodeBoard(board));
    const saved = await api.decodeBoard(await readFile(native));
    const preview = await api.prepareCamPreview(saved, kernel, project);
    assert.deepEqual(preview.report.issues, []);
    const fresh = await api.prepareCamPreview(saved, kernel, project);
    const release = await api.prepareBoardManufacturingRelease(saved, preview, fresh, {
      reviewedFiles: Object.keys(preview.files).filter(name => /\.(gbr|xnc)$/.test(name)),
      deterministic: true,
    });
    await writeFile(archive, await api.archiveBoardReleaseReview(release));
    console.log(kind, execFileSync(process.env.PYTHON || 'python3', [
      'scripts/pcb/check-cam-preview.py', '--classroom-session-board', native, archive,
    ], { encoding: 'utf8' }));
  }
  // Exercise a selected multi-terminal net on the dense board. Read the
  // diagnostic output independently after saving and reopening the PCB.
  const sensor = await api.decodeBoard(await readFile('examples/pcb/mcu-sensor/Sensor.dpn'));
  const circuit = { state: 'resolved', snapshot: sensor.appliedCircuit, applied: sensor.appliedCircuit };
  const initial = await api.prepareCamPreview(sensor, kernel, circuit);
  assert.deepEqual(initial.report.issues.map(i => i.code).sort(), ['silk-edge', ...Array(10).fill('silk-mask')]);
  const sda = sensor.nets.find(n => n.name === 'SDA').id;
  const unrelated = item => item.netId !== sda;
  const input = {
    ...positionSensorReferences(sensor),
    tracks: sensor.tracks.filter(unrelated), vias: sensor.vias.filter(unrelated),
  };
  const selected = { ...request, job: 'sensor', scope: { kind: 'selected', nets: [sda] } };
  const result = await api.runAutoRoute(api.routingInput(input), kernel, selected);
  assert.equal(result.joined, 2);
  const routed = await api.acceptRoutes(input, selected, result);
  const saved = await api.decodeBoard(await api.encodeBoard(routed));
  assert.deepEqual(saved.tracks.filter(unrelated), input.tracks);
  assert.deepEqual(saved.vias.filter(unrelated), input.vias);
  assert.deepEqual(saved.routingRegions, sensor.routingRegions);
  const preview = await api.prepareCamPreview(saved, kernel, circuit);
  assert.deepEqual(preview.report.issues, []);
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
  for (const [name, data] of Object.entries(preview.files)) await zip.add(name, new TextReader(data));
  await zip.add('manifest.json', new TextReader(JSON.stringify(preview.manifest)));
  const archive = path.join(folder, 'sensor.zip');
  await writeFile(archive, await zip.close());
  console.log('sensor', execFileSync(process.env.PYTHON || 'python3', [
    'scripts/pcb/check-cam-preview.py', '--mcu-sensor', archive,
  ], { encoding: 'utf8' }));
} finally {
  await rm(folder, { recursive: true, force: true });
}
