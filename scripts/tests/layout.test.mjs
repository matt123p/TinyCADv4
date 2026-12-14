import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFile } from 'node:fs/promises';
import { layoutRuntime } from '../lib/layout-runtime.mjs';

const api = await layoutRuntime();

test('layout cannot rename a scoped net even when its terminal partition stays the same', () => {
  const source = sheet(wire(1, [100, 100], [250, 100]), label(2, [100, 100], 'SENSE'));
  const candidate = { ...source, items: [source.items[0], { ...source.items[1], text: 'RESET' }] };
  assert.equal(api.sameConnectivity(source, candidate), false);
});

function verify(source, candidate) {
  const drawing = { ...api.blank(), sheets: [source] };
  const originals = new Map(source.items.map(item => [item._id, item]));
  const proposed = new Map(candidate.items.map(item => [item._id, item]));
  const changes = [...new Set([...originals.keys(), ...proposed.keys()])].flatMap(id => {
    const before = originals.get(id), after = proposed.get(id);
    return before === after ? [] : [{ id, before, after }];
  });
  return api.verifyNativeLayout(drawing, source, changes, candidate.symbols);
}

test('native equivalence accepts split segments, a new elbow and a redrawn T', () => {
  const a = [100, 100], b = [300, 100], c = [200, 200];
  const mid = [200, 100], joint = { NodeName: 'junction', _id: 4, point: mid };
  const source = sheet(wire(1, a, mid), wire(2, mid, b), wire(3, mid, c), joint);
  const split = { ...source, items: [
    wire(1, a, [150, 100]), wire(9, [150, 100], mid), ...source.items.slice(1),
  ] };
  const moved = [225, 100], elbow = [225, 200];
  const redrawn = { ...source, items: [
    wire(1, a, moved), wire(2, moved, b), wire(3, moved, elbow),
    { ...joint, point: moved }, wire(9, elbow, c),
  ] };
  assert.equal(verify(source, split).ok, true);
  assert.equal(verify(source, redrawn).ok, true);
});

test('native equivalence rejects an open T and an accidental contact at an unjoined crossing', () => {
  const branch = wire(2, [200, 100], [200, 200]);
  const through = wire(1, [100, 100], [300, 100]);
  const joint = { NodeName: 'junction', _id: 3, point: [200, 100] };
  const source = sheet(through, branch, joint);
  assert.equal(verify(source, { ...source, items: [through, branch] }).reason, 'electrical');
  const crossing = sheet(through, wire(2, [200, 50], [200, 200]));
  assert.equal(verify(crossing, { ...crossing, items: [...crossing.items, joint] }).reason, 'electrical');
});

test('native equivalence detects detached labels and opens masked by matching aliases', () => {
  const first = wire(1, [100, 100], [200, 100]);
  const second = wire(2, [200, 100], [300, 100]);
  const left = label(3, [100, 100], 'BUSY'), right = label(4, [300, 100], 'BUSY');
  const source = sheet(first, second, left, right);
  for (const items of [
    [first, wire(2, [220, 100], [300, 100]), left, right],
    [first, second, left, { ...right, point: [300, 110] }],
    [first, second, left, { ...right, text: 'READY' }],
  ]) {
    assert.equal(verify(source, { ...source, items }).reason, 'electrical');
  }
});

for (const name of ['rc-low-pass', 'nand-chain']) {
  test(`Compose redraws ${name} from native terminals and survives save/reopen`, async () => {
    const drawing = await api.decodeDrawing(await readFile(new URL(`./fixtures/layout/${name}.dsn`, import.meta.url)));
    const source = drawing.sheets[0];
    const problem = api.extractComposeProblem(source, {});
    assert.ok(problem.movable.length >= 2);
    assert.ok(problem.movable.every(({ point }) => point.join() === '0,0'));
    assert.ok(problem.fixed.every(({ NodeName }) => NodeName !== 'wire'));
    const result = api.composeLayout(source, { timeLimitMs: 5000 });
    assert.equal(result.ok, true, JSON.stringify(result));
    for (const metric of ['wireBodyCollisions', 'textCollisions', 'overlaps', 'pinExitViolations', 'junctionIssues'])
      assert.equal(result.analysis.metrics[metric], 0, metric);
    const verification = api.verifyNativeLayout(drawing, source, result.changes);
    assert.equal(verification.ok, true, verification.reason);
    const items = verification.sheet.items;
    assert.ok(items.some((item) => item.NodeName === 'junction'));
    const symbols = items.filter((item) => item.NodeName === 'symbol');
    assert.ok(symbols[0].point[0] < symbols[1].point[0]);
    assert.ok(items.filter((item) => item.NodeName === 'wire').every((wire) => wire.d_points.length === 2));

    const shuffled = {
      ...source,
      items: [...source.items.filter((item) => item.NodeName === 'symbol').reverse().map((item, index) => ({
        ...item,
        text: item.text.map((field) => field.description === 'Ref'
          ? { ...field, value: field.value.replace(/\d/g, String(9 - index)) } : field),
      })), ...source.items.filter((item) => item.NodeName !== 'symbol')],
    };
    const reordered = api.composeLayout(shuffled, { timeLimitMs: 5000 });
    assert.equal(reordered.ok, true, JSON.stringify(reordered));
    const position = reordered.sheet.items.find((item) => item._id === symbols[0]._id).point;
    assert.ok(reordered.sheet.items.filter((item) => item.NodeName === 'symbol' && item._id !== symbols[0]._id)
      .every((item) => position[0] < item.point[0]));
  });
}

for (const reference of ['U?', 'U1', '', null]) {
  test(`Compose verifies a redraw with ${reference === null ? 'missing' : JSON.stringify(reference)} references`, async () => {
    const drawing = await api.decodeDrawing(await readFile(new URL('./fixtures/layout/nand-chain.dsn', import.meta.url)));
    const original = drawing.sheets[0];
    const source = drawing.sheets[0] = {
      ...original,
      items: original.items.map((item) => item.NodeName === 'symbol' ? {
        ...item,
        text: item.text.flatMap((field) => field.description !== 'Ref' ? [field] :
          reference === null ? [] : [{ ...field, value: reference }]),
      } : item),
    };
    const result = api.composeLayout(source, { timeLimitMs: 5000 });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(api.verifyNativeLayout(drawing, source, result.changes).ok, true);
    const placements = source.items.filter((item) => item.NodeName === 'symbol');
    for (const before of placements) {
      const after = result.sheet.items.find((item) => item._id === before._id);
      assert.equal(after.text.find((field) => field.description === 'Ref')?.value, reference ?? undefined);
    }
    const [, a, b] = placements;
    const swapped = [
      { id: a._id, before: a, after: { ...a, point: b.point } },
      { id: b._id, before: b, after: { ...b, point: a.point } },
    ];
    assert.equal(api.verifyNativeLayout(drawing, source, swapped).reason, 'electrical');
  });
}

test('Compose verifies both wired contacts of a symbol with repeated pin numbers', async () => {
  const xml = new api.XMLBuilder();
  const fixture = await readFile(new URL('./fixtures/layout/rc-low-pass.dsn', import.meta.url), 'utf8');
  xml.fromText(fixture.replaceAll('number="2"', 'number="1"'));
  const drawing = new api.ioXML().from_dsn(xml);
  const source = drawing.sheets[0];
  const resistor = source.items.find((item) => item.NodeName === 'symbol' &&
    item.text.some((field) => field.description === 'Ref' && field.value === 'R1'));
  assert.deepEqual(api.pins(resistor).map((pin) => pin.number), ['1', '1']);
  const result = api.composeLayout(source, { timeLimitMs: 5000 });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(api.verifyNativeLayout(drawing, source, result.changes).ok, true);

  const swapped = {
    ...resistor,
    _symbol: { ...resistor._symbol, outlines: resistor._symbol.outlines.map((outline) => {
      const [first, second] = outline.active_points;
      return { ...outline, active_points: [
        { ...first, pos: second.pos }, { ...second, pos: first.pos },
      ] };
    }) },
  };
  assert.equal(api.verifyNativeLayout(drawing, source,
    [{ id: resistor._id, before: resistor, after: swapped }]).reason, 'electrical');
  assert.equal(api.sameConnectivity(source, {
    ...source, items: source.items.map((item) => item === resistor ? swapped : item),
  }), false);
});

test('Compose reports a fixed boundary when all attached wires are locked', async () => {
  const drawing = await api.decodeDrawing(await readFile(new URL('./fixtures/layout/rc-low-pass.dsn', import.meta.url)));
  const source = drawing.sheets[0];
  const lockedIds = source.items.filter((item) => item.NodeName === 'wire').map((item) => item._id);
  assert.equal(api.composeLayout(source, { lockedIds }).reason, 'fixed-boundary');
});

for (const excludeWire of [false, true]) {
  test(`Compose redraws selected components around ${excludeWire ? 'a fixed stretch of wire' : 'an unselected junction'}`, async () => {
    const drawing = await api.decodeDrawing(await readFile(new URL('./fixtures/layout/rc-low-pass.dsn', import.meta.url)));
    const source = drawing.sheets[0];
    const tap = source.items.find((item) => item.NodeName === 'junction');
    const fixedWire = excludeWire && source.items.find((item) => item.NodeName === 'wire' &&
      item.d_points.every(([x, y]) => x <= tap.point[0] && y === tap.point[1]));
    const selectedIds = source.items.filter((item) => item !== fixedWire &&
      ['symbol', 'wire'].includes(item.NodeName)).map((item) => item._id);
    const problem = api.extractComposeProblem(source, { selectedIds });
    assert.equal(problem.movable.length, 2);
    const result = api.composeLayout(source, { selectedIds, timeLimitMs: 5000 });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.ok(result.changes.some(({ before }) => before?.NodeName === 'symbol'));
    assert.ok(result.changes.every(({ id, before }) => !before || selectedIds.includes(id)));
    assert.deepEqual(result.sheet.items.filter((item) => item.NodeName === 'junction' &&
      item.point.join() === tap.point.join()), [tap]);
    if (fixedWire) assert.ok(result.sheet.items.includes(fixedWire));
    assert.equal(api.verifyNativeLayout(drawing, source, result.changes).ok, true);
  });
}

