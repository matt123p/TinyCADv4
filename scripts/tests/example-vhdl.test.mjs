import { test } from 'node:test';
import { runRegression } from './run-regression.mjs';

test('Nibbles generates VHDL for every bundled schematic', async () => {
  await runRegression(`
    import assert from 'node:assert/strict';
    import { readdirSync, readFileSync } from 'node:fs';
    import path from 'node:path';
    import { ioXML } from './src/io/ioXml';
    import { XMLBuilder } from './src/util/xmlbuilder';
    import { NetlistWorkerState } from './src/web-worker/netlistState';
    import { netlistContents } from './src/io/netlists/netlistFiles';

    globalThis.document = {
      createElement: () => ({
        getContext: () => ({
          measureText: text => ({ width: String(text).length * 8, actualBoundingBoxDescent: 3 }),
        }),
      }),
    };

    const folder = 'bundled-examples/projects/nibbles';
    const read = name => readFileSync(path.join(folder, name), 'utf8');
    const drawings = readdirSync(folder).filter(name => name.endsWith('.dsn'));
    assert.equal(drawings.length, 14);
    assert.ok(drawings.includes('DataPath.dsn'));
    assert.ok(drawings.includes('ControlUnit.dsn'));
    for (const name of drawings) {
      const xml = new XMLBuilder();
      xml.fromText(read(name));
      const drawing = new ioXML().from_dsn(xml);
      const netlist = new NetlistWorkerState().init(drawing);
      const generated = netlistContents(name, 'VHDL', netlist).replaceAll(String.fromCharCode(13), '');
      assert.doesNotMatch(generated, /ERROR:/, name);
      assert.ok(generated.includes('entity ' + path.basename(name, '.dsn') + ' is'), name);
      assert.match(generated, /port map/, name);
      if (name === 'Adder4.dsn') {
        assert.match(generated, /AdderBit port map \\(A\\(3\\), B\\(3\\), Carry3, O\\(3\\), Carry4\\)/);
      }
    }
  `);
});
