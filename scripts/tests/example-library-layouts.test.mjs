import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import * as XML from 'common-xml-features';
import { layoutRuntime } from '../lib/layout-runtime.mjs';
import { recordDrawing } from '../lib/layout-proof-page.mjs';
import { librarySqlite } from '../lib/library-from-sql.mjs';
import {
  parseExampleCatalog,
  exampleResourcePaths,
} from '../../shared/bundledExamples.js';

const expected = {
  'embedded-climate-station': [
    ['U1:J1-1', 'ENV1:JP2-1', 'DISP1:I2C-1'],
    ['U1:J1-14', 'ENV1:JP2-3', 'ENV1:JP2-5', 'DISP1:I2C-2'],
    ['U1:J3-3', 'ENV1:JP2-4', 'DISP1:I2C-3'],
    ['U1:J3-6', 'ENV1:JP2-6', 'DISP1:I2C-4'],
  ],
  'solar-battery-home': [
    ['PV1:PV_DC', 'PVISO1:PV_IN'],
    ['PVISO1:PV_OUT', 'INV1:PV_DC'],
    ['BAT1:BATT_DC', 'BISO1:BATT_IN'],
    ['BISO1:BATT_OUT', 'INV1:BATT_DC'],
    ['INV1:HOME_AC', 'ACISO1:AC_IN'],
    ['ACISO1:AC_OUT', 'CU1:SOLAR_AC'],
    ['GRID1:GRID_AC', 'METER1:GRID_AC'],
    ['METER1:HOME_AC', 'CU1:AC_IN'],
    ['CU1:HOME', 'HOME1:HOME_AC'],
  ],
  'podcast-studio': [
    ['MIC1:1', 'MIX1:1'],
    ['MIC2:1', 'MIX1:2'],
    ['MIX1:5', 'HP1:1'],
    ['MIX1:6', 'HP2:1'],
    ['MIX1:11', 'PC1:1'],
  ],
  'lab-measurement-bench': [
    ['PSU1:1', 'LOAD1:1', 'DMM1:1'],
    ['PSU1:2', 'LOAD1:2', 'DMM1:2'],
    ['GEN1:1', 'SCOPE1:1'],
  ],
  'motor-control-bench': [
    ['PSU1:1', 'DRV1:1'],
    ['PSU1:2', 'DRV1:2', 'DRV1:8', 'U1:J1-14', 'LIMIT1:1'],
    ['DRV1:3', 'M1:1'],
    ['DRV1:4', 'M1:2'],
    ['DRV1:5', 'U1:J3-9'],
    ['DRV1:6', 'U1:J3-8'],
    ['DRV1:7', 'U1:J1-9'],
    ['LIMIT1:2', 'U1:J1-11'],
  ],
};
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sorted = (nets) =>
  nets
    .map((n) => [...n].sort())
    .sort((a, b) => a.join().localeCompare(b.join()));

// Compare rendered primitive properties, ignoring resource IDs, runtime caches,
// invisible note borders and insignificant XML floating-point round trips.
// Legacy TEXT stores an anchor rather than a box. Different renderer versions
// derive different Markdown padding and font widths when they import it.
const round = (value) => Math.round(value * 1e6) / 1e6;
const textAnchor = (text, point, rotation) =>
  JSON.stringify([text, point.map(round), rotation]);

function legacyTextAnchors(xml) {
  const doc = new XML.DOMParser().parseFromString(xml, 'text/xml');
  return new Set(Array.from(doc.getElementsByTagName('TEXT'), (node) => {
    const point = node.getAttribute('pos')
      .split(',')
      .map((coordinate) => Number(coordinate) * 5);
    const rotation = { 0: 3, 1: 1, 2: 2, 3: 0 }[node.getAttribute('direction')] ?? 0;
    return textAnchor(node.textContent, point, rotation);
  }));
}

