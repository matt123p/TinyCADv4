import { test } from 'node:test';
import { runRegression } from './run-regression.mjs';

test('BOM retains purchasing attributes, groups equivalent prices and exports quantity totals', async () => {
  await runRegression(String.raw`
    import assert from 'node:assert/strict';
    import { readFileSync } from 'node:fs';
    import Papa from 'papaparse';
    import { bomCsv } from './src/io/bomCsv';
    import { ioXML } from './src/io/ioXml';
    import { netlistContents } from './src/io/netlists/netlistFiles';
    import { NetlistWorkerState } from './src/web-worker/netlistState';
    import { updateDrawing } from './src/manipulators/updateDrawing';
    import { updateSymbol } from './src/manipulators/updateSymbol';
    import { totalBomPrice } from './src/model/dsnBomEntry';
    import { DocItemTypes } from './src/model/dsnItem';
    import { XMLBuilder } from './src/util/xmlbuilder';

    globalThis.document = { createElement: () => ({ getContext: () => ({
      measureText: (text) => ({ width: String(text).length * 8, actualBoundingBoxDescent: 3 }),
    }) }) };
    const xml = new ioXML();
    const read = (source) => {
      const builder = new XMLBuilder();
      builder.fromText(source);
      return xml.from_dsn(builder);
    };
    const drawing = read(readFileSync('scripts/tests/fixtures/simple-spice.dsn', 'utf8'));
    const original = drawing.sheets[0].items.find((item) => item.NodeName === DocItemTypes.Symbol);
    const makePart = (id, sku, price, vendor = 'Parts, "Inc."') => {
      let part = {
        ...original,
        _id: id,
        text: original.text.map((field) =>
          field.description === 'Ref' ? { ...field, value: 'R' + id } : { ...field }),
      };
      const attributes = {
        Vendor: vendor,
        SKU: sku,
        Price: price,
        'Web Link': 'https://example.test/?sku=' + sku,
      };
      for (const [name, value] of Object.entries(attributes)) {
        part = new updateSymbol(part).showAdd(name);
        part = new updateSymbol(part).showValue(part.text.length - 1, value);
      }
      assert.equal(new updateSymbol(part).showAdd('Price'), part);
      return part;
    };
    const priced = makePart(2, 'A001', '$0.105');
    const samePrice = makePart(1, 'A001', '£0.1050');
    const otherSku = makePart(3, 'B001', 'US$ 2.25');
    const otherPrice = makePart(4, 'A001', 'CHF 1.50');
    const invalidPrice = makePart(5, 'C001', 'Contact vendor', '=1+1');
    const free = makePart(6, 'D001', '€0');
    drawing.sheets[0].items = [priced, samePrice, otherSku, otherPrice, invalidPrice, free];
    const serialized = xml.to_dsn(drawing, true, true).tostring();
    const bom = new updateDrawing().makeBomForDrawing(read(serialized));

    assert.deepEqual(bom.map((entry) => [entry.References, entry.Quantity, entry.SKU, entry.Price]), [
      [['R1', 'R2'], 2, 'A001', '0.105'],
      [['R3'], 1, 'B001', '2.25'],
      [['R4'], 1, 'A001', '1.50'],
      [['R5'], 1, 'C001', ''],
      [['R6'], 1, 'D001', '0.00'],
    ]);
    assert.equal(totalBomPrice(bom), '3.96');

    const csv = Papa.parse(bomCsv(bom)).data;
    assert.deepEqual(csv[0], [
      'Reference', 'Quantity', 'Name', 'Vendor', 'SKU', 'Price', 'Web Link', 'Total Price',
    ]);
    assert.deepEqual(csv[1], [
      'R1,R2', '2', bom[0].Name, 'Parts, "Inc."', 'A001', '0.105',
      'https://example.test/?sku=A001', '0.21',
    ]);
    assert.equal(csv[4][3], "'=1+1");
    assert.equal(csv[4][7], '');
    assert.equal(csv[5][7], '0.00');
    assert.deepEqual(csv[6], ['Grand Total', '', '', '', '', '', '', '3.96']);

    drawing.sheets[0].items = [original];
    const legacy = new updateDrawing().makeBomForDrawing(drawing);
    assert.equal(legacy.length, 1);
    assert.equal(legacy[0].Quantity, 1);
    assert.equal(bomCsv(legacy).split('\r\n').length, 2);

    drawing.sheets[0].items = [new updateSymbol(original).setInformation([
      { name: 'Package', value: 'RES_0603' },
    ])];
    const withFootprint = read(xml.to_dsn(drawing, true, true).tostring());
    const netlist = new NetlistWorkerState().init(withFootprint);
    for (const format of ['PADS-PCB', 'PADS-PCB-WITH-VALUE', 'Eagle SCR', 'Protel']) {
      assert.match(netlistContents('Example.dsn', format, netlist), /RES_0603/);
    }
  `);
});
