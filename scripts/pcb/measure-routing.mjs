// Compare deterministic geometry, excluding freshly allocated IDs.
// RSS covers the whole Node harness and both fixtures, including the WASM heap.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { layoutRuntime } from '../lib/layout-runtime.mjs';

const api = await layoutRuntime();
const binary = await readFile('node_modules/clipper2-wasm/dist/umd/clipper2z.wasm');
const kernel = await api.loadPolygonKernel(binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength));
for (const [example, net, required] of [['led-classroom/Reference/LED', null, 3], ['mcu-sensor/Sensor', 'SDA', 2]]) {
  const sample = await api.decodeBoard(await readFile('examples/pcb/' + example + '.dpn'));
  const id = sample.nets.find(n => n.name === net)?.id;
  const keep = item => net && id !== item.netId;
  const input = api.routingInput({ ...sample, tracks: sample.tracks.filter(keep), vias: (sample.vias ?? []).filter(keep) });
  const scope = net ? { kind: 'selected', nets: [id] } : { kind: 'remaining' };
  const runs = [];
  let geometry;
  for (let i = 0; i < 6; i++) {
    const request = { scope, session: example, job: String(i), settings: {} };
    const result = await api.runAutoRoute(input, kernel, request);
    assert.equal(result.joined, required);
    const board = await api.acceptRoutes(input, request, result);
    assert.equal(api.openConnections(api.routeGroups(board, kernel)).length, 0);
    const tracks = result.edit.addedTracks.map(({ id, ...track }) => track);
    const vias = result.edit.addedVias.map(({ id, ...via }) => via);
    if (geometry) assert.deepEqual({ tracks, vias }, geometry);
    geometry = { tracks, vias };
    const bends = tracks.filter((t, index) => {
      const prev = tracks[index - 1];
      if (!prev || prev.layerId !== t.layerId || prev.netId !== t.netId ||
          prev.end.x !== t.start.x || prev.end.y !== t.start.y) return false;
      return (prev.end.x - prev.start.x) * (t.end.y - t.start.y) !==
        (prev.end.y - prev.start.y) * (t.end.x - t.start.x);
    }).length;
    runs.push(Math.round(result.elapsedMs * 10) / 10);
    if (!i) console.log(example, {
      joins: result.joined, attempted: result.results.length, visits: result.visits,
      lengthMm: result.lengthNm / 1e6, vias: vias.length, bends,
      skipped: result.results.filter(r => r.reason).map(r => r.reason),
    });
  }
  console.log({ firstMs: runs[0], warmMs: runs.slice(1), peakRssMiB: Math.ceil(process.resourceUsage().maxRSS / 1024) });
}
