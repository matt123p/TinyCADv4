import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { netlistContents } from '../../../../src/io/netlists/netlistFiles';
import type { NetlistData, NetListNode, SymbolRef } from '../../../../src/io/netlists/netlistGenerator';

type Pin = [number: string, name: string, electrical: number];

function symbol(ref: string, name: string, pins: Pin[] = [], override?: string): SymbolRef {
  const text = [{ description: 'Ref', value: ref }];
  if (override !== undefined) text.push({ description: 'VHDL Component', value: override });
  // A cached active-point list is the normal input to the writer after netlisting.
  return [ref, {
    text,
    _symbol: { name: { value: name } },
    _active_points: pins.map(([number, name, elec]) => [0, 0, { number, name, elec }]),
  } as SymbolRef[1]];
}

function connection(reference: string, pin = '1', physical = true): NetListNode {
  return { reference, pin, a: physical ? [0, 0] : undefined } as NetListNode;
}

function netlist(symbols: SymbolRef[] = [], nets: NetlistData['nets'] = {}, labels = {}): NetlistData {
  return { symbols, nets, labels, nodes: {}, eprops: {} };
}

export function writeGeneratorCases(directory: string) {
  const write = (file: string, data: NetlistData) =>
    writeFileSync(path.join(directory, file.replace(/\.(dsn|dzn)$/i, '.vhdl')), netlistContents(file, 'VHDL', data));

  write('Empty.dsn', netlist());
  write('select.dzn', netlist());
  const logic: Pin[] = [['1', 'A', 0], ['2', 'B', 0], ['3', 'Y', 1], ['4', 'Unused', 1], ['5', 'VCC', 9]];
  const data = netlist([
    symbol('InputBus(0:3)', 'INPUT'),
    symbol('Enable', 'INPUT'),
    symbol('n04', 'INPUT'),
    symbol('copy(0:3)', 'OUTPUT'),
    symbol('second-copy(0:3)', 'OUTPUT'),
    symbol('Result', 'OUTPUT'),
    symbol('OneBit(5:5)', 'OUTPUT'),
    symbol('Scalar', 'OUTPUT'),
    symbol('U4', 'SingleBitVector', [['1', 'A(3:3)', 0], ['2', 'Y(7:7)', 1]]),
    symbol('U1', 'Library label', logic, ' Logic '),
    symbol('U2', 'logic', logic, '  '),
    symbol('U3', 'SpecialPins', [['1', 'D', 0], ['2', 'T', 2], ['3', 'C', 3], ['4', 'E', 11], ['5', 'B', 5]]),
    symbol('R1', 'Passive', [['1', 'A', 4], ['2', 'NC', 6], ['3', 'F', 7], ['4', 'U', 8], ['5', 'P', 10]]),
  ], {
    '1': [connection('copy(0:3)'), connection('InputBus(0:3)'), connection('second-copy(0:3)')],
    '2': [connection('Enable'), connection('U1', '2'), connection('U4')],
    '3': [connection('U1', '1')],
    '4': [connection('U1', '3'), connection('U2', '2')],
    '5': [connection('U2', '3'), connection('Result')],
    '6': [connection('U1', '5', false)],
    '7': [connection('U3', '1'), connection('U3', '5')],
    '8': [connection('U2', '1')],
    '9': [connection('OneBit(5:5)'), connection('U4', '2'), connection('Scalar')],
  }, { 'InputBus(2)': '3', 'InputBus(0)': '8' });
  write('Wiring.dsn', data);
  const generated = netlistContents('Wiring.dsn', 'VHDL', data);
  assert.equal((generated.match(/\bcomponent Logic\b/g) ?? []).length, 1);
  assert.match(generated, /signal N04_1: std_logic;/);
  assert.doesNotMatch(generated, /\bVCC\b|\bN06\b|\bcomponent Passive\b/);
  assert.match(generated, /InputBus: in std_logic_vector\(0 to 3\)/);
  assert.equal(generated, netlistContents('Wiring.dsn', 'VHDL', data));

  const duplicate = symbol('U1', 'Logic', [['1', 'A', 0], ['1', 'B', 1]]);
  assert.throws(() => netlistContents('Invalid.dsn', 'VHDL', netlist([duplicate])), /duplicate.*pin.*1/i);

  const narrow = symbol('U1', 'Logic', [['1', 'A', 0]]);
  const wide = symbol('InputBus(3:0)', 'INPUT');
  const shared = { '1': [connection('InputBus(3:0)'), connection('U1')] };
  assert.throws(() => netlistContents('Invalid.dsn', 'VHDL', netlist([wide, narrow], shared)), /bus.*size/i);
  assert.throws(() => netlistContents('Invalid.dsn', 'VHDL', netlist([wide], shared, { 'label(1:0)': '1' })), /bus.*size/i);
  assert.throws(() => netlistContents('Invalid.dsn', 'VHDL', netlist([wide, symbol('inputbus(3:0)', 'INPUT')])), /duplicate.*port/i);
  assert.throws(() => netlistContents('Invalid.dsn', 'VHDL', netlist([wide], {
    '1': [connection('U1')],
  }, { 'InputBus(5)': '1' })), /outside.*port range/i);
  assert.throws(() => netlistContents('Invalid.dsn', 'VHDL', {
    ...netlist(), hierarchyErrors: ['Missing linked schematic'],
  }), /Missing linked schematic/);
}