test('Compose uses an unselected T junction as a fixed routing boundary', async () => {
  const drawing = await api.decodeDrawing(await readFile(new URL('./fixtures/layout/rc-low-pass.dsn', import.meta.url)));
  const source = drawing.sheets[0];
  const tap = source.items.find((item) => item.NodeName === 'junction');
  const selectedIds = source.items.filter((item) =>
    (item.NodeName === 'symbol' && item.text.some((field) => field.value === 'R1')) ||
    (item.NodeName === 'wire' && item.d_points.every(([x]) => x <= tap.point[0]) &&
      item.d_points.some(([x]) => x < tap.point[0])),
  ).map((item) => item._id);
  const problem = api.extractComposeProblem(source, { selectedIds });
  assert.ok(problem.islands.some((net) => net.boundaries.some((point) => point.join() === tap.point.join())));
  const result = api.composeLayout(source, { selectedIds, timeLimitMs: 5000 });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(result.changes.every((change) => !change.before || selectedIds.includes(change.id)));
  assert.equal(result.sheet.items.find((item) => item._id === tap._id), tap);
  assert.equal(api.verifyNativeLayout(drawing, source, result.changes).ok, true);
});

test('a locked wire midpoint stays fixed while its selected branch is composed', async () => {
  const drawing = await api.decodeDrawing(await readFile(new URL('./fixtures/layout/rc-low-pass.dsn', import.meta.url)));
  const original = drawing.sheets[0], tap = original.items.find((item) => item.NodeName === 'junction');
  const key = (point) => point.slice(0, 2).join(',');
  const through = original.items.filter((item) => item.NodeName === 'wire' &&
    item.d_points.every((point) => point[1] === tap.point[1]) &&
    item.d_points.some((point) => key(point) === key(tap.point)));
  const locked = {
    ...through[0], d_points: through.flatMap((item) => item.d_points).filter((point) => key(point) !== key(tap.point)),
  };
  const source = drawing.sheets[0] = {
    ...original, items: original.items.flatMap((item) => item === through[0] ? [locked] : item === through[1] ? [] : [item]),
  };
  const selectedIds = source.items.filter((item) =>
    item.NodeName === 'symbol' && item.text.some((field) => field.value === 'C1') ||
    item.NodeName === 'wire' && item.d_points.every((point) => point[0] === tap.point[0]),
  ).map((item) => item._id);
  const result = api.composeLayout(source, { selectedIds, lockedIds: [locked._id], timeLimitMs: 5000 });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.sheet.items.find((item) => item._id === locked._id), locked);
  assert.equal(api.verifyNativeLayout(drawing, source, result.changes).ok, true);
});

test('Compose routes a shared tree for ten receivers, keeping the output bank ordered', async () => {
  const drawing = await api.decodeDrawing(await readFile(new URL('./fixtures/layout/digital-fanout-ten.dsn', import.meta.url)));
  const source = drawing.sheets[0], problem = api.extractComposeProblem(source, {});
  assert.equal(Math.max(...problem.islands.map((net) => net.terminals.length)), 11);
  const result = api.composeLayout(source, { timeLimitMs: 5000 });
  assert.equal(result.ok, true, JSON.stringify(result));
  const after = result.sheet;
  const receiverOutputs = after.items.filter((item) => item.NodeName === 'symbol' &&
    !item.text.some((field) => field.value === 'U99')).sort((a, b) =>
    Number(a.text.find((field) => field.description === 'Ref').value.slice(1)) -
    Number(b.text.find((field) => field.description === 'Ref').value.slice(1)),
  ).map((symbol) => api.pins(symbol).find((pin) => pin.number === '3').p[1]);
  assert.deepEqual(receiverOutputs, [...receiverOutputs].sort((a, b) => a - b));
  assert.equal(new Set(after.items.filter((item) => item.NodeName === 'wire').map(
    (item) => item.d_points.map((p) => p.join(',')).sort().join('|'),
  )).size, after.items.filter((item) => item.NodeName === 'wire').length);
  assert.equal(result.analysis.metrics.wireBodyCollisions, 0);
  assert.ok(result.analysis.metrics.crossings <= 6);
  assert.equal(api.verifyNativeLayout(drawing, source, result.changes).ok, true);
});

test('directed placement identifies a feedback group and records its original wires', async () => {
  const drawing = await api.decodeDrawing(await readFile(new URL('./fixtures/layout/nand-chain.dsn', import.meta.url)));
  const problem = api.extractComposeProblem(drawing.sheets[0], {});
  const [driver, second] = problem.movable;
  assert.deepEqual(api.composeSignalGroups(problem), []);
  const feedback = {
    wireIds: [700], dotIds: [], boundaries: [], frozen: false, terminals: [
      { kind: 'pin', id: second._id, pin: '3', pinIndex: api.pins(second).find((p) => p.number === '3').pinIndex, electrical: 1, name: '1Y' },
      { kind: 'pin', id: driver._id, pin: '2', pinIndex: api.pins(driver).find((p) => p.number === '2').pinIndex, electrical: 0, name: '1B' },
    ],
  };
  const [cycle] = api.composeSignalGroups({ ...problem, islands: [...problem.islands, feedback] });
  assert.deepEqual(new Set(cycle.members), new Set([driver._id, second._id]));
  assert.ok(cycle.feedbackWireIds.includes(700));
});

for (const [file, role, label] of [
  ['inverting-amplifier', 'feedback', 'IN'],
  ['common-emitter', 'common-emitter', 'VCC'],
  ['repeated-channels', 'channels', 'OUT2'],
]) {
  test(`Compose recognizes ${role} only with the corresponding native terminals`, async () => {
    const drawing = await api.decodeDrawing(await readFile(new URL(`./fixtures/layout/${file}.dsn`, import.meta.url)));
    const source = drawing.sheets[0], problem = api.extractComposeProblem(source, {});
    const [group] = api.recognizeComposeGroups(problem);
    assert.equal(group?.kind, role);
    const nearMiss = {
      ...source,
      items: source.items.map((item) => item.text === label ? { ...item, text: 'UNCLASSIFIED' } : item),
    };
    if (role !== 'common-emitter') {
      assert.ok(!api.recognizeComposeGroups(api.extractComposeProblem(nearMiss, {})).some((match) => match.kind === role));
    } else {
      // A capacitor or passive circuit on this collector net supplies no load-bias evidence.
      const load = source.items.find((item) => item._id === group.members[2]);
      const atypical = { ...source, items: source.items.map((item) => item === load ? {
        ...load, _symbol: { ...load._symbol, ref: { ...load._symbol.ref, value: 'C?' } },
      } : item) };
      assert.ok(!api.recognizeComposeGroups(api.extractComposeProblem(atypical, {})).some((match) => match.kind === role));
    }
    const locked = api.extractComposeProblem(source, { lockedIds: [group.members.at(-1)] });
    assert.ok(!api.recognizeComposeGroups(locked).some((match) => match.kind === role));
    const result = api.composeLayout(source, { timeLimitMs: 5000 });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.analysis.metrics.pinExitViolations, 0);
    assert.equal(result.analysis.metrics.wireBodyCollisions, 0);
    assert.equal(result.analysis.metrics.textCollisions, 0);
    assert.equal(api.verifyNativeLayout(drawing, source, result.changes).ok, true);
    if (role === 'channels') {
      const [first, second] = group.members.map((id) => result.sheet.items.find((item) => item._id === id));
      assert.equal(first.point[0], second.point[0]);
      assert.ok(first.point[1] < second.point[1]);
    }
  });
}

test('native equivalence rejects swapped package pins and preserves an open pin', async () => {
  const drawing = await api.decodeDrawing(await readFile(new URL('./fixtures/layout/nand-chain.dsn', import.meta.url)));
  const source = drawing.sheets[0], gate = source.items.find((item) => item.NodeName === 'symbol');
  const proposed = {
    ...gate,
    _symbol: { ...gate._symbol, outlines: gate._symbol.outlines.map((outline) => ({
      ...outline, active_points: outline.active_points.map((p) => ({ ...p, pin: {
        ...p.pin, number: p.pin.number === '1' ? '2' : p.pin.number === '2' ? '1' : p.pin.number,
      } })),
    })) },
  };
  const before = structuredClone(source);
  assert.equal(api.verifyNativeLayout(drawing, source, [{ id: gate._id, before: gate, after: proposed }]).reason, 'electrical');
  const result = api.composeLayout(source, { timeLimitMs: 5000 });
  assert.equal(result.ok, true);
  assert.equal(api.verifyNativeLayout(drawing, source, result.changes).ok, true);
  assert.deepEqual(source, before);
});

test('native equivalence rejects power shorts, wire type changes and unsupported bus geometry', () => {
  const power = (id, p, text) => ({ ...label(id, p, text), NodeName: 'power', which: 4 });
  const a = wire(1, [100, 100], [250, 100]), b = wire(2, [250, 200], [450, 200]);
  const input = sheet(a, b, power(3, [100, 100], 'AVDD'), power(4, [450, 200], 'DVDD'));
  assert.equal(verify(input, { ...input, items: [...input.items, wire(5, [250, 100], [250, 200])] }).reason, 'electrical');
  assert.equal(verify(input, { ...input, items: [{ ...a, net_type: 'supply' }, ...input.items.slice(1)] }).reason, 'electrical');
  const bus = sheet({ NodeName: 'buswire', _id: 7, d_points: [[100, 100], [450, 100]] });
  assert.equal(verify(bus, bus).reason, 'attachments');
});

test('cached indexed scoring agrees with a full scan for seeded speculative edits', async () => {
  const native = await api.decodeDrawing(await readFile(new URL('../../bundled-examples/drawings/embedded-climate-station.dsn', import.meta.url)));
  let current = native.sheets[0];
  const geometry = new api.LayoutGeometry();
  let random = 1;
  for (let i = 0; i < 24; i++) {
    random = (Math.imul(1664525, random) + 1013904223) >>> 0;
    const eligible = current.items.filter((item) => ['wire', 'symbol', 'label'].includes(item.NodeName));
    const item = eligible[random % eligible.length], delta = (random % 13) - 6;
    const changed = item.NodeName === 'wire'
      ? { ...item, d_points: item.d_points.map(([x, y]) => [x + delta, y - delta]) }
      : api.refresh({ ...item, point: [item.point[0] + delta, item.point[1] - delta] });
    const proposal = { ...current, items: current.items.map((candidate) => candidate === item ? changed : candidate) };
    for (const candidate of [proposal, current]) {
      const options = api.settings(candidate);
      assert.deepEqual(api.analysePrepared(candidate, options, geometry),
        api.analysePrepared(candidate, options, new api.LayoutGeometry(false)));
    }
    if (i % 2) current = proposal;
  }
});