function artwork(items, legacyAnchors) {
  return items.map((item) => {
    const invisible = item.NodeName === 'text' && !item.stroked && !item.filled;
    if (invisible && legacyAnchors) {
      const point = item.rotation % 2 ? item.point_b : [item.point[0], item.point_b[1]];
      if (legacyAnchors === true || legacyAnchors.has(textAnchor(item.text, point, item.rotation))) {
        item = { ...item, point, point_b: undefined };
      }
    }
    return JSON.parse(
      JSON.stringify(item, (key, value) => {
        if (
          key.startsWith('_') ||
          ['style_id', 'fill_id', 'font_id', 'textData'].includes(key) ||
          // Independent legacy loads can assign different IDs to the same source pin.
          key === 'pinId'
        )
          return undefined;
        if (
          invisible &&
          [
            'line_colour',
            'line_width',
            'line_pattern',
            'fill_colour',
            'hatch',
            'rounded_rect',
          ].includes(key)
        )
          return undefined;
        return typeof value === 'number' ? round(value) : value;
      }),
    );
  });
}

test('the data bus keeps all eight labelled connections separate after saving', async () => {
  const api = await layoutRuntime();
  const bytes = await fs.readFile('bundled-examples/drawings/data-bus.dsn');
  const drawing = await api.decodeDrawing(bytes);
  const reopened = await api.decodeDrawing(await api.encodeDrawing(drawing, 'xml'));
  for (const design of [drawing, reopened]) {
    const items = design.sheets[0].items;
    const bus = items.filter(i => i.NodeName === 'buswire').map(i => i.d_points);
    assert.equal(bus.length, 3);
    assert.deepEqual(bus[0][1], bus[1][0]);
    assert.deepEqual(bus[1][1], bus[2][0]);
    assert.ok(bus[1][1][0] - bus[1][0][0] > design.sheets[0].details.page_size[0] / 2);
    assert.equal(items.filter(i => i.NodeName === 'busslash').length, 16);
    const generator = new api.NetlistGenerator();
    api.makeNetForDrawing(design, generator);
    const connections = Object.values(generator.nets).map(net =>
      net.filter(n => n.reference && n.pin).map(n => n.reference + ':' + n.pin).sort(),
    );
    assert.deepEqual(sorted(connections), sorted(Array.from({ length: 8 }, (_, i) =>
      ['J1:' + (i + 1), 'J2:' + (i + 1)],
    )));
  }
});

