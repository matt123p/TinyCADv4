import { test } from 'node:test';
import { runRegression } from './run-regression.mjs';

test('BOM exports purchasing details and preserves the schematic selection when opened and closed', async () => {
  await runRegression(String.raw`
    import assert from 'node:assert/strict';
    import { readFileSync } from 'node:fs';
    import Papa from 'papaparse';
    import { bomCsv } from './src/io/bomCsv';
    import { decodeDrawing, encodeDrawing } from './src/io/dsnCodec';
    import { ioXML } from './src/io/ioXml';
    import { netlistContents } from './src/io/netlists/netlistFiles';
    import { NetlistWorkerState } from './src/web-worker/netlistState';
    import { updateDrawing } from './src/manipulators/updateDrawing';
    import { updateSymbol } from './src/manipulators/updateSymbol';
    import { updateView } from './src/manipulators/updateView';
    import { totalBomPrice } from './src/model/dsnBomEntry';
    import { DocItemTypes } from './src/model/dsnItem';
    import { DocActionTypes } from './src/state/actions/docActions';
    import { actionBomClose, actionBomGenerate, actionSetBomColumns } from './src/state/dispatcher/AppDispatcher';
    import { activeSheet, DocStoreReducer } from './src/state/stores/docStoreReducer';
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
        'Manufacturer Part Number': 'M-' + sku,
        'Purchasing Notes': 'Order, "reel"',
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
      'Reference', 'Quantity', 'Name', 'Vendor', 'SKU', 'Manufacturer Part Number',
      'Purchasing Notes', 'Unit Cost', 'Web Link', 'Total Cost',
    ]);
    assert.deepEqual(csv[1], [
      'R1,R2', '2', bom[0].Name, 'Parts, "Inc."', 'A001', 'M-A001', 'Order, "reel"', '0.105',
      'https://example.test/?sku=A001', '0.21',
    ]);
    assert.equal(csv[4][3], "'=1+1");
    assert.equal(csv[4][9], '');
    assert.equal(csv[5][9], '0.00');
    assert.deepEqual(csv[6], ['Grand Total', '', '', '', '', '', '', '', '', '3.96']);

    const chosenColumns = ['name', 'manufacturerPartNumber', 'totalCost'];
    const selectedCsv = Papa.parse(bomCsv(bom, chosenColumns)).data;
    assert.deepEqual(selectedCsv[0], ['Name', 'Manufacturer Part Number', 'Total Cost']);
    assert.deepEqual(selectedCsv[1], [bom[0].Name, 'M-A001', '0.21']);
    assert.deepEqual(selectedCsv.at(-1), ['Grand Total', '', '3.96']);
    assert.deepEqual(Papa.parse(bomCsv(bom, ['name'])).data.at(-1), ['Grand Total 3.96']);

    const differentDescription = new updateSymbol({
      ...samePrice,
      text: samePrice.text.map((field) => field.description === 'Name'
        ? { ...field, value: 'Alternate schematic label' } : field),
    }).setInformation([
      { name: 'Web Link', value: 'https://example.test/alternate-link' },
      { name: 'Purchasing Notes', value: 'Buy individually' },
    ]);
    drawing.sheets[0].items = [
      priced,
      differentDescription,
      new updateSymbol(otherSku).setInformation([
        { name: 'SKU', value: 'A001' },
        { name: 'Price', value: '0.105' },
        { name: 'Web Link', value: 'https://example.test/?sku=A001' },
      ]),
    ];
    const generator = new updateDrawing();
    assert.deepEqual(generator.makeBomForDrawing(drawing, ['sku', 'unitCost'])
      .map(({ References, Quantity }) => [References, Quantity]), [[['R1', 'R2', 'R3'], 3]]);
    for (const column of ['name', 'webLink', 'purchasingNotes', 'manufacturerPartNumber']) {
      assert.equal(generator.makeBomForDrawing(drawing, ['sku', column]).length, 2);
    }

    drawing.sheets[0].items = [priced, samePrice, otherPrice, makePart(7, 'A001', '')];
    const costColumns = ['reference', 'quantity', 'sku', 'totalCost'];
    const mixedCosts = generator.makeBomForDrawing(drawing, costColumns);
    assert.deepEqual(Papa.parse(bomCsv(mixedCosts, costColumns)).data, [
      ['Reference', 'Quantity', 'SKU', 'Total Cost'],
      ['R1,R2,R4,R7', '4', 'A001', '1.71'],
      ['Grand Total', '', '', '1.71'],
    ]);

    const unit = (ref, part, notes, price = '2.50', supplier = 'Supplier') => {
      const symbol = {
        ...original,
        part,
        _symbol: { ...original._symbol, parts: 2 },
        text: original.text.map((field) => field.description === 'Ref' ? { ...field, value: ref } : field),
      };
      return new updateSymbol(symbol).setInformation([
        { name: 'Price', value: price },
        { name: 'Vendor', value: supplier },
        { name: 'Purchasing Notes', value: notes },
      ]);
    };
    drawing.sheets[0].items = [
      unit('U5', 1, 'U5 second unit', '8.49', 'Supplier 2'), unit('U4', 0, 'U4 first unit', '8.49'),
      unit('U4', 1, 'U4 second unit', '8.49'), unit('U5', 0, 'U5 first unit', '8.49', 'Supplier 2'),
    ].map((symbol) =>
      new updateSymbol(symbol).setInformation([{ name: 'SKU', value: '584-LT8304ES8E1PBF' }]),
    );
    const visibleColumns = ['reference', 'quantity', 'unitCost', 'sku', 'totalCost'];
    const matchingPackages = generator.makeBomForDrawing(drawing, visibleColumns);
    assert.deepEqual(Papa.parse(bomCsv(matchingPackages, visibleColumns)).data, [
      ['Reference', 'Quantity', 'Unit Cost', 'SKU', 'Total Cost'],
      ['U4,U5', '2', '8.49', '584-LT8304ES8E1PBF', '16.98'],
      ['Grand Total', '', '', '', '16.98'],
    ]);
    const withVendor = generator.makeBomForDrawing(drawing, [...visibleColumns, 'vendor']);
    assert.deepEqual(withVendor.map(({ References, Vendor }) => [References, Vendor]), [
      [['U4'], 'Supplier'], [['U5'], 'Supplier 2'],
    ]);

    const bySheet = {
      ...drawing,
      sheets: [
        { ...drawing.sheets[0], items: [unit('U6', 1, 'Second note'), unit('U10', 1, 'Other supplier', '5.00', 'Other')] },
        { ...drawing.sheets[0], items: [unit('U10', 0, 'Primary'), unit('U6', 0, 'First note')] },
      ],
    };
    const multipart = new updateDrawing().makeBomForDrawing(bySheet);
    assert.deepEqual(multipart.map(({ References, Quantity, Price }) => [References, Quantity, Price]), [
      [['U6'], 1, '2.50'], [['U10A'], 1, '2.50'], [['U10B'], null, ''],
    ]);
    assert.equal(multipart[0].PurchasingNotes, 'U6A: First note\nU6B: Second note');
    assert.equal(multipart[2].Vendor, 'Other');
    assert.equal(totalBomPrice(multipart), '5.00');
    const reorderedCsv = Papa.parse(bomCsv(multipart, ['totalCost', 'reference', 'quantity'])).data;
    assert.deepEqual(reorderedCsv[0], ['Total Cost', 'Reference', 'Quantity']);
    assert.deepEqual(reorderedCsv[3], ['', 'U10B', '']);
    assert.deepEqual(reorderedCsv[4], ['5.00', 'Grand Total', '']);

    const savedColumns = { ...bySheet, settings: { ...bySheet.settings, bomColumns: costColumns } };
    const packagesWithHiddenDifferences = generator.makeBomForDrawing(savedColumns);
    assert.deepEqual(packagesWithHiddenDifferences.map(({ References, Quantity }) => [References, Quantity]), [
      [['U6', 'U10'], 2],
    ]);
    assert.equal(totalBomPrice(packagesWithHiddenDifferences), '5.00');

    drawing.sheets[0].items = [original];
    const legacy = new updateDrawing().makeBomForDrawing(drawing);
    assert.equal(legacy.length, 1);
    assert.equal(legacy[0].Quantity, 1);
    assert.deepEqual(
      [legacy[0].Vendor, legacy[0].SKU, legacy[0].Price, legacy[0].WebLink],
      ['', '', '', ''],
    );
    assert.deepEqual(Papa.parse(bomCsv(legacy)).data.at(-1), ['Grand Total', '', '', '', '', '', '', '', '', '0.00']);

    drawing.sheets[0].items = [{
      ...original,
      text: [
        ...original.text,
        { description: 'SKU', value: '  ' },
        { description: 'Price', value: undefined },
        { description: 'web link', value: ' https://example.test/resistor ' },
      ],
    }];
    const incompletePurchasing = new updateDrawing().makeBomForDrawing(drawing);
    assert.deepEqual(Papa.parse(bomCsv(incompletePurchasing)).data[1], [
      legacy[0].References[0], '1', legacy[0].Name, '', '', '', '', '',
      'https://example.test/resistor', '',
    ]);

    drawing.sheets[0].items = [
      original,
      {
        ...original,
        text: original.text
          .filter(({ description }) => description !== 'Name')
          .map((field) => field.description === 'Ref' ? { ...field, value: 'Z9' } : field),
      },
      {
        ...original,
        text: original.text.filter(({ description }) => description !== 'Ref'),
      },
    ];
    const incomplete = new updateDrawing().makeBomForDrawing(
      read(xml.to_dsn(drawing, true, true).tostring()),
    );
    assert.deepEqual(incomplete.map(({ Name, References, Quantity }) => [
      Name, References, Quantity,
    ]), [
      [legacy[0].Name, [...legacy[0].References, 'Z9'], 3],
    ]);

    drawing.sheets[0].items = [new updateSymbol(original).setInformation([
      { name: 'Package', value: 'RES_0603' },
    ])];
    const withFootprint = read(xml.to_dsn(drawing, true, true).tostring());
    const netlist = new NetlistWorkerState().init(withFootprint);
    for (const format of ['PADS-PCB', 'PADS-PCB-WITH-VALUE', 'Eagle SCR', 'Protel']) {
      assert.match(netlistContents('Example.dsn', format, netlist), /RES_0603/);
    }

    const initial = DocStoreReducer(undefined, { type: '@@INIT' });
    const resistor = (id, name, vendor, sku) => {
      const part = makePart(id, sku, '', vendor);
      return new updateSymbol({ ...part, text: part.text.map((field) => field.description === 'Name'
        ? { ...field, value: name } : field),
      }).setInformation([{ name: 'Purchasing Notes', value: 'Note for R' + id }]);
    };
    const resistorColumns = ['reference', 'quantity', 'name', 'vendor', 'sku', 'unitCost', 'totalCost'];
    const resistors = {
      ...drawing,
      settings: { ...drawing.settings, bomColumns: [...resistorColumns, 'purchasingNotes'] },
      sheets: [{ ...drawing.sheets[0], items: [
        resistor(57, '2.2M HV', 'Mouser UK', '594-VR68000002204JAC'),
        resistor(58, '2.2M\u00a0HV ', 'Mouser\u00a0UK', '594-VR68000002204\u200bJAC'),
      ] }],
    };
    const resistorBom = DocStoreReducer({ ...initial, drawing: resistors }, actionBomGenerate());
    assert.deepEqual(resistorBom.bom.map(({ References }) => References), [['R57'], ['R58']]);
    const withoutNotes = DocStoreReducer(resistorBom, actionSetBomColumns(resistorColumns));
    assert.deepEqual(Papa.parse(bomCsv(withoutNotes.bom, resistorColumns)).data[1],
      ['R57,R58', '2', '2.2M HV', 'Mouser UK', '594-VR68000002204JAC', '', '']);

    const configuredBom = DocStoreReducer({ ...initial, drawing: savedColumns }, actionBomGenerate());
    assert.deepEqual(configuredBom.bom.map(({ References }) => References), [['U6', 'U10']]);

    const selected = withFootprint.sheets[0].items[0];
    const state = {
      ...initial,
      drawing: withFootprint,
      view: { ...initial.view, selected_sheet: 0, _selected_array: [selected._id] },
    };
    const view = new updateView();
    assert.equal(view.getSelectedSymbol(state.view, activeSheet(state)), selected);

    const bomOpen = DocStoreReducer(state, actionBomGenerate());
    assert.equal(bomOpen.view.selected_sheet, -1);
    assert.equal(bomOpen.bom.length, 1);
    const sheet = activeSheet(bomOpen);
    assert.equal(sheet, null);
    assert.equal(view.getSelectedSymbol(bomOpen.view, sheet), null);
    assert.equal(view.getSelectedPin(bomOpen.view, sheet), null);
    assert.equal(view.getSelectedText(bomOpen.view, sheet), null);
    assert.equal(view.getSelected(bomOpen.view, sheet), null);
    assert.equal(view.can_rotate(bomOpen.view, sheet), false);
    assert.equal(view.can_flip(bomOpen.view, sheet), false);

    const bomClosed = DocStoreReducer(bomOpen, actionBomClose());
    const schematic = activeSheet(bomClosed);
    assert.equal(view.getSelectedSymbol(bomClosed.view, schematic), selected);
    assert.equal(view.can_rotate(bomClosed.view, schematic), true);
    assert.equal(view.can_flip(bomClosed.view, schematic), true);

    const configured = DocStoreReducer(state, actionSetBomColumns(chosenColumns));
    assert.equal(configured.drawingVersion, state.drawingVersion + 1);
    assert.deepEqual(configured.drawing.settings.bomColumns, chosenColumns);
    const reordered = [...chosenColumns].reverse();
    const sized = DocStoreReducer(
      DocStoreReducer(configured, actionSetBomColumns(reordered)),
      { type: DocActionTypes.SetBomColumnWidth, drawingId: configured.drawing.documentId, column: 'name', width: 320 },
    );
    assert.deepEqual(sized.drawing.settings.bomColumns, reordered);
    module.exports = (async () => {
      for (const format of ['xml', 'zip-v1']) {
        const restored = await decodeDrawing(await encodeDrawing(sized.drawing, format));
        assert.deepEqual(restored.settings.bomColumns, reordered);
        assert.deepEqual(restored.settings.bomColumnWidths, { name: 320 });
      }
    })();
  `);
});