async function amplifierFixture(name = 'amplifier.dsn') {
  const xml = new api.XMLBuilder();
  xml.fromText(await readFile(new URL('./fixtures/' + name, import.meta.url), 'utf8'));
  return new api.ioXML().from_dsn(xml).sheets[0];
}

test('auto-layout reanchors offset symbols on the sheet grid without moving artwork or wires', () => {
  const xml = new api.XMLBuilder();
  const instance = (ref, pos, rotate) =>
    `<SYMBOL pos="${pos}" id="1" scale_x="1" scale_y="1" rotate="${rotate}" part="0" show_power="1">
      <FIELD pos="82,44" value="${ref}" description="Ref" type="0" show="1"/>
    </SYMBOL>`;
  xml.fromText(`<TinyCADSheets><TinyCAD><NAME>Offset symbols</NAME>
    <DETAILS><GRID spacing="100" snap="1"/></DETAILS>
    <SYMBOLDEF id="1"><NAME type="0">Resistor</NAME><GUID>offset-resistor</GUID>
      <REF type="0">R?</REF><PPP>1</PPP><REF_POINT pos="0,0" power="false" part="1"/>
      <TinyCAD>
        <PIN pos="80,48" direction="0" number="1" length="7" which="0" part="0" show="1"/>
        <PIN pos="80,40" direction="1" number="2" length="7" which="0" part="0" show="1"/>
        <RECTANGLE a="79,41.4" b="81,46.6" style="1" fill="0"/>
      </TinyCAD>
    </SYMBOLDEF>
    ${instance('R1', '0,0', 0)}
    ${instance('R2', '100,100', 5)}
    <WIRE a="80,48" b="80,52"/>
  </TinyCAD></TinyCADSheets>`);
  const codec = new api.ioXML();
  const drawing = codec.from_dsn(xml);
  const source = drawing.sheets[0];
  const symbols = source.items.filter(item => item.NodeName === 'symbol');
  const pinPositions = item => api.pins(item).map(pin => pin.p);
  assert.equal(source.details.grid, 10);

  const result = solve(source, { phases: [], disturbance: 'low' });
  assert.equal(result.changes.length, 2);
  for (const [index, original] of symbols.entries()) {
    const repaired = result.sheet.items.find(item => item._id === original._id);
    assert.notDeepEqual(repaired.point, original.point);
    const grid = source.details.grid;
    assert.ok(repaired.point.every(coordinate => coordinate % grid === 0));
    assert.ok(pinPositions(repaired).flat().every(coordinate => coordinate % grid === 0));
    assert.deepEqual(pinPositions(repaired), pinPositions(original));
    assert.deepEqual(api.symbolArtwork(repaired), api.symbolArtwork(original));
    assert.deepEqual(api.texts(repaired), api.texts(original));
    const bounds = api.bodyRect(repaired);
    const body = api.symbolArtwork(repaired).body;
    assert.ok(bounds.x1 <= body.x1 && body.x2 <= bounds.x2 &&
      bounds.y1 <= body.y1 && body.y2 <= bounds.y2, 'selection bounds contain the body');
    assert.equal(repaired._symbol, result.sheet.symbols[1]);
    assert.equal(repaired, result.changes[index].after);
  }
  assert.equal(solve(result.sheet, { phases: [] }).changes.length, 0);

  const selection = solve(source, { phases: [], selectedIds: [symbols[0]._id] });
  assert.equal(selection.changes.length, 1);
  const repaired = selection.changes[0].after;
  assert.notEqual(repaired._symbol.id, symbols[0]._symbol.id);
  assert.equal(selection.sheet.symbols[repaired._symbol.id], repaired._symbol);
  assert.equal(selection.sheet.items.find(item => item._id === symbols[1]._id), symbols[1]);
  const saved = new api.XMLBuilder();
  saved.fromText(codec.to_dsn({ ...drawing, sheets: [selection.sheet] }, true, true).tostring());
  const reopened = codec.from_dsn(saved).sheets[0].items.filter(item => item.NodeName === 'symbol');
  assert.deepEqual(reopened.map(pinPositions), symbols.map(pinPositions));
  assert.deepEqual(reopened.map(api.bodyRect), [api.bodyRect(repaired), api.bodyRect(symbols[1])]);
});

function assertTransistorExits(sheet) {
  const transistors = sheet.items.filter(i => i.NodeName === 'symbol' &&
    i.text.some(t => t.description === 'Ref' && ['Q1', 'Q2'].includes(t.value)));
  assert.equal(transistors.length, 2, 'fixture includes both transistors from the reported circuit');
  for (const symbol of transistors) {
    const bounds = api.bodyRect(symbol);
    const centre = [(bounds.x1 + bounds.x2) / 2, (bounds.y1 + bounds.y2) / 2];
    for (const pin of api.pins(symbol)) {
      const incident = sheet.items.filter(i => i.NodeName === 'wire' &&
        i.d_points.some(p => p[0] === pin.p[0] && p[1] === pin.p[1]));
      assert.ok(incident.length, 'transistor pin must remain wired');
      for (const wire of incident) {
        const other = wire.d_points.find(p => p[0] !== pin.p[0] || p[1] !== pin.p[1]);
        assert.ok((other[0] - pin.p[0]) * (pin.p[0] - centre[0]) +
          (other[1] - pin.p[1]) * (pin.p[1] - centre[1]) > 0,
        'wire must leave transistor artwork instead of doubling back into it');
      }
    }
  }
}

test('a label at an explicit junction can fit an incident wire without moving the branch', () => {
  const input = sheet(
    wire(1, [100, 100], [200, 100]),
    wire(2, [100, 100], [100, 200]),
    { NodeName: 'junction', _id: 3, point: [100, 100] },
    label(4, [100, 100], 'BASE'),
  );
  const r = solve(input, { phases: ['net-labels'], lockedIds: [1, 2, 3] });
  assert.ok(r.before.metrics.labelOverhangs > 0);
  assert.equal(r.after.metrics.labelOverhangs, 0);
  assert.ok(r.changes.every(c => c.id === 4));
});

test('a label on an unjoined crossing retains its exact electrical anchor', () => {
  const input = sheet(
    wire(1, [0, 100], [200, 100]),
    wire(2, [100, 0], [100, 200]),
    label(3, [100, 100], 'BASE'),
  );
  const r = solve(input, { phases: ['net-labels'] });
  assert.deepEqual(r.sheet.items.find(i => i._id === 3).point, [100, 100]);
  assert.equal(r.changes.length, 0);
});

for (const disturbance of ['low', 'medium', 'high']) {
  test(`the actual amplifier does not acquire transistor pin loops at ${disturbance} strength`, async () => {
    const input = await amplifierFixture();
    assertTransistorExits(input);
    const r = solve(input, { disturbance });
    assertTransistorExits(r.sheet);
  });

  test(`the actual amplifier's existing pin loops are removed at ${disturbance} strength`, async () => {
    const input = await amplifierFixture('amplifier-with-pin-loops.dsn');
    assert.throws(() => assertTransistorExits(input), /doubling back/);
    const r = solve(input, { disturbance });
    assertTransistorExits(r.sheet);
    assert.ok(r.after.metrics.bends < r.before.metrics.bends);
    assert.ok(r.after.metrics.wireLength < r.before.metrics.wireLength);
  });
}

test('hidden transistor connection points have no rendered stem or inward lead constraint', async () => {
  const sheet = await amplifierFixture();
  const original = sheet.items.find(i => i.NodeName === 'symbol' && i.text.some(t => t.value === 'Q2'));
  for (let rotation = 0; rotation < 8; rotation++) {
    for (const [scale_x, scale_y] of [[1, 1], [-1, 1], [2, 0.5]]) {
      const symbol = api.refresh({ ...original, rotation, scale_x, scale_y });
      const body = api.bodyRect(symbol);
      for (const pin of api.pins(symbol)) {
        assert.equal(pin.length, 0, 'the hidden pin length in the file is not visible artwork');
        const dx = pin.p[0] - (body.x1 + body.x2) / 2;
        const dy = pin.p[1] - (body.y1 + body.y2) / 2;
        assert.ok(dx * pin.direction[0] + dy * pin.direction[1] >= 0);
      }
      const artwork = api.symbolArtwork(symbol);
      assert.deepEqual(artwork.obstacles, [artwork.body], 'undrawn pin stems and pin names reserve no space');
    }
  }
  assert.ok(original._symbol.outlines[0].active_points.every(p => p.pin.which === 5 && p.pin.length === 30),
    'the native symbol metadata must stay intact');
});

test('point-to-point routing avoids backtracking into a hidden transistor pin', async () => {
  const sheet = await amplifierFixture();
  const symbol = sheet.items.find(i => i.NodeName === 'symbol' && i.text.some(t => t.value === 'Q2'));
  const pin = api.pins(symbol).find(({ p, direction }) => {
    const bounds = api.bodyRect(symbol);
    return (p[0] - (bounds.x1 + bounds.x2) / 2) * direction[0] +
      (p[1] - (bounds.y1 + bounds.y2) / 2) * direction[1] > 0;
  });
  assert.ok(pin);
  const [x, y] = pin.p;
  const [dx, dy] = pin.direction;
  const farSide = [x - dx * 180, y - dy * 180];
  const route = new api.PointToPointWireRouter({ ...sheet, items: [symbol] }).route(pin.p, farSide, null, true);
  assert.ok(route.length >= 3);
  assert.deepEqual(route.at(-1), farSide);
  assert.ok((route[1][0] - x) * dx + (route[1][1] - y) * dy >= 0);
});

function optocouplerSheet() {
  const xml = new api.XMLBuilder();
  const side = (x, direction, numbers) => numbers.map((number, index) =>
    `<PIN pos="${x},${15 + index * 2}" direction="${direction}" number="${number}" length="20" which="0" part="0" show="1"/>`).join('');
  xml.fromText(`<TinyCAD><NAME>Optocoupler</NAME><DETAILS><GRID spacing="100" snap="1"/></DETAILS>
    <SYMBOLDEF id="1"><NAME type="0">Optocoupler</NAME><GUID>optocoupler</GUID>
      <REF type="0">U?</REF><PPP>1</PPP><REF_POINT pos="0,0" power="false" part="1"/>
      <TinyCAD><RECTANGLE a="20,6" b="56,30" style="1" fill="0"/>
      ${side(16, 3, [1, 2, 4, 3])}${side(60, 2, [7, 6])}</TinyCAD>
    </SYMBOLDEF><SYMBOL pos="100,100" id="1" scale_x="1" scale_y="1" rotate="0" part="0" show_power="1">
      <FIELD pos="0,0" value="U1" description="Ref" type="0" show="0"/>
    </SYMBOL>
  </TinyCAD>`);
  return new api.ioXML().from_dsn(xml).sheets[0];
}

