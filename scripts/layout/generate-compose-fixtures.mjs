import fs from 'node:fs/promises';
import { layoutRuntime } from '../lib/layout-runtime.mjs';

const api = await layoutRuntime();
const codec = new api.ioXML();
const mono = await api.decodeDrawing(await fs.readFile('bundled-examples/projects/stereo-transistor-amplifier/Mono amplifier.dsn'));
const sourceSymbols = mono.sheets.flatMap(({ items }) => items).filter((item) => item.NodeName === 'symbol');
const resistor = sourceSymbols.find((item) => item._symbol.name.value === 'Resistor (US)');
const capacitor = sourceSymbols.find((item) => item._symbol.name.value === 'Capacitor');
const gateArt = await fs.readFile('library-sources/digital/nand-reference.xml', 'utf8');
const gateXml = new api.XMLBuilder();
gateXml.fromText(`<TinyCAD>
  <SYMBOLDEF id="1"><NAME type="0">NAND</NAME><GUID>rd-layout-nand-reference</GUID>
    <REF type="0">U?</REF><PPP>4</PPP><REF_POINT pos="0,0" power="false" part="1"/>${gateArt}
  </SYMBOLDEF>
  <SYMBOL pos="0,0" id="1" scale_x="1" scale_y="1" rotate="0" part="0" show_power="1">
    <FIELD pos="26,18" value="U1" description="Ref" type="0" show="1"/>
    <FIELD pos="26,16" value="NAND" description="Name" type="0" show="0"/>
  </SYMBOL>
</TinyCAD>`);
const gate = codec.from_dsn(gateXml).sheets[0].items.find((item) => item.NodeName === 'symbol');
const font = { font_name: 'Arial', font_size: 9, font_bold: false, font_italic: false, font_colour: '#000000' };
const moved = (item, point, name, value, rotation = item.rotation) => api.refresh({
  ...item, point, rotation, hints: [],
  text: item.text.map((t) => ({
    ...t, value: t.description === 'Ref' ? name : t.description === 'Name' ? value : t.value,
  })),
});
const pin = (item, number) => api.pins(item).find((port) => port.number === number).p;
const wire = (...points) => points.slice(1).flatMap((p, index) => {
  const a = points[index];
  return a.join() === p.join() ? [] : [{ NodeName: 'wire', d_points: [a, p], _magnetic: null }];
});
const label = (text, point, rotation = 0) =>
  api.refresh({ ...font, NodeName: 'label', which: 1, point, text, rotation });
const dot = (point) => ({ NodeName: 'junction', point });

async function save(name, items, pageSize) {
  const drawing = api.blank();
  const source = drawing.sheets[0];
  const slug = name.toLowerCase().replaceAll(' ', '-');
  const sheet = {
    ...source, id: 'layout-' + slug, name,
    items: items.map((item, index) => ({ ...item, _id: index + 1 })),
    symbols: Object.fromEntries(items.filter((item) => item.NodeName === 'symbol')
      .map((item) => [item._symbol.id, item._symbol])),
    details: { ...source.details, ...(pageSize ? { page_size: pageSize } : {}), show_details: false, show_guides: false },
  };
  const text = codec.to_dsn({ ...drawing, documentId: 'layout-fixture-' + slug, sheets: [sheet] }, true, true).tostring();
  await fs.writeFile('scripts/tests/fixtures/layout/' + slug + '.dsn', text.replace(/></g, '>\n<') + '\n');
}
await fs.mkdir('scripts/tests/fixtures/layout', { recursive: true });

const r = moved(resistor, [350, 350], 'R1', '10k', 0);
const c = moved(capacitor, [570, 550], 'C1', '100n', 0);
const rIn = pin(r, '1'), rOut = pin(r, '2'), cIn = pin(c, '1'), cGnd = pin(c, '2');
const input = [120, 350], output = [760, 220], ground = [cGnd[0], 700];
const tap = [cIn[0], 220];
await save('RC low pass', [r, c, label('IN', input), label('OUT', output, 2),
  api.refresh({ ...font, NodeName: 'power', point: ground, text: 'GND', which: 4, rotation: 0 }),
  ...wire(input, [input[0], 390], [rIn[0], 390], rIn),
  ...wire(rOut, [rOut[0], 220], tap), ...wire(tap, output), ...wire(tap, cIn),
  ...wire(cGnd, ground), dot(tap)]);

const a = moved(gate, [340, 420], 'U83', 'NAND');
const b = moved(gate, [550, 260], 'U17', 'NAND');
const cGate = moved(gate, [740, 520], 'U42', 'NAND');
const firstOut = pin(a, '3'), secondIn = pin(b, '1'), thirdIn = pin(cGate, '1');
const firstIn = pin(a, '1'), inputPort = [110, firstIn[1]];
const junction = [firstOut[0] + 55, firstOut[1]];
const secondOut = pin(b, '3'), thirdOut = pin(cGate, '3');
const right = [1000, secondOut[1]], rightBottom = [1000, thirdOut[1]];
await save('NAND chain', [a, b, cGate, label('IN', inputPort), label('OUT1', right, 2), label('OUT2', rightBottom, 2),
  ...wire(inputPort, firstIn), ...wire(firstOut, junction),
  ...wire(junction, [junction[0], secondIn[1]], secondIn),
  ...wire(junction, [thirdIn[0] - 45, firstOut[1]], [thirdIn[0] - 45, thirdIn[1]], thirdIn),
  ...wire(secondOut, right), ...wire(thirdOut, rightBottom), dot(junction)]);

