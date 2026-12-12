import { test } from 'node:test';
import { runRegression } from './run-regression.mjs';

test('Git drawing review separates layout, component and connectivity changes', async () => {
  await runRegression(`
    import assert from 'node:assert/strict';
    import {readFileSync} from 'node:fs';
    import {decodeDrawing} from './src/io/dsnCodec';
    import {sheetDifferences,netDifferences} from './src/components/projects/drawingDifferences';

    module.exports=(async()=>{
    globalThis.document={createElement:()=>({getContext:()=>({
      measureText:text=>({width:String(text).length*8,actualBoundingBoxDescent:3})
    })})};
    const source=readFileSync('bundled-examples/drawings/data-bus.dsn','utf8');
    const before=await decodeDrawing(source);
    const compare=async xml=>{
      const after=await decodeDrawing(xml);
      return [sheetDifferences(before.sheets[0],after.sheets[0]),netDifferences(before,after)];
    };
    assert.deepEqual(await compare(source),[[],[]]);
    const [values,unchanged]=await compare(source.replace('value="8-pin header"','value="Alternate"'));
    assert.equal(values.length,1);
    assert.equal(values[0].category,'Components');
    assert.equal(unchanged.length,0);
    const [layout,same]=await compare(source.replace('<BUS a="72,32"','<BUS a="72,30"'));
    assert.ok(layout.length>0 && layout.every(c=>c.category==='Layout'));
    assert.deepEqual(same,[]);
    const [items,nets]=await compare(source.replace('>D0</LABEL>','>TEST</LABEL>'));
    assert.ok(nets.some(n=>n.kind==='removed'&&n.title.includes('J2.1')));
    assert.ok(nets.some(n=>n.kind==='added'&&n.title.includes('TEST')));
    assert.ok(!nets.some(n=>n.title.includes('J2.2')));
    assert.ok(sheetDifferences(undefined,before.sheets[0]).some(n=>n.category==='Sheet'));
    })();
  `);
});
