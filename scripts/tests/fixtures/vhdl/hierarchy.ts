import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { resolveProjectHierarchy } from '../../../../src/io/projectHierarchy';
import { updateSymbol } from '../../../../src/manipulators/updateSymbol';
import { DocItemTypes, type Coordinate, type dsnLabel, type dsnSymbol } from '../../../../src/model/dsnItem';
import { readSchematic, schematicVhdl } from './generate';

export async function writeHierarchyCase(directory: string, example: string) {
  const library = readSchematic(readFileSync(path.join(example, 'Adder4.dsn'), 'utf8'));
  const symbols = library.sheets[0].items.filter((item): item is dsnSymbol => item.NodeName === DocItemTypes.Symbol);
  const input = symbols.find((symbol) => symbol._symbol.name.value === 'INPUT')!;
  const output = symbols.find((symbol) => symbol._symbol.name.value === 'OUTPUT')!;
  const buffer = symbols.find((symbol) => symbol.text.some(
    (field) => field.description === 'VHDL Component' && field.value === 'BUF',
  ))!;
  const points = (symbol: dsnSymbol) => new updateSymbol(symbol).active_points();
  const coordinates = (point: ReturnType<typeof points>[number]): Coordinate => [point[0], point[1]];
  const labelTemplate = readSchematic(
    '<TinyCAD><NAME>Fixture</NAME><LABEL pos="1,1" direction="0">Net</LABEL></TinyCAD>',
  ).sheets[0].items[0] as dsnLabel;
  const label = (id: number, point: Coordinate, text: string) =>
    ({ ...labelTemplate, _id: id, point, text });
  const port = (symbol: dsnSymbol, id: number, ref: string, target: Coordinate) => {
    const marker = structuredClone(symbol);
    marker._id = id;
    marker.text.find((field) => field.description === 'Ref')!.value = ref;
    const [x, y] = points(marker)[0];
    marker.point = [marker.point[0] + target[0] - x, marker.point[1] + target[1] - y];
    marker._active_points = undefined;
    marker.hints = [];
    return marker;
  };
  const pin = (name: string, x: number, elec: number) =>
    `<PIN pos="${x},4" direction="2" length="2" number="" which="0" elec="${elec}" part="0" show="1">${name}</PIN>`;
  const child = readSchematic('<TinyCADSheets><HierachicalSymbol><NAME>Buffer pins</NAME>'
    + pin('IN_NET', 2, 0) + pin('OUT_NET', 14, 1)
    + '</HierachicalSymbol><TinyCAD><NAME>Buffer circuit</NAME></TinyCAD></TinyCADSheets>');
  buffer.hints = [];
  const bufferPoint = (name: string) => coordinates(points(buffer).find((point) => point[2].name === name)!);
  child.sheets[1].items = [
    buffer,
    label(500, bufferPoint('A'), 'IN_NET'),
    label(501, bufferPoint('Y'), 'OUT_NET'),
  ];

  const link = (ref: string, y: number) =>
    `<HIERARCHICAL_SYMBOL pos="20,${y}" rotate="0" can_scale="0" scale_x="1" scale_y="1" file="block.dsn">`
    + `<FIELD description="Ref" value="${ref}" pos="1,1" type="0" show="1"/></HIERARCHICAL_SYMBOL>`;
  const parent = readSchematic('<TinyCADSheets><TinyCAD><NAME>Parent</NAME>'
    + link('H1', 20) + link('H2', 60) + '</TinyCAD></TinyCADSheets>');
  const previousWindow = globalThis.window;
  Object.assign(globalThis, { window: { electronAPI: { async projectFiles(request) {
    assert.equal(request.operation, 'read-hierarchical-drawing');
    assert.equal(request.filename, 'block.dsn');
    return { id: '/project/block.dsn', relative: 'block.dsn', data: new Uint8Array() };
  } } } });
  let linked;
  try {
    linked = await resolveProjectHierarchy(
      parent, '/project', '/project/Linked.dsn', new Map([['/project/block.dsn', child]]),
    );
  } finally {
    globalThis.window = previousWindow;
  }
  const sheet = linked.sheets[0];
  const topPorts = sheet.items.flatMap((item, index) => {
    assert.equal(item.NodeName, DocItemTypes.Symbol);
    const position = (name: string) => coordinates(points(item).find((point) => point[2].name === name)!);
    return [
      port(input, 600 + index * 2, `A${index}`, position('IN_NET')),
      port(output, 601 + index * 2, `Y${index}`, position('OUT_NET')),
    ];
  });
  sheet.items.push(...topPorts);
  const vhdl = schematicVhdl('Linked.dsn', linked);
  assert.match(vhdl, /H1_\w+: BUF port map \(A0, Y0\);/);
  assert.match(vhdl, /H2_\w+: BUF port map \(A1, Y1\);/);
  writeFileSync(path.join(directory, 'Linked.vhdl'), vhdl);
}