test('the router keeps an off-grid optocoupler pin and avoids routing through the body', () => {
  const sheet = optocouplerSheet();
  const symbol = sheet.items.find(item => item.NodeName === 'symbol');
  const { p: start } = api.pins(symbol).find(pin => pin.number === '4');
  assert.ok(start.some(coordinate => coordinate % sheet.details.grid !== 0));
  const end = [start[0] + 300, start[1]];
  const route = new api.PointToPointWireRouter(sheet).route(start, end, [start, end], true);
  assert.deepEqual(route[0], start);
  assert.deepEqual(route.at(-1), end);
  assert.equal(route[1][1], start[1]);
  assert.ok(route[1][0] < start[0]);
  const routed = { ...sheet, items: [...sheet.items, wire(901, ...route)] };
  const { metrics } = api.analyseLayout(routed);
  assert.equal(metrics.diagonalSegments, 0);
  assert.equal(metrics.wireBodyCollisions, 0);
});

test('auto-layout reroutes a native wire chain running backwards through an optocoupler pin', () => {
  const sheet = optocouplerSheet();
  const symbol = sheet.items.find(item => item.NodeName === 'symbol');
  const { p: start } = api.pins(symbol).find(pin => pin.number === '4');
  const elbow = [start[0] + 25, start[1]];
  const outside = [elbow[0], start[1] + 110];
  sheet.items.push(wire(901, start, elbow), wire(902, elbow, outside),
    wire(903, outside, [start[0] - 90, outside[1]]));
  const result = solve(sheet, { phases: ['routing'] });
  assert.ok(result.before.metrics.pinExitViolations > 0);
  assert.ok(result.before.metrics.wireBodyCollisions > 0);
  assert.equal(result.after.metrics.pinExitViolations, 0);
  assert.equal(result.after.metrics.wireBodyCollisions, 0);
  assert.equal(result.connectivityPreserved, true);
});

test('the router and auto-layout clear a wire crossing an optocoupler pin stem away from its hotspot', () => {
  const sheet = optocouplerSheet();
  const symbol = sheet.items.find(item => item.NodeName === 'symbol');
  const { p } = api.pins(symbol).find(pin => pin.number === '1');
  const x = p[0] + 10;
  const start = [x, p[1] - 90], end = [x, p[1] + 110];
  const outward = wire(900, [p[0] - 30, p[1]], p);
  const crossing = wire(901, start, end);
  const cleanSheet = { ...sheet, items: [...sheet.items, outward] };
  const source = { ...cleanSheet, items: [...cleanSheet.items, crossing] };
  const before = api.analyseLayout(source);
  assert.ok(before.diagnostics.some(issue => issue.code === 'wire-pin' && issue.itemIds[0] === crossing._id));
  assert.ok(!before.diagnostics.some(issue => issue.code === 'wire-body' ||
    issue.code === 'wire-pin' && issue.itemIds[0] === outward._id));

  const route = new api.PointToPointWireRouter(cleanSheet).route(start, end, [start, end], true);
  assert.deepEqual(route[0], start);
  assert.deepEqual(route.at(-1), end);
  assert.equal(api.analyseLayout({ ...cleanSheet, items: [...cleanSheet.items, wire(901, ...route)] })
    .metrics.wireBodyCollisions, 0);

  const result = solve(source, { phases: ['routing'], lockedIds: [symbol._id, outward._id] });
  assert.equal(result.after.metrics.wireBodyCollisions, 0);
  assert.equal(result.connectivityPreserved, true);
});
const font = {
  font_name: 'Arial',
  font_size: 9,
  font_bold: false,
  font_italic: false,
  font_colour: '#ff0000',
};
const wire = (id, ...ps) => ({
  NodeName: 'wire',
  _id: id,
  d_points: ps,
  _magnetic: null,
});
const label = (id, p, text = 'OUT') =>
  api.refresh({
    ...font,
    NodeName: 'label',
    _id: id,
    point: p,
    text,
    rotation: 0,
    which: 0,
    textData: null,
  });
const sheet = (...items) => ({
  ...api.blank().sheets[0],
  items,
  details: { ...api.blank().sheets[0].details, grid: 5 },
});
function symbol(
  id,
  x,
  y,
  {
    width = 40,
    height = 20,
    ports = [
      [-40, -10, 0],
      [0, -10, 2],
    ],
    showText = true,
    rotation = 0,
  } = {},
) {
  const active_points = ports.map(([px, py, r], i) => ({
    pos: [px, py],
    part: 0,
    power: false,
    pin: {
      ...font,
      NodeName: 'pin',
      _id: 10000 + id * 10 + i,
      point: [px, py],
      rotation: r,
      name: '',
      number: String(i + 1),
      length: 5,
      which: 0,
      elec: 4,
      part: 0,
      show_name: false,
      show_number: false,
    },
  }));
  return api.refresh({
    ...font,
    NodeName: 'symbol',
    _id: id,
    point: [x, y],
    rotation,
    scale_x: 1,
    scale_y: 1,
    part: 0,
    show_power: false,
    allow_resize: false,
    hints: [],
    _active_points: null,
    textData: [],
    text: [
      {
        description: 'Ref',
        value: 'R' + id,
        show: showText,
        display: 0,
        position: [-30, -15],
      },
      {
        description: 'Value',
        value: '1k',
        show: showText,
        display: 0,
        position: [-30, -5],
      },
      {
        description: '$$SPICE',
        value: 'private simulation data',
        show: false,
        display: 0,
        position: [0, 0],
      },
    ],
    _symbol: {
      id,
      uid: 'test-' + id,
      parts: 1,
      heterogeneous: false,
      name: { value: 'Test', type: 0 },
      ref: { value: 'R', type: 0 },
      outlines: [
        { items: [], size: [width, height], ref_point: [0, 0], active_points },
      ],
    },
  });
}
function solve(s, o = {}) {
  const original = JSON.stringify(s),
    result = api.optimiseLayout(s, { disturbance: 'high', ...o });
  assert.ok(
    JSON.stringify(s) === original,
    'must not mutate caller-owned sheet or symbol caches',
  );
  assert.ok(
    api.sameConnectivity(s, result.sheet, result.wireOrigins),
    'physical and electrical partitions',
  );
  assert.ok(
    result.sheet.items
      .filter((i) => i.NodeName === 'wire')
      .every((w) => w.d_points.length === 2),
    'native segment representation',
  );
  for (const key of [
    'bodyCollisions',
    'wireBodyCollisions',
    'crossings',
    'overlaps',
    'diagonalSegments',
    'pinExitViolations',
    'textCollisions',
    'labelOverhangs',
  ])
    assert.ok(result.after.metrics[key] <= result.before.metrics[key], key);
  const textCodes = new Set(['text-wire', 'text-body', 'text-overlap']);
  const pairKey = (d, origins = {}) =>
    d.code +
    ':' +
    d.itemIds
      .map((id) => origins[id] ?? id)
      .sort((a, b) => a - b)
      .join(',');
  const originalPairs = new Set(
    result.before.diagnostics
      .filter((d) => textCodes.has(d.code))
      .map((d) => pairKey(d)),
  );
  for (const d of result.after.diagnostics.filter((d) => textCodes.has(d.code)))
    assert.ok(
      originalPairs.has(pairKey(d, result.wireOrigins)),
      'must not trade an old text collision for a new pair',
    );
  return result;
}

test('routing cannot shortcut across another wire endpoint, even when nativeWireJunctions is false', () => {
  const input = sheet(
    wire(1,[0,0],[0,40],[80,40],[80,0]),
    wire(2,[40,0],[40,-40]),
  );
  const unsafe = {...input,items:[wire(1,[0,0],[80,0]),input.items[1]]};
  assert.equal(api.connectivitySignature(input),api.connectivitySignature(unsafe),
    'the literal netlist misses the unmarked T contact');
  assert.equal(api.sameConnectivity(input,unsafe),false,
    'native endpoint joining must detect the short');
  const result = solve(input,{phases:['routing'],lockedIds:[2],nativeWireJunctions:false});
  assert.ok(api.sameConnectivity(api.withNativeJunctions(input),api.withNativeJunctions(result.sheet),result.wireOrigins));
});

test('routing cannot pass through wired or unused zero-length socket pins', () => {
  const board = symbol(1,200,100,{
    width:80,height:40,showText:false,
    ports:[[-70,-20,1],[-50,-20,1],[-30,-20,1]],
  });
  for (const p of board._symbol.outlines[0].active_points) p.pin.length=0;
  const input = sheet(board,
    wire(2,[130,80],[130,140],[210,140],[210,80]),
    wire(3,[150,80],[150,180]),
  );
  const unsafe={...input,items:[board,wire(2,[130,80],[210,80]),input.items[2]]};
  assert.equal(api.connectivitySignature(input),api.connectivitySignature(unsafe));
  assert.equal(api.sameConnectivity(input,unsafe),false,
    'the shortcut touches the control socket and the spare socket');
  for (const nativeWireJunctions of [undefined,false,true]) {
    const result=solve(input,{phases:['routing'],lockedIds:[1,3],nativeWireJunctions});
    assert.ok(api.sameConnectivity(api.withNativeJunctions(input),api.withNativeJunctions(result.sheet),result.wireOrigins));
  }
});

test('an existing unmarked T contact is preserved as part of the native baseline', () => {
  const input=sheet(wire(1,[0,0],[80,0]),wire(2,[40,0],[40,-40]));
  const moved=sheet(input.items[0],wire(2,[60,0],[60,-40]));
  assert.ok(api.sameConnectivity(input,moved),'the same two wires remain joined after native cleanup');
  solve(input,{phases:['routing'],nativeWireJunctions:true});
});