test('all five new library examples retain their source artwork, exact nets and explanations', async () => {
  const api = await layoutRuntime(),
    SQL = await librarySqlite();
  const catalog = parseExampleCatalog(
    JSON.parse(await fs.readFile('bundled-examples/config.json', 'utf8')),
  );
  const electronics = catalog.groups.find((g) => g.id === 'electronics').examples.filter((entry) => !entry.project);
  const schematics = catalog.groups.find((g) => g.id === 'schematics').examples;
  assert.deepEqual(electronics.map((entry) => entry.id), ['amp', 'embedded-climate-station', 'data-bus']);
  assert.deepEqual(schematics.map((entry) => entry.id), [
    'network-layout', 'solar-battery-home', 'podcast-studio',
    'lab-measurement-bench', 'motor-control-bench',
  ]);
  const entries = [...electronics, ...schematics];
  const resources = exampleResourcePaths(catalog);
  const provenance = JSON.parse(
    await fs.readFile(
      'bundled-examples/library-examples.provenance.json',
      'utf8',
    ),
  );
  assert.deepEqual(
    provenance.examples.map((e) => e.id).sort(),
    Object.keys(expected).sort(),
  );
  const libs = new Map(),
    sourceArt = new Map();
  const connections = (drawing, native = false) => {
    const generator = new api.NetlistGenerator();
    api.makeNetForDrawing(
      native
        ? { ...drawing, sheets: drawing.sheets.map(api.withNativeJunctions) }
        : drawing,
      generator,
    );
    return sorted(
      Object.values(generator.nets)
        .map((net) => [
          ...new Set(
            net
              .filter((n) => n.reference && n.pin)
              .map((n) => n.reference + ':' + n.pin),
          ),
        ])
        .filter((n) => n.length > 1),
    );
  };
  for (const proof of provenance.examples) {
    const entry = entries.find((e) => e.id === proof.id);
    assert.ok(entry, proof.id + ' is available in Open Example');
    assert.ok(resources.has(entry.descriptionPath), 'Explanation is packaged');
    const description = await fs.readFile(
      'bundled-examples/' + entry.descriptionPath,
      'utf8',
    );
    assert.match(
      description,
      /\|.*\|/,
      'Explanation contains a connection table',
    );
    assert.match(
      description,
      /Save As/,
      'Explanation describes extending and saving the example',
    );
    assert.match(description, /SPICE/, 'Physical layout scope is explicit');
    const bytes = await fs.readFile('bundled-examples/' + entry.path);
    assert.equal(
      sha(bytes),
      proof.finalSha256,
      'Deliver the exact reviewed XML with its final wire styling',
    );
    for (const ext of ['png', 'svg']) {
      const preview = await fs.readFile(
        `bundled-examples/images/${proof.id}.${ext}`,
      );
      assert.equal(
        sha(preview),
        proof.previews[ext],
        'Preview bytes match the recorded final rendering',
      );
    }
    assert.equal(proof.checks.connectivityPreserved, true);
    assert.equal(proof.checks.serializationConnectivityPreserved, true);
    assert.equal(proof.checks.serializationPhysicalConnectivityPreserved, true);
    assert.equal(proof.checks.nativeContactsPreserved, true);
    assert.ok(
      Object.keys(proof.checks.layoutQuality.remainingByCode).every((code) =>
        ['wire-body', 'crossing'].includes(code),
      ),
      'Remaining layout exceptions are limited to physical equipment envelopes and intentional crossings',
    );
    const drawing = await api.decodeDrawing(bytes);
    assert.equal(drawing.sheets.length, 1);
    const sheet = drawing.sheets[0];
    assert.deepEqual(
      sheet.details.page_size,
      proof.id === 'solar-battery-home' ? [2100, 1485] : [1485, 1050],
    );
    const symbols = sheet.items.filter((i) => i.NodeName === 'symbol');
    assert.equal(symbols.length, proof.sources.length);
    assert.equal(
      new Set(
        symbols.map((s) => s.text.find((t) => t.description === 'Ref').value),
      ).size,
      symbols.length,
    );
    assert.ok(
      sheet.items.filter((i) => i.NodeName === 'text').length >= 2,
      'The drawings retain their title and explanatory notes',
    );
    assert.ok(
      sheet.items.some((i) => i.NodeName === 'text' && /^### .+/m.test(i.text)),
      'Each equipment drawing demonstrates Markdown headings in its notes',
    );
    for (const source of proof.sources) {
      if (!libs.has(source.libraryPath))
        libs.set(
          source.libraryPath,
          await fs.readFile('bundled-libraries/' + source.libraryPath),
        );
      const library = libs.get(source.libraryPath);
      assert.equal(sha(library), source.librarySha256);
      const key = source.libraryPath + ':' + source.nameId;
      if (!sourceArt.has(key)) {
        const db = new SQL.Database(library);
        const row = db.exec(
          `SELECT n.Name,n.SymbolID,s.Data FROM Name n JOIN Symbol s ON s.SymbolID=n.SymbolID WHERE n.NameID=${Number(
            source.nameId,
          )}`,
        )[0].values[0];
        db.close();
        assert.equal(row[0], source.name);
        assert.equal(row[1], source.symbolId);
        assert.equal(sha(row[2]), source.xmlSha256);
        const xml = new TextDecoder().decode(row[2]);
        const legacyAnchors = legacyTextAnchors(xml);
        const d = await recordDrawing(api, {
          xml,
          device: { id: key, name: source.name },
          width: 0,
          height: 0,
          autoReference: true,
        });
        sourceArt.set(
          key,
          artwork(
            d.sheets[0].items[0]._symbol.outlines[0].items,
            source.library === 'solar',
          ),
        );
      }
      const symbol = symbols.find(
        (s) =>
          s.text.find((t) => t.description === 'Ref').value ===
          source.reference,
      );
      assert.ok(symbol, source.reference);
      assert.equal(symbol.scale_x, 1);
      assert.equal(symbol.scale_y, 1);
      const nameFields = symbol.text.filter((t) => t.description === 'Name');
      assert.equal(nameFields.length, 1, source.reference);
      assert.ok(nameFields[0].show && nameFields[0].value.trim());
      assert.equal(nameFields[0].display, 0);
      const ref = symbol.text.find((t) => t.description === 'Ref');
      assert.ok(ref.show);
      assert.equal(nameFields[0].position[1], ref.position[1]);
      assert.ok(nameFields[0].position[0] > ref.position[0]);
      const body = api.bodyRect(symbol);
      const labels = api.texts(symbol);
      assert.equal(labels.length, 2);
      for (const text of labels) {
        assert.ok(
          text.x1 >= 0 && text.y1 >= 0 &&
            text.x2 <= sheet.details.page_size[0] &&
            text.y2 <= sheet.details.page_size[1],
          source.reference + ' label fits on the sheet',
        );
        assert.ok(
          text.y2 <= body.y1 || text.x1 >= body.x2,
          source.reference + ' label sits outside its artwork',
        );
      }
      const aboveGap = body.y1 - Math.max(...labels.map((t) => t.y2));
      const rightGap = Math.min(...labels.map((t) => t.x1)) - body.x2;
      assert.ok(
        (aboveGap >= 0 && aboveGap <= 20) ||
          (rightGap >= 0 && rightGap <= 20),
        source.reference + ' labels sit close to the symbol',
      );
      const embedded = artwork(
        symbol._symbol.outlines[0].items,
        source.library === 'solar',
      );
      assert.deepEqual(
        embedded,
        sourceArt.get(key),
        source.reference +
          ' preserves source geometry, labels, socket mapping and electrical types',
      );
      for (const [x, y] of new api.updateSymbol(symbol).active_points()) {
        assert.ok(
          Number.isInteger(x / 5) && Number.isInteger(y / 5),
          'Pad remains on the fine grid',
        );
      }
      const repeated = proof.sources.find(
        (s) =>
          s.reference !== source.reference &&
          s.libraryPath === source.libraryPath &&
          s.nameId === source.nameId,
      );
      if (repeated)
        assert.equal(
          symbol._symbol.id,
          symbols.find((s) => s.text[0].value === repeated.reference)._symbol
            .id,
          'Repeated components share an embedded definition',
        );
    }
    for (const wire of sheet.items.filter((i) => i.NodeName === 'wire')) {
      for (let i = 1; i < wire.d_points.length; i++) {
        const a = wire.d_points[i - 1],
          b = wire.d_points[i];
        assert.ok(a[0] === b[0] || a[1] === b[1], 'Cables stay orthogonal');
      }
    }
    assert.deepEqual(
      connections(drawing),
      sorted(expected[proof.id]),
      proof.id + ' has only the intended connected pins',
    );
    assert.deepEqual(
      connections(drawing, true),
      sorted(expected[proof.id]),
      proof.id + ' must not short through another socket or wire endpoint',
    );
    const reopened = await api.decodeDrawing(
      await api.encodeDrawing(drawing, 'xml'),
    );
    const symbolArtwork = (sheet) => sheet.items
      .filter((item) => item.NodeName === 'symbol')
      .map(({ _symbol }) => artwork(_symbol.outlines[0].items));
    assert.deepEqual(
      symbolArtwork(reopened.sheets[0]),
      symbolArtwork(sheet),
      'Save/reopen preserves embedded artwork geometry and pin IDs',
    );
    assert.deepEqual(
      connections(reopened),
      sorted(expected[proof.id]),
      'Save/reopen preserves wiring',
    );
    assert.deepEqual(
      connections(reopened, true),
      sorted(expected[proof.id]),
      'Save/reopen and native wire cleanup preserve all intended connections',
    );
    assert.deepEqual(
      reopened.sheets[0].items
        .filter((i) => i.NodeName === 'text')
        .map((i) => i.text),
      sheet.items.filter((i) => i.NodeName === 'text').map((i) => i.text),
      'Drawing notes survive editing',
    );
  }
});
