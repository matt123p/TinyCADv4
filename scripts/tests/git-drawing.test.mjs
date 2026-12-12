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

test('Git simulation review matches sheet and setting identities without editing either revision', async () => {
  await runRegression(`
    import assert from 'node:assert/strict';
    import {defaultSetup} from './src/simulation/contracts';
    import {reviewSheets,simulationRows} from './src/components/projects/simulationDifferences';
    const sheet={name:'Circuit'};
    const original={id:'s1',name:'Simulation',kind:'simulation',simulation:{
      ...defaultSetup(),parameters:{R1:'1k'},models:{Q1:'BC548'},
      signals:['Vin','Vout'], traces:[{name:'delta',operation:'subtract',left:'Vout',right:'Vin'}],
      measurements:[{id:'m1',name:'Minimum',signal:'Vin'},{id:'m2',name:'Maximum',signal:'Vout'}],
      requirements:[{id:'r1',name:'Limits',upper:'5'}],
      sweep:{mode:'linear',count:5}, testCases:[{id:'t1',name:'Cold',parameters:{R1:'100'}}]
    }};
    const revised=structuredClone(original);
    revised.name='Transient';
    const data=revised.simulation;
    data.signals.reverse();
    data.measurements.reverse();
    const changed=()=>simulationRows(original,revised).filter(r=>r.before!==r.after);
    assert.deepEqual(changed().map(r=>r.field),['Sheet name']);
    data.analysis.duration='20ms';
    data.signals.push('Vref');
    data.parameters.R1='2k';
    delete data.models.Q1;
    data.traces[0].left='Vref';
    data.measurements[1].signal='Vout';
    data.requirements[0].upper='6';
    data.sweep.count=10;
    data.testCases[0].parameters.R1='200';
    data.runs.push({id:'run1',created:'2026-01-01',analysis:data.analysis,state:'complete',samples:42,backend:'wasm',dataState:'available'});
    const snapshot=JSON.stringify([original,revised]);
    const rows=changed();
    assert.equal(rows.length,11);
    assert.equal(rows.find(r=>r.field==='Duration').before,'5ms');
    assert.equal(rows.find(r=>r.field==='Duration').after,'20ms');
    assert.equal(rows.find(r=>r.field==='Q1').after,undefined);
    assert.equal(rows.find(r=>r.field==='Cold · Parameters · R1').after,'200');
    assert.match(rows.find(r=>r.result).after,/42 samples/);
    assert.equal(JSON.stringify([original,revised]),snapshot);
    const pairs=reviewSheets({sheets:[sheet,original]},{sheets:[revised,sheet]});
    assert.deepEqual(pairs,[{left:original,right:revised},{left:sheet,right:sheet}]);
    assert.equal(reviewSheets({sheets:[sheet,original]},{sheets:[sheet]})[1].right,undefined);
    assert.ok(simulationRows(undefined,original).every(r=>r.before===undefined));
    assert.ok(simulationRows(original,undefined).every(r=>r.after===undefined));
  `);
});