test('symbol labels avoid all four pin sides and preserve hidden fields', () => {
  const s = symbol(1, 100, 100, {
    width: 40,
    height: 40,
    ports: [
      [-40, -20, 0],
      [0, -20, 2],
      [-20, -40, 1],
      [-20, 0, 3],
    ],
  });
  const input = sheet(
    s,
    wire(2, [60, 80], [20, 80]),
    wire(3, [100, 80], [140, 80]),
    wire(4, [80, 60], [80, 20]),
    wire(5, [80, 100], [80, 140]),
  );
  const r = solve(input, { selectedIds: [1] });
  assert.equal(r.after.metrics.textCollisions, 0);
  assert.deepEqual(r.sheet.items[0].text[2], s.text[2]);
  assert.ok(r.after.metrics.labelDistance < 50);
});

test('pin exits project outward before bending, including rotated and mirrored symbols', () => {
  for (const rotation of [0, 1, 2, 3, 4, 5, 6, 7]) {
    const s = symbol(1, 100, 100, { rotation, showText: false }),
      p = api.pins(s)[1];
    const turn = [p.p[0] + p.direction[1] * 70, p.p[1] + p.direction[0] * 70];
    const end = [turn[0] + p.direction[0] * 80, turn[1] + p.direction[1] * 80];
    const r = solve(sheet(s, wire(2, p.p, turn, end)), { selectedIds: [2] });
    assert.equal(r.after.metrics.pinExitViolations, 0, 'rotation ' + rotation);
    assert.deepEqual(r.sheet.items[0].point, s.point);
  }
});

test('plain labels fit entirely on their wire and extend short free stubs', () => {
  const input = sheet(
    wire(1, [100, 100], [105, 100]),
    label(2, [105, 100], 'LONG_SIGNAL_NAME'),
  );
  const r = solve(input);
  assert.equal(r.after.metrics.labelOverhangs, 0);
  assert.ok(r.after.metrics.wireLength > r.before.metrics.wireLength);
});

test('centres an inline component and compacts oversized wiring without scaling', () => {
  const s = symbol(1, 120, 100, { showText: false });
  const input = sheet(
    s,
    wire(2, [0, 90], [80, 90]),
    wire(3, [120, 90], [400, 90]),
  );
  const r = solve(input);
  assert.ok(r.after.metrics.wireLength < r.before.metrics.wireLength * 0.6);
  assert.ok(r.after.metrics.inlineImbalance <= 10);
  assert.equal(r.sheet.items.find((i) => i._id === 1).scale_x, 1);
  assert.equal(r.sheet.items.find((i) => i._id === 1).scale_y, 1);
});

test('adds dots only to already connected branches; unjoined crossings stay separate', () => {
  const branch = solve(
    sheet(
      wire(1, [0, 50], [50, 50]),
      wire(2, [50, 50], [100, 50]),
      wire(3, [50, 50], [50, 100]),
    ),
  );
  assert.equal(
    branch.sheet.items.filter((i) => i.NodeName === 'junction').length,
    1,
  );
  const crossing = solve(
    sheet(wire(1, [0, 50], [100, 50]), wire(2, [50, 0], [50, 100])),
  );
  assert.equal(
    crossing.sheet.items.filter((i) => i.NodeName === 'junction').length,
    0,
  );
  const ambiguous = solve(
    sheet(wire(1, [0, 50], [100, 50]), wire(2, [50, 50], [50, 100]), {
      NodeName: 'junction',
      _id: 3,
      point: [55, 55],
    }),
  );
  assert.ok(
    ambiguous.after.diagnostics.some((d) => d.code === 'junction-position'),
  );
});

test('physical connectivity catches breaks concealed by equal net labels', () => {
  const original = sheet(
    wire(1, [0, 0], [50, 0]),
    wire(2, [50, 0], [100, 0]),
    label(3, [0, 0], 'D0'),
    label(4, [100, 0], 'D0'),
  );
  const broken = {
    ...original,
    items: original.items.map((i) =>
      i._id === 2 ? wire(2, [60, 0], [100, 0]) : i,
    ),
  };
  assert.equal(
    api.connectivitySignature(original),
    api.connectivitySignature(broken),
  );
  assert.notEqual(
    api.connectivitySignature(original, true),
    api.connectivitySignature(broken, true),
  );
  assert.equal(api.sameConnectivity(original, broken), false);
});

test('repairs a nearby misplaced junction only when its branch is already connected', () => {
  const input = sheet(
    wire(1, [0, 50], [50, 50]),
    wire(2, [50, 50], [100, 50]),
    wire(3, [50, 50], [50, 100]),
    { NodeName: 'junction', _id: 4, point: [54, 54] },
  );
  const r = solve(input, { phases: ['junctions'] });
  assert.equal(r.after.metrics.junctionIssues, 0);
  assert.deepEqual(r.sheet.items.find((i) => i._id === 4).point, [50, 50]);
  assert.equal(
    r.sheet.items.filter((i) => i.NodeName === 'junction').length,
    1,
  );
});

test('selection, explicit locks, zero budgets and cancellation leave protected items untouched', () => {
  const input = sheet(
    symbol(1, 100, 100),
    symbol(2, 400, 100),
    wire(3, [100, 90], [360, 90]),
  );
  for (const options of [
    { selectedIds: [] },
    { lockedIds: [1, 2, 3] },
    { maxEvaluations: 0 },
    { cancelled: () => true },
  ]) {
    const r = solve(input, options);
    assert.equal(r.changes.length, 0);
  }
  const r = solve(input, { selectedIds: [1] });
  assert.strictEqual(r.sheet.items[1], input.items[1]);
  assert.strictEqual(r.sheet.items[2], input.items[2]);
});

test('disturbance modes enforce a run-wide large component movement budget', () => {
  const input = sheet(
    symbol(1, 100, 100),
    symbol(2, 400, 100),
    symbol(3, 700, 100),
    symbol(4, 900, 100),
  );
  for (const [disturbance, count] of [
    ['low', 0],
    ['medium', 2],
    ['high', 3],
  ]) {
    const options = { disturbance, largeSymbolIds: [1, 2, 3] },
      o = api.settings(input, options);
    assert.equal(
      input.items.slice(0, 3).filter((i) => api.movable(i, o)).length,
      count,
    );
    assert.ok(api.movable(input.items[3], o));
    const r = solve(input, options);
    const moved = r.changes.filter(
      (c) =>
        c.before?.NodeName === 'symbol' &&
        [1, 2, 3].includes(c.id) &&
        JSON.stringify(c.before.point) !== JSON.stringify(c.after.point),
    );
    assert.ok(moved.length <= count);
  }
});

test('eight related native wire chains use a shared ordered corridor', () => {
  const left = symbol(1, 100, 300, {
    width: 40,
    height: 260,
    ports: Array.from({ length: 8 }, (_, i) => [0, -220 + i * 20, 2]),
    showText: false,
  });
  const right = symbol(2, 1540, 600, {
    width: 40,
    height: 260,
    ports: Array.from({ length: 8 }, (_, i) => [-40, -220 + i * 20, 0]),
    showText: false,
  });
  // Descending tracks avoid crossings, but are unnecessarily far apart.
  const ws = [];
  for (let i = 0; i < 8; i++) {
    const y = 80 + i * 20,
      endY = 380 + i * 20,
      x = 1200 - i * 120,
      id = 10 + i * 3;
    ws.push(
      wire(id, [100, y], [x, y]),
      wire(id + 1, [x, y], [x, endY]),
      wire(id + 2, [x, endY], [1500, endY]),
    );
  }
  const input = sheet(left, right, ...ws);
  assert.equal(api.wireBundles(input)[0].length, 8);
  const r = solve(input, { lockedIds: [1, 2] });
  assert.ok(r.after.metrics.bundleDisorder < r.before.metrics.bundleDisorder);
  assert.equal(r.after.metrics.crossings, 0);
});

test('seeded annealing is reproducible and never returns its worse exploratory state', () => {
  const input = sheet(symbol(1, 100, 100), symbol(2, 170, 100));
  const a = solve(input, { annealingSteps: 100, seed: 42 }),
    b = solve(input, { annealingSteps: 100, seed: 42 });
  assert.deepEqual(a.changes, b.changes);
});

test('named-net neighbours attract together while preserving local stub geometry', () => {
  const input = sheet(
    symbol(1, 100, 100, { showText: false }),
    wire(3, [100, 90], [130, 90]),
    label(4, [110, 90], 'DATA'),
    symbol(2, 700, 100, { showText: false }),
    wire(5, [660, 90], [630, 90]),
    label(6, [635, 90], 'DATA'),
  );
  const r = solve(input, { phases: ['placement'] });
  assert.ok(
    r.after.metrics.logicalProximity < r.before.metrics.logicalProximity,
  );
});

test('text-only tool cannot move a component or wire', () => {
  const input = sheet(symbol(1, 100, 100), wire(2, [100, 90], [300, 90]));
  const r = api.autoPlaceSymbolText(input);
  assert.deepEqual(r.sheet.items[0].point, input.items[0].point);
  assert.strictEqual(r.sheet.items[1], input.items[1]);
  assert.equal(r.after.metrics.textCollisions, 0);
});

test('power keep-outs include the full rotated ground artwork', () => {
  for (const rotation of [0, 1, 2, 3]) {
    const power = api.refresh({
      ...font,
      NodeName: 'power',
      _id: 1,
      point: [100, 100],
      which: 4,
      rotation,
      text: '0',
      textData: null,
      _magnetic: null,
      _no_show: false,
    });
    const bounds = api.bodyRect(power);
    assert.equal(
      rotation % 2 ? bounds.x2 - bounds.x1 : bounds.y2 - bounds.y1,
      28,
    );
    const crossing =
      rotation % 2
        ? wire(
            2,
            [rotation === 1 ? 80 : 120, 80],
            [rotation === 1 ? 80 : 120, 120],
          )
        : wire(
            2,
            [80, rotation === 0 ? 120 : 80],
            [120, rotation === 0 ? 120 : 80],
          );
    assert.ok(
      api.analyseLayout(sheet(power, crossing)).metrics.wireBodyCollisions > 0,
    );
  }
});

