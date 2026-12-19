// Run from the repository root with Gerbonara on the selected Python's path.
// All release archives are temporary fixtures. No example or project is written.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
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
} finally {
  await rm(folder, { recursive: true, force: true });
}