const { DatabaseSync } = await import('node:sqlite');
const library = new DatabaseSync('bundled-libraries/spice/spice.tclib', { readOnly: true });
function librarySymbol(name, id) {
  const found = library.prepare('SELECT Reference, ppp, Data FROM Name JOIN Symbol USING(SymbolID) WHERE Name.Name = ?').get(name);
  const art = typeof found.Data === 'string' ? found.Data : Buffer.from(found.Data).toString('utf8');
  const xml = new api.XMLBuilder();
  xml.fromText(`<TinyCAD><SYMBOLDEF id="${id}"><NAME type="0">${name}</NAME>
    <GUID>layout-fixture-${id}</GUID><REF type="0">${found.Reference}</REF><PPP>${found.ppp}</PPP>
    <REF_POINT pos="0,0" power="false" part="1"/>${art}</SYMBOLDEF>
    <SYMBOL pos="0,0" id="${id}" scale_x="1" scale_y="1" rotate="0" part="0" show_power="1">
    <FIELD pos="0,0" value="${found.Reference}" description="Ref" type="0" show="1"/>
    <FIELD pos="0,3" value="${name}" description="Name" type="0" show="0"/>
    </SYMBOL></TinyCAD>`);
  return codec.from_dsn(xml).sheets[0].items.find((item) => item.NodeName === 'symbol');
}
const atPin = (item, number, [x, y], ref, value, rotation = 0) => {
  const symbol = moved(item, [0, 0], ref, value, rotation);
  const [px, py] = pin(symbol, number);
  return api.refresh({ ...symbol, point: [x - px, y - py] });
};
const supply = (text, point, rotation = 2, which = 4) =>
  api.refresh({ ...font, NodeName: 'power', point, text, rotation, which });

const series = atPin(resistor, '1', [230, 360], 'R31', '10k', 1);
const gain = atPin(resistor, '1', [400, 160], 'R16', '33k', 1);
const amplifier = atPin(librarySymbol('741 op-amp', 99), '2', [510, 360], 'U8', 'uA741');
const summing = [350, 360];
const outPin = pin(amplifier, '6'), outTap = [outPin[0] + 110, outPin[1]];
const plus = pin(amplifier, '3'), vPlus = pin(amplifier, '7'), vMinus = pin(amplifier, '4');
const circuitIn = [100, 360], circuitOut = [840, outTap[1]], common = [430, plus[1]];
const positive = [vPlus[0], vPlus[1] - 45], negative = [vMinus[0], vMinus[1] + 80];
await save('Inverting amplifier', [
  series, gain, amplifier, label('IN', circuitIn), label('OUT', circuitOut, 2),
  label('GND', common), supply('VCC', positive, 2, 0), supply('VEE', negative, 0, 0),
  ...wire(circuitIn, pin(series, '1')), ...wire(pin(series, '2'), summing), ...wire(summing, pin(amplifier, '2')),
  ...wire(summing, [summing[0], 160], pin(gain, '1')), ...wire(outPin, outTap), ...wire(outTap, circuitOut),
  ...wire(outTap, [outTap[0], 160], pin(gain, '2')), ...wire(plus, common),
  ...wire(vPlus, positive), ...wire(vMinus, negative), dot(summing), dot(outTap),
]);

const baseR = atPin(resistor, '1', [260, 420], 'R8', '47k', 1);
const transistor = atPin(librarySymbol('NPN transistor', 98), '1', [470, 420], 'Q7', '2N3904');
const collector = pin(transistor, '3'), emitter = pin(transistor, '2');
const collectorR = atPin(resistor, '1', [collector[0], 215], 'R4', '2.2k');
const transistorIn = [110, 420], collectorSupply = [collector[0], 105],
  earth = [emitter[0], 570], collectorTap = [collector[0], collector[1] - 40],
  transistorOut = [760, collectorTap[1]];
await save('Common emitter', [
  baseR, transistor, collectorR, label('IN', transistorIn), label('OUT', transistorOut, 2),
  supply('VCC', collectorSupply, 2, 0), supply('GND', earth, 0),
  ...wire(transistorIn, pin(baseR, '1')), ...wire(pin(baseR, '2'), pin(transistor, '1')),
  ...wire(pin(collectorR, '2'), collectorSupply), ...wire(pin(collectorR, '1'), collectorTap), ...wire(collectorTap, collector),
  ...wire(collectorTap, transistorOut), ...wire(emitter, earth), dot(collectorTap),
]);

const channel = (number, ref, x, y) => {
  const component = atPin(resistor, '1', [x, y], ref, '10k', 1);
  const entry = [110, y], exit = [720, y];
  return [component, label('IN' + number, entry), label('OUT' + number, exit, 2),
    ...wire(entry, pin(component, '1')), ...wire(pin(component, '2'), exit)];
};
await save('Repeated channels', [...channel(2, 'R1', 370, 380), ...channel(1, 'R90', 280, 240)]);
library.close();

const driver = atPin(gate, '1', [300, 180], 'U99', 'NAND');
const driverOut = pin(driver, '3');
const treePoints = [[485, driverOut[1]]];
const fanoutInput = [120, 180];
const tree = [driver, label('IN', fanoutInput), ...wire(fanoutInput, pin(driver, '1')),
  ...wire(driverOut, treePoints[0])];
for (let n = 0; n < 10; n++) {
  const y = 290 + n * 95;
  const receiver = atPin(gate, '1', [610, y], 'U' + (n + 1), 'NAND');
  const branch = [485, y], output = [1040, pin(receiver, '3')[1]];
  treePoints.push(branch);
  tree.push(receiver, ...wire(branch, pin(receiver, '1')),
    ...wire(pin(receiver, '3'), output), label('OUT' + (n + 1), output, 2));
}
for (let i = 1; i < treePoints.length; i++) tree.push(...wire(treePoints[i - 1], treePoints[i]));
tree.push(...treePoints.slice(1, -1).map(dot));
await save('Digital fanout ten', tree, [1550, 2380]);