test('auto-layout rotates a power marker on a resistor pin and moves the obstructing text', () => {
  const original = symbol(9, 200, 200, { width: 12, height: 30, ports: [[-6, -40, 1], [-6, 0, 3]] });
  const [top, bottom] = api.pins(original);
  const power = api.refresh({
    ...font, NodeName: 'power', _id: 10, point: top.p, which: 0, rotation: 0,
    text: 'MCU_3V3', textData: null, _magnetic: null, _no_show: false,
  });
  const upright = api.refresh({ ...power, rotation: 2 });
  const [powerText] = api.texts(upright);
  const fields = api.texts(original);
  const resistor = api.refresh({ ...original, text: original.text.map((field, index) => {
    const bounds = fields[index];
    return bounds ? { ...field, position: [field.position[0] + powerText.x1 + 5 - bounds.x1,
      field.position[1] + powerText.y1 - 12 * (1 - index) - bounds.y1] } : field;
  }) });
  const lead = wire(11, bottom.p, [bottom.p[0], bottom.p[1] + 25]);
  const input = sheet(resistor, power, lead);
  const rotatedAlone = sheet(resistor, upright, lead);
  assert.ok(api.analyseLayout(rotatedAlone).diagnostics.some(issue =>
    issue.code === 'text-overlap' && issue.itemIds.includes(power._id)));

  const result = solve(input, { phases: ['routing'] });
  const marker = result.sheet.items.find(item => item._id === power._id);
  assert.equal(marker.rotation, 2);
  assert.deepEqual(marker.point, top.p);
  assert.deepEqual(result.sheet.items[0].point, resistor.point);
  assert.notDeepEqual(api.texts(result.sheet.items[0]), api.texts(resistor));
  assert.ok(!result.after.diagnostics.some(issue =>
    issue.code === 'text-overlap' && issue.itemIds.includes(power._id)));
  assert.equal(result.after.metrics.powerOrientationIssues, 0);
  assert.equal(result.connectivityPreserved, true);
});

test('simulation drawings preserve connectivity and simulation metadata after layout and save/reopen', async () => {
  for (const id of ['voltage-divider', 'rc-charging', 'rc-low-pass']) {
    const drawing = await api.decodeDrawing(
      await fs.readFile('examples/simulation/' + id + '.dzn'),
    );
    const r = solve(drawing.sheets[0]);
    const updated = {
      ...drawing,
      sheets: [r.sheet, ...drawing.sheets.slice(1)],
    };
    const reopened = await api.decodeDrawing(
      await api.encodeDrawing(updated, 'zip-v1'),
    );
    const aligned = {
      ...reopened.sheets[0],
      items: reopened.sheets[0].items.map((i, j) => ({
        ...i,
        _id: r.sheet.items[j]._id,
      })),
    };
    assert.equal(aligned.items.length, r.sheet.items.length);
    assert.ok(api.sameConnectivity(r.sheet, aligned), id + ' save/reopen');
    assert.deepEqual(
      reopened.sheets.slice(1).map((s) => s.simulation),
      drawing.sheets.slice(1).map((s) => s.simulation),
    );
  }
});

test('regular grouping cannot move a locked or excluded component or its stubs', () => {
  const input = sheet(
    symbol(1, 100, 100, { showText: false }),
    wire(4, [100, 90], [125, 90]),
    label(5, [110, 90], 'A'),
    symbol(2, 250, 150, { showText: false }),
    wire(6, [250, 140], [280, 140]),
    label(7, [260, 140], 'B'),
    symbol(3, 450, 400, { showText: false }),
  );
  for (const options of [
    { lockedIds: [3] },
    { selectedIds: [1, 2, 4, 5, 6, 7] },
  ]) {
    const r = solve(input, { ...options, phases: ['placement'] });
    assert.strictEqual(
      r.sheet.items.find((i) => i._id === 3),
      input.items.find((i) => i._id === 3),
    );
  }
});

test('visible body bounds and compact text placement follow rotation, mirroring and scale', () => {
  for (let rotation = 0; rotation < 8; rotation++) {
    let s = symbol(1, 200, 200, { rotation });
    s = api.refresh({
      ...s,
      scale_x: 2,
      scale_y: 3,
      _symbol: {
        ...s._symbol,
        outlines: [
          {
            ...s._symbol.outlines[0],
            items: [
              {
                NodeName: 'line',
                _id: 900,
                d_points: [
                  [-30, -15],
                  [-10, -15],
                  [-10, -5],
                  [-30, -5],
                  [-30, -15],
                ],
              },
            ],
          },
        ],
      },
    });
    const b = api.symbolArtwork(s).body;
    const paths = [
      ...api.renderCircuit(sheet(s)).matchAll(/<path\b[^>]*\bd="([^"]+)"/g),
    ];
    const coordinates = paths
      .at(-1)[1]
      .match(/-?\d+(?:\.\d+)?/g)
      .map(Number);
    const xs = coordinates.filter((_, i) => i % 2 === 0),
      ys = coordinates.filter((_, i) => i % 2 === 1);
    assert.deepEqual(
      b,
      {
        x1: Math.min(...xs),
        x2: Math.max(...xs),
        y1: Math.min(...ys),
        y2: Math.max(...ys),
      },
      'body bounds match actual SVG artwork, including mirrored nonuniform scaling',
    );
    const r = solve(sheet(s), { phases: ['symbol-text'] });
    assert.equal(r.after.metrics.textCollisions, 0);
    const fields = api.texts(r.sheet.items[0]);
    const near = Math.min(
      ...fields.map((t) =>
        Math.hypot(
          Math.max(0, b.x1 - t.x2, t.x1 - b.x2),
          Math.max(0, b.y1 - t.y2, t.y1 - b.y2),
        ),
      ),
    );
    assert.ok(
      near <= 5,
      'text stays near artwork rather than the pin envelope',
    );
    if (fields.every((t) => t.x2 <= b.x1))
      assert.equal(
        fields[0].x2,
        fields[1].x2,
        'left-side fields align towards body',
      );
  }
});

test('junction artwork follows its wire under every symbol rotation, mirror and scale', () => {
  for (let rotation = 0; rotation < 8; rotation++) {
    const base = symbol(1, 200, 200, { rotation, showText: false });
    const s = api.refresh({
      ...base,
      scale_x: 2,
      scale_y: 3,
      _symbol: {
        ...base._symbol,
        outlines: [
          {
            ...base._symbol.outlines[0],
            items: [
              wire(900, [-30, -10], [-10, -10]),
              { NodeName: 'junction', _id: 901, point: [-10, -10] },
            ],
          },
        ],
      },
    });
    const svg = api.renderCircuit(sheet(s));
    const end = /<path d="M[^L]+L\s*([-\d.]+) ([-\d.]+)/.exec(svg);
    const dot = /<circle cx="([-\d.]+)" cy="([-\d.]+)" r="5"/.exec(svg);
    assert.ok(end && dot, 'rendered wire and dot for rotation ' + rotation);
    assert.deepEqual(dot.slice(1).map(Number), end.slice(1).map(Number));
  }
});

test('annotation crowding distinguishes a narrow gap from actual text overlap', () => {
  const power = api.refresh({
    ...font,
    NodeName: 'power',
    _id: 1,
    point: [100, 100],
    which: 4,
    rotation: 0,
    text: '0',
    textData: null,
    _magnetic: null,
    _no_show: false,
  });
  const p = api.texts(power)[0];
  const nearby = label(2, [p.x2 + 3, p.y2 + 3], 'CTRL');
  const a = api.analyseLayout(sheet(power, nearby));
  assert.equal(a.metrics.textCollisions, 0);
  assert.ok(a.metrics.annotationCrowding > 0);
  const far = label(2, [p.x2 + 30, p.y2 + 3], 'CTRL');
  assert.equal(
    api.analyseLayout(sheet(power, far)).metrics.annotationCrowding,
    0,
  );
});

test('plain labels prefer the middle or an inset end without grid-rounding overhang', () => {
  for (const vertical of [false, true])
    for (const reverse of [false, true]) {
      const a = vertical ? [100, 20] : [20, 100],
        b = vertical ? [100, 160] : [160, 100];
      const l = api.refresh({
        ...label(2, vertical ? [100, 30] : [30, 100], 'OUT'),
        rotation: vertical ? 1 : 0,
      });
      const r = solve(sheet(wire(1, ...(reverse ? [b, a] : [a, b])), l), {
        phases: ['net-labels'],
      });
      const t = api.texts(r.sheet.items.find((i) => i._id === 2))[0];
      assert.ok(
        Math.abs((vertical ? t.y1 + t.y2 : t.x1 + t.x2) / 2 - 90) < 1e-6,
      );
      assert.equal(r.after.metrics.labelOverhangs, 0);
    }
  const input = sheet(
    wire(1, [20, 100], [160, 100]),
    label(2, [25, 100]),
    symbol(3, 110, 95, { showText: false }),
  );
  const r = solve(input, { phases: ['net-labels'] });
  assert.equal(r.after.metrics.textCollisions, 0);
  const t = api.texts(r.sheet.items.find((i) => i._id === 2))[0];
  assert.ok(
    Math.abs(t.x1 - 22.5) < 1e-6 || Math.abs(t.x2 - 157.5) < 1e-6,
    'use a clear end when the middle is obstructed',
  );
});

test('a blocked wire detours around fixed artwork and carries its label without changing nets', () => {
  const component = symbol(1, 110, 110, { showText: false });
  const input = sheet(
    component,
    wire(2, [20, 95], [160, 95]),
    label(3, [25, 95]),
  );
  const r = solve(input, { phases: ['routing', 'net-labels'], lockedIds: [1] });
  assert.equal(r.before.metrics.wireBodyCollisions, 1);
  assert.equal(r.after.metrics.wireBodyCollisions, 0);
  assert.ok(
    r.after.metrics.wireLength > r.before.metrics.wireLength,
    'clearance outranks shortest wire',
  );
  assert.ok(
    r.sheet.items.filter((i) => i.NodeName === 'wire').length >= 3,
    'up, across, back down',
  );
  assert.strictEqual(
    r.sheet.items.find((i) => i._id === 1),
    component,
  );
  assert.equal(r.after.metrics.labelOverhangs, 0);
  const locked = solve(input, { phases: ['routing'], lockedIds: [1, 2, 3] });
  assert.equal(locked.changes.length, 0);
});

test('a movable component can escape a fixed crossing wire sideways', () => {
  const component = symbol(1, 110, 110, { showText: false });
  const input = sheet(component, wire(2, [20, 95], [160, 95]));
  const r = solve(input, { phases: ['routing', 'placement'], lockedIds: [2] });
  assert.equal(r.after.metrics.wireBodyCollisions, 0);
  assert.notDeepEqual(
    r.sheet.items.find((i) => i._id === 1).point,
    component.point,
  );
  assert.strictEqual(
    r.sheet.items.find((i) => i._id === 2),
    input.items[1],
  );
});

