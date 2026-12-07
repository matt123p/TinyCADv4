import { test } from 'node:test';
import { runRegression } from './run-regression.mjs';

test('new SPICE symbols render their pin labels before placement and after configuration', async () => {
  await runRegression(String.raw`
    import assert from 'node:assert/strict';
    import React from 'react';
    import { renderToStaticMarkup } from 'react-dom/server';
    import TSymbol from './src/components/svg/Symbol';
    import { blank } from './src/io/ioXml';
    import { createControl, updateControl } from './src/simulation/controlSymbols';
    import { defaultSource } from './src/simulation/controls';
    import { updateSymbol } from './src/manipulators/updateSymbol';
    const before = globalThis.document;
    globalThis.document={createElement:()=>({getContext:()=>({font:'',measureText:text=>({width:String(text).length*8,actualBoundingBoxDescent:3})})})};
    try {
      const drawing=blank(), sheet=drawing.sheets[0];
      const render = symbol => {
        for(const pin of symbol._symbol.outlines[0].items.filter(item=>item.NodeName==='pin')) {
          assert.ok(pin.textData?.name,'visible pin names require initialized text layout');
          assert.ok(pin.textData?.number,'pin-number layout must also be initialized');
        }
        const markup=renderToStaticMarkup(React.createElement('svg',null,React.createElement(TSymbol,{
          dx:0,dy:0,dr:0,data:symbol,options:sheet.options,hover:false,selected:false,selected_handle:-1,
        })));
        assert.match(markup,/<text/);
        for (const pin of symbol._symbol.outlines[0].items.filter(item=>item.NodeName==='pin' && item.show_name))
          assert.ok(markup.includes(pin.name),'visible pin labels must render');
      };
      for(const tool of ['source','probe','differential-probe','current-probe','controlled']) {
        const {symbol}=createControl(tool,sheet,drawing);
        render(symbol);
        render(new updateSymbol(symbol).rotate(3));
        if(tool==='source') render(updateControl(symbol,{...defaultSource(),type:'current',waveform:'sine'},drawing));
        if(tool==='probe') render(updateControl(symbol,{kind:'probe',mode:'differential',invert:false},drawing));
        if(tool==='controlled') render(updateControl(symbol,{kind:'controlled',type:'current',gain:'1m'},drawing));
      }
    } finally {globalThis.document=before;}
  `);
});

test('AI-placed SPICE source labels follow the symbol and can be hidden independently', async () => {
  await runRegression(String.raw`
    import assert from 'node:assert/strict';
    import React from 'react';
    import { renderToStaticMarkup } from 'react-dom/server';
    import { placeSpiceControl, placedPins } from './src/chat/circuit-tools';
    import TSymbol from './src/components/svg/Symbol';
    import { ioXML } from './src/io/ioXml';
    import { XMLBuilder } from './src/util/xmlbuilder';
    import { actionSymbolShow } from './src/state/dispatcher/AppDispatcher';
    import { DocStoreReducer } from './src/state/stores/docStoreReducer';

    const oldDocument = globalThis.document;
    globalThis.document = { createElement: () => ({ getContext: () => ({
      font: '', measureText: text => ({ width: String(text).length * 8, actualBoundingBoxDescent: 3 }),
    }) }) };
    try {
      const original = DocStoreReducer(undefined, { type: '@@INIT' });
      for (const [control, reference, value, rotate] of [
        ['voltage', 'V42', '12V', 1],
        ['current', 'I42', '12A', 0],
      ]) {
        const { drawing, receipt } = placeSpiceControl(original.drawing, 1, {
          control, reference, x: 100, y: 80, rotate, source: { dc: '12' },
        });
        const sheet = drawing.sheets[0];
        const symbol = sheet.items.at(-1);
        const ref = symbol.text.findIndex(field => field.description === 'Ref');
        const name = symbol.text.findIndex(field => field.description === 'Name');
        const labels = item => [item.textData[ref]?.drawText, item.textData[name]?.drawText];
        assert.equal(receipt.reference, reference);
        assert.deepEqual(labels(symbol), [reference, value]);
        for (const index of [ref, name]) {
          assert.deepEqual(symbol.textData[index].textArea.drawPoint,
            symbol.point.map((coordinate, axis) => coordinate + symbol.text[index].position[axis]));
        }
        const render = item => renderToStaticMarkup(React.createElement('svg', null,
          React.createElement(TSymbol, {
            data: item, options: sheet.options, hover: false, selected: false, selected_handle: -1,
          })));
        assert.ok(render(symbol).includes(reference) && render(symbol).includes(value));

        let state = { ...original, drawing, view: { ...original.view, selected_sheet: 0, _selected_array: [symbol._id] } };
        const toggle = index => {
          state = DocStoreReducer(state, actionSymbolShow(index));
          return state.drawing.sheets[0].items.at(-1);
        };
        const hideRef = toggle(ref);
        assert.deepEqual(labels(hideRef), [undefined, value]);
        assert.ok(!render(hideRef).includes(reference) && render(hideRef).includes(value));
        assert.deepEqual(labels(toggle(ref)), [reference, value]);
        const hideValue = toggle(name);
        assert.deepEqual(labels(hideValue), [reference, undefined]);
        assert.ok(render(hideValue).includes(reference) && !render(hideValue).includes(value));
        assert.deepEqual(placedPins(hideValue), receipt.pins);
        assert.equal(hideValue.text.find(field => field.description === '$$SPICE').value,
          symbol.text.find(field => field.description === '$$SPICE').value);
        const codec = new ioXML();
        const xml = new XMLBuilder();
        xml.fromText(codec.to_dsn(state.drawing, true, true).tostring());
        const reopened = codec.from_dsn(xml).sheets[0].items.at(-1);
        assert.deepEqual(labels(reopened), [reference, undefined]);
        assert.deepEqual(labels(toggle(name)), [reference, value]);
      }
    } finally { globalThis.document = oldDocument; }
  `);
});