test('a ground symbol moves aside with its lead when another net crosses its artwork', () => {
  const ground = api.refresh({
    ...font,
    NodeName: 'power',
    _id: 1,
    point: [100, 90],
    which: 4,
    rotation: 0,
    text: '0',
    textData: null,
    _magnetic: null,
    _no_show: false,
  });
  const input = sheet(
    ground,
    wire(2, [100, 50], [100, 90]),
    wire(3, [90, 110], [120, 110]),
    label(4, [92.5, 110], 'A'),
  );
  const r = solve(input, {
    phases: ['routing', 'placement', 'net-labels'],
    disturbance: 'low',
    lockedIds: [3, 4],
  });
  assert.equal(r.after.metrics.wireBodyCollisions, 0);
  assert.notEqual(
    r.sheet.items.find((i) => i._id === 1).point[0],
    ground.point[0],
  );
  assert.ok(
    r.sheet.items.filter((i) => i.NodeName === 'wire').length > 2,
    'ground lead receives a clearance bend',
  );
  assert.strictEqual(
    r.sheet.items.find((i) => i._id === 3),
    input.items[2],
  );
});

test('labels follow their supporting wire and retain an already parallel reading direction', () => {
  for (let rotation = 0; rotation < 4; rotation++)
    for (const vertical of [false, true]) {
      const l = api.refresh({
        ...label(2, vertical ? [100, 60] : [60, 100], 'SIGNAL'),
        rotation,
      });
      const r = solve(
        sheet(
          wire(
            1,
            ...(vertical
              ? [
                  [100, 20],
                  [100, 180],
                ]
              : [
                  [20, 100],
                  [180, 100],
                ]),
          ),
          l,
        ),
        { phases: ['net-labels'] },
      );
      assert.equal(r.after.metrics.labelOverhangs, 0);
      assert.equal(
        r.sheet.items.find((i) => i._id === 2).rotation,
        rotation % 2 === Number(vertical) ? rotation : Number(vertical),
      );
    }
});

test('rotated labels on short stubs keep both text and electrical anchor on the wire', () => {
  for (const rotation of [0, 1, 2, 3]) {
    const l = api.refresh({ ...label(2, [100, 25], 'VCC'), rotation });
    const input = sheet(wire(1, [100, 25], [100, 50]), l);
    const r = solve(input, { phases: ['net-labels'] });
    const placed = r.sheet.items.find((i) => i._id === 2);
    const w = r.sheet.items.find((i) => i._id === 1);
    assert.equal(placed.rotation % 2, 1);
    assert.equal(r.after.metrics.labelOverhangs, 0);
    assert.equal(placed.point[0], 100);
    assert.ok(
      placed.point[1] >= Math.min(...w.d_points.map((p) => p[1])) &&
        placed.point[1] <= Math.max(...w.d_points.map((p) => p[1])),
    );
    for (const options of [{ lockedIds: [2] }, { selectedIds: [1] }]) {
      const locked = solve(input, { phases: ['net-labels'], ...options });
      assert.strictEqual(
        locked.sheet.items.find((i) => i._id === 2),
        l,
      );
    }
  }
});

test('a short labelled ground lead extends straight and respects fixed terminals', () => {
  const s = symbol(1, 110, 110, { showText: false, ports: [[-10, 0, 3]] });
  const p = api.pins(s)[0].p;
  const ground = api.refresh({
    ...font,
    NodeName: 'power',
    _id: 3,
    point: [p[0], p[1] + 20],
    which: 4,
    rotation: 0,
    text: '0',
    textData: null,
    _magnetic: null,
    _no_show: false,
  });
  const input = sheet(
    s,
    wire(2, p, ground.point),
    ground,
    label(4, [p[0], p[1] + 12], 'VSS'),
  );
  const r = solve(input, {
    phases: ['net-labels', 'placement'],
    lockedIds: [1],
  });
  assert.equal(r.after.metrics.labelOverhangs, 0);
  assert.equal(r.after.metrics.bends, 0);
  assert.equal(r.sheet.items.find((i) => i._id === 4).rotation, 1);
  const moved = r.sheet.items.find((i) => i._id === 3);
  assert.equal(moved.point[0], p[0]);
  assert.ok(moved.point[1] > ground.point[1]);
  for (const options of [{ lockedIds: [1, 3] }, { phases: ['net-labels'] }]) {
    const fixed = solve(input, {
      phases: ['net-labels', 'placement'],
      ...options,
    });
    assert.strictEqual(
      fixed.sheet.items.find((i) => i._id === 3),
      ground,
    );
  }
});

test('a labelled free tail straightens across native wire records while retaining their identities', () => {
  const s = symbol(1, 110, 110, { showText: false });
  const input = sheet(
    s,
    wire(2, [110, 100], [140, 100]),
    wire(3, [140, 100], [140, 150]),
    label(4, [140, 140]),
  );
  const r = solve(input, { phases: ['routing', 'net-labels'], lockedIds: [1] });
  assert.equal(r.after.metrics.bends, 0);
  assert.equal(r.after.metrics.labelOverhangs, 0);
  for (const id of [2, 3]) assert.ok(r.sheet.items.some((i) => i._id === id));
  assert.ok(
    r.sheet.items
      .filter((i) => i.NodeName === 'wire')
      .every((w) => w.d_points.every((p) => p[1] === 100)),
  );
  const locked = solve(input, {
    phases: ['routing', 'net-labels'],
    lockedIds: [1, 4],
  });
  assert.strictEqual(
    locked.sheet.items.find((i) => i._id === 4),
    input.items[3],
  );
  assert.ok(
    locked.after.metrics.bends > 0,
    'a fixed off-axis label remains an anchor',
  );
});

test('related pin labels form a common column and fan out only when their text needs clearance', () => {
  for (const pitch of [10, 25]) {
    const s = symbol(1, 180, 180, {
      height: 60,
      showText: false,
      ports: [
        [-40, -40, 0],
        [-40, -40 + pitch, 0],
      ],
    });
    const ps = api.pins(s);
    const input = sheet(
      s,
      ...ps.map((p, i) => wire(2 + i, p.p, [80, p.p[1]])),
      label(4, [90, ps[0].p[1]], 'A'),
      label(5, [85, ps[1].p[1]], 'CLOCK'),
    );
    const r = solve(input, { phases: ['net-labels'], lockedIds: [1] });
    const ls = r.sheet.items.filter((i) => i.NodeName === 'label');
    assert.equal(api.texts(ls[0])[0].x1, api.texts(ls[1])[0].x1);
    assert.equal(r.after.metrics.labelAlignment, 0);
    assert.equal(r.after.metrics.textCollisions, 0);
    assert.equal(r.after.metrics.labelOverhangs, 0);
    if (pitch === 25)
      assert.equal(
        r.after.metrics.bends,
        0,
        'no doglegs for already adequate pitch',
      );
    else
      assert.ok(
        r.before.metrics.textCollisions > 0 && r.after.metrics.bends > 0,
        'tight pin pitch needs real clearance',
      );
  }
});

test('aligned label fan-out reserves intervening unlabelled ground rows on either face', () => {
  for (const right of [false, true]) {
    const s = symbol(1, 180, 180, {
      height: 60,
      showText: false,
      ports: [0, 10, 20, 30].map((y) => [
        right ? 0 : -40,
        y - 40,
        right ? 2 : 0,
      ]),
    });
    const ps = api.pins(s);
    const endX = right ? 260 : 60;
    const ground = api.refresh({
      ...font,
      NodeName: 'power',
      _id: 9,
      point: [endX, ps[1].p[1]],
      which: 4,
      rotation: 0,
      text: '0',
      textData: null,
      _magnetic: null,
      _no_show: false,
    });
    const input = sheet(
      s,
      ...ps.map((p, i) => wire(2 + i, p.p, [endX, p.p[1]])),
      ...[0, 2, 3].map((index, i) =>
        label(6 + i, [right ? 210 : 90, ps[index].p[1]], i ? 'VCC' : 'CLK'),
      ),
      ground,
    );
    const r = solve(input, { phases: ['net-labels'], lockedIds: [1, 3, 9] });
    assert.ok(r.before.metrics.textCollisions > 0);
    assert.equal(r.after.metrics.textCollisions, 0);
    assert.equal(r.after.metrics.labelAlignment, 0);
    assert.equal(r.after.metrics.labelOverhangs, 0);
    assert.equal(r.after.metrics.crossings, 0);
    assert.equal(r.after.metrics.pinExitViolations, 0);
    for (const id of [1, 3, 9])
      assert.strictEqual(
        r.sheet.items.find((i) => i._id === id),
        input.items.find((i) => i._id === id),
      );
    const group = r.sheet.items.filter((i) => i.NodeName === 'label');
    assert.ok(group[0].point[1] < ps[1].p[1]);
    assert.ok(group[1].point[1] > ps[1].p[1]);
    assert.ok(group[2].point[1] > group[1].point[1]);
  }
});
function backtrackFixture(transform = p => p) {
  // The outer route is constrained by obstacles; only its local down/right/up
  // excursion is redundant. TinyCAD stores each leg as an individual item.
  const points = [[100, 100], [130, 100], [130, 150], [160, 150],
    [160, 120], [180, 120], [180, 160], [200, 160]].map(transform);
  const boxes = [
    [[145, 85], [155, 115]],
    [[80, 135], [120, 145]],
    [[145, 125], [155, 135]],
  ].map(([a, b], index) => ({ NodeName: 'rectangle', _id: 100 + index,
    point: transform(a), point_b: transform(b), line_width: 1 }));
  return sheet(...points.slice(1).map((p, i) => wire(10 + i, points[i], p)), ...boxes);
}

test('removes a local down-then-up excursion across native segments when whole-route shortcuts are blocked', () => {
  const input = backtrackFixture();
  const r = solve(input, { phases: ['routing'] });
  assert.equal(r.before.metrics.bends, 6);
  assert.equal(r.after.metrics.bends, 4);
  assert.equal(r.after.metrics.wireLength, r.before.metrics.wireLength - 60);
  for (const item of input.items)
    assert.ok(r.sheet.items.some(i => i._id === item._id), 'retain every native wire identity');
});

for (const [name, transform] of [
  ['horizontal', ([x, y]) => [y, x]],
  ['mirrored', ([x, y]) => [400 - x, y]],
  ['rotated', ([x, y]) => [400 - y, x]],
]) {
  test(`local reversal removal works on ${name} routes`, () => {
    const r = solve(backtrackFixture(transform), { phases: ['routing'] });
    assert.equal(r.after.metrics.bends, 4);
    assert.equal(r.after.metrics.wireLength, r.before.metrics.wireLength - 60);
  });
}

test('local reversal removal is independent of stored segment order and direction', () => {
  const input = backtrackFixture();
  input.items = input.items.reverse().map((item, index) => item.NodeName === 'wire' && index % 2
    ? { ...item, d_points: [...item.d_points].reverse() } : item);
  const r = solve(input, { phases: ['routing'] });
  assert.equal(r.after.metrics.bends, 4);
  assert.equal(r.after.metrics.wireLength, r.before.metrics.wireLength - 60);
});

test('local reversal removal also handles a proposed polyline before native segment serialization', () => {
  const input = backtrackFixture();
  const members = input.items.filter(i => i.NodeName === 'wire');
  input.items = [wire(10, members[0].d_points[0], ...members.map(w => w.d_points[1])),
    ...input.items.filter(i => i.NodeName !== 'wire')];
  const r = solve(input, { phases: ['routing'] });
  assert.equal(r.after.metrics.bends, 4);
  assert.equal(r.after.metrics.wireLength, r.before.metrics.wireLength - 60);
  assert.ok(Object.keys(r.wireOrigins).length, 'new native segments map to their original polyline');
});

test('keeps a local reversal when every shorter corner would collide with fixed artwork', () => {
  const input = backtrackFixture();
  input.items.push(...[
    [[140, 118], [150, 122]],
    [[168, 148], [172, 152]],
    [[168, 158], [172, 162]],
  ].map(([point, point_b], index) => ({ NodeName: 'rectangle', _id: 110 + index, point, point_b, line_width: 1 })));
  const r = solve(input, { phases: ['routing'] });
  assert.equal(r.before.metrics.wireBodyCollisions, 0);
  assert.equal(r.after.metrics.wireBodyCollisions, 0);
  assert.equal(r.after.metrics.bends, 6);
  assert.equal(r.changes.length, 0);
});

test('keeps a local reversal when shortcuts would overlap or cross other wires', () => {
  const input = backtrackFixture();
  input.items.push(wire(110, [140, 120], [150, 120]), wire(111, [170, 145], [170, 165]));
  const r = solve(input, { phases: ['routing'] });
  assert.equal(r.before.metrics.crossings, 0);
  assert.equal(r.after.metrics.crossings, 0);
  assert.equal(r.after.metrics.overlaps, 0);
  assert.equal(r.after.metrics.bends, 6);
  assert.equal(r.changes.length, 0);
});

test('a fixed branch along a reversal remains connected while a neighbouring detour can simplify', () => {
  const input = backtrackFixture();
  const branch = wire(110, [145, 150], [145, 200]);
  input.items.push(branch);
  const r = solve(input, { phases: ['routing'], lockedIds: [110] });
  assert.strictEqual(r.sheet.items.find(i => i._id === 110), branch);
  assert.ok(r.after.metrics.bends < r.before.metrics.bends);
  assert.ok(api.sameConnectivity(input, r.sheet, r.wireOrigins));
});

test('cleanup can simplify the editable part of a wire chain at a selection boundary', () => {
  const input = backtrackFixture();
  for (const options of [
    { lockedIds: [13] },
    { selectedIds: [10, 11, 12, 14, 15, 16] },
  ]) {
    const r = solve(input, { phases: ['routing'], ...options });
    assert.ok(r.after.metrics.bends < r.before.metrics.bends);
    assert.equal(r.sheet.items.find((item) => item._id === 13), input.items.find((item) => item._id === 13));
    assert.ok(api.sameConnectivity(input, r.sheet, r.wireOrigins));
  }
});

test('local reversal removal respects cancellation and evaluation budgets', () => {
  const input = backtrackFixture();
  for (const options of [
    { maxEvaluations: 0 },
    { maxPasses: 0 },
    { cancelled: () => true },
  ]) {
    const r = solve(input, { phases: ['routing'], ...options });
    assert.equal(r.changes.length, 0, JSON.stringify(options));
  }
});

test('local reversal removal preserves the straight outward leads at both component pins', () => {
  const input = backtrackFixture();
  input.items.push(
    symbol(1, 100, 100, { showText: false, ports: [[0, 0, 2]] }),
    symbol(2, 240, 160, { showText: false, ports: [[-40, 0, 0]] }),
  );
  const r = solve(input, { phases: ['routing'], lockedIds: [1, 2] });
  assert.equal(r.before.metrics.pinExitViolations, 0);
  assert.equal(r.after.metrics.pinExitViolations, 0);
  assert.equal(r.after.metrics.bends, 4);
  assert.equal(r.after.metrics.wireLength, r.before.metrics.wireLength - 60);
});

test('a necessary reversal remains when a shortcut would turn back into a component pin', () => {
  const source = symbol(1, 100, 120, { showText: false, ports: [[0, -20, 1]] });
  assert.deepEqual(api.pins(source)[0].p, [100, 100]);
  const input = sheet(source,
    wire(10, [100, 100], [100, 80]),
    wire(11, [100, 80], [140, 80]),
    wire(12, [140, 80], [140, 130]),
    { NodeName: 'noconnect', _id: 20, point: [140, 130] },
  );
  const r = solve(input, { phases: ['routing'], lockedIds: [1, 20] });
  assert.equal(r.before.metrics.pinExitViolations, 0);
  assert.equal(r.after.metrics.pinExitViolations, 0);
  assert.equal(r.after.metrics.bends, 2, 'the pin must lead upward before turning downward');
  const incident = r.sheet.items.filter(i => i.NodeName === 'wire' &&
    i.d_points.some(p => p[0] === 100 && p[1] === 100));
  assert.equal(incident.length, 1);
  assert.ok(incident[0].d_points.every(p => p[0] === 100 && p[1] <= 100));
});

test('a movable label follows a local shortcut and a locked label keeps its supporting wire', () => {
  const input = backtrackFixture();
  const annotation = label(110, [140, 150], 'X');
  input.items.push(annotation);
  for (const lockedIds of [[], [110]]) {
    const r = solve(input, { phases: ['routing'], lockedIds });
    assert.equal(r.after.metrics.bends, 4);
    assert.equal(r.after.metrics.labelOverhangs, 0);
    assert.equal(r.after.metrics.textCollisions, 0);
    if (lockedIds.length)
      assert.strictEqual(r.sheet.items.find(i => i._id === 110), annotation);
  }
});

for (const disturbance of ['low', 'medium', 'high']) {
  test(`the full ${disturbance} auto-layout run removes local reversals within one pass`, () => {
    const r = solve(backtrackFixture(), { disturbance, maxPasses: 1 });
    assert.ok(r.after.metrics.bends <= 4);
    assert.ok(r.after.metrics.wireLength <= r.before.metrics.wireLength - 60);
  });
}


test('route-ranking metrics match full scoring across rotations, branches and legacy drawings', async () => {
  const inputs = [await amplifierFixture(), await amplifierFixture('amplifier-with-pin-loops.dsn')];
  for (let rotation = 0; rotation < 8; rotation++) {
    inputs.push(sheet(
      symbol(1, 30, 30, { width: 20, height: 30, rotation }),
      wire(2, [0, 30], [60, 30]), wire(3, [30, 0], [30, 60]),
      wire(4, [10, 30], [50, 30]), wire(5, [70, 20], [80, 40]),
      { NodeName: 'junction', _id: 6, point: [30, 30] },
      label(7, [20, 30], 'TEST'),
    ));
  }
  for (const input of inputs) {
    const original = JSON.stringify(input);
    const options = api.settings(input, { pinLead: 15 });
    const fast = api.analyseRouteMetrics(input, options.pinLead);
    const full = api.analyseLayout(input, options).metrics;
    for (const key of Object.keys(fast)) assert.equal(fast[key], full[key], key);
    assert.equal(JSON.stringify(input), original, 'route scoring must not mutate input caches');
  }
});


test('symbol artwork bounds include scaled stroke width for rotated and mirrored shapes', () => {
  for (const rotation of [0, 1, 2, 3, 4, 5, 6, 7]) {
    for (const kind of ['rectangle', 'line']) {
      const s = symbol(1, 100, 100, { rotation, ports: [] });
      s.scale_x = 2;
      s.scale_y = 3;
      const shape = { NodeName: kind, _id: 9000, point: [-30, -15], point_b: [-10, -5],
        d_points: [[-30, -15], [-10, -5]], stroked: true, line_width: 6,
        line_colour: '#000000', line_pattern: 0, filled: false, polygon: false };
      if (kind === 'line') { delete shape.point; delete shape.point_b; }
      s._symbol.outlines[0].items = [shape];
      const thick = api.symbolArtwork(s).body;
      shape.stroked = false;
      const plain = api.symbolArtwork(s).body;
      const swap = rotation === 1 || rotation === 3;
      const px = 3 * (swap ? s.scale_y : s.scale_x);
      const py = 3 * (swap ? s.scale_x : s.scale_y);
      assert.deepEqual(thick, { x1: plain.x1 - px, y1: plain.y1 - py,
        x2: plain.x2 + px, y2: plain.y2 + py });
    }
  }
});

test('component labels leave a small visual gap outside the painted body', () => {
  const s = symbol(1, 100, 100, { ports: [] });
  s._symbol.outlines[0].items = [{ NodeName: 'rectangle', _id: 9000,
    point: [-30, -15], point_b: [-10, -5], stroked: true, line_width: 6,
    line_colour: '#000000', line_pattern: 0, filled: false }];
  s.text[0].position = [-100, -100];
  s.text[1].position = [-100, -80];
  const result = solve(sheet(api.refresh(s)), { phases: ['symbol-text'] });
  assert.ok(result.changes.length > 0);
  const placed = result.sheet.items[0];
  const body = api.symbolArtwork(placed).body;
  for (const t of api.texts(placed)) {
    const gap = Math.max(body.x1 - t.x2, t.x1 - body.x2, body.y1 - t.y2, t.y1 - body.y2);
    assert.ok(gap >= 4.5 - 1e-6, `Text must clear the painted body plus the extra margin, got ${gap}`);
  }
});
