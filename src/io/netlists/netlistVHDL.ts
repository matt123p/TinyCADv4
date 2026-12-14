import type { NetlistData } from './netlistGenerator';
import { updateSymbol } from '../../manipulators/updateSymbol';

const reservedWords = new Set(
  ('abs access after alias all and architecture array assert assume assume_guarantee attribute '
  + 'begin block body buffer bus case component configuration constant context cover default disconnect '
  + 'downto else elsif end entity exit fairness file for force function generate generic group guarded '
  + 'if impure in inertial inout is label library linkage literal loop map mod nand new next nor not '
  + 'null of on open or others out package parameter port postponed procedure process property '
  + 'protected pure range record register reject release rem report restrict restrict_guarantee '
  + 'return rol ror select sequence severity shared signal sla sll sra srl strong subtype then to '
  + 'transport type unaffected units until use variable view vmode vprop vunit wait when while with '
  + 'xnor xor').split(' '),
);

function identifier(name: string): string {
  if (/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/i.test(name) && !reservedWords.has(name.toLowerCase()))
    return name;
  // Bundled pin names such as SELECT can be VHDL keywords.
  return '\\' + name.replaceAll('\\', '\\\\') + '\\';
}

function identifierKey(name: string): string {
  const formatted = identifier(name);
  return formatted.startsWith('\\') ? formatted : formatted.toLowerCase();
}
interface BusProperties {
  name: string;
  is_bus: boolean;
  start: number;
  end: number;
  type: 'internal' | 'input' | 'output' | 'inout';
  is_range: boolean;
}

function parseBusProperties(ref: string, type: BusProperties['type'] = 'internal'): BusProperties {
  const result: BusProperties = {
    name: ref,
    is_bus: false,
    is_range: false,
    start: 0,
    end: 0,
    type,
  };

  // Parse bus notation like "A(7:0)" or "B(3)"
  const match = ref.match(/^([^(]+)\((\d+)(?::(\d+))?\)$/);
  if (match) {
    result.name = match[1];
    result.is_bus = true;
    result.start = parseInt(match[2], 10);
    result.end = match[3] !== undefined ? parseInt(match[3], 10) : result.start;
    result.is_range = match[3] !== undefined;
  }

  return result;
}

function busRange(bus: BusProperties): string {
  return `${bus.start} ${bus.start < bus.end ? 'to' : 'downto'} ${bus.end}`;
}

function busWidth(bus: BusProperties): number {
  return Math.abs(bus.start - bus.end) + 1;
}

const portModes = { input: 'in ', output: 'out ', inout: 'inout ', internal: '' };

function formatSignalDec(bus: BusProperties): string {
  const subtype = bus.is_bus ? `std_logic_vector(${busRange(bus)})` : 'std_logic';
  return `${identifier(bus.name)}: ${portModes[bus.type]}${subtype}`;
}

class Signals {
  private signals: Map<string, BusProperties> = new Map();

  add(bus: BusProperties): void {
    const key = identifierKey(bus.name);
    const existing = this.signals.get(key);
    if (!existing) {
      this.signals.set(key, { ...bus });
    } else if (existing.is_bus !== bus.is_bus) {
      throw new Error(`Signal ${bus.name} is used as both a scalar and a bus`);
    } else if (existing.type === 'internal') {
      const low = Math.min(existing.start, existing.end, bus.start, bus.end);
      const high = Math.max(existing.start, existing.end, bus.start, bus.end);
      const ascending = existing.is_range ? existing.start < existing.end : bus.start < bus.end;
      existing.start = ascending ? low : high;
      existing.end = ascending ? high : low;
      existing.is_range ||= bus.is_range;
    } else if (
      Math.min(bus.start, bus.end) < Math.min(existing.start, existing.end)
      || Math.max(bus.start, bus.end) > Math.max(existing.start, existing.end)
    ) {
      throw new Error(`Bus reference ${bus.name} is outside the declared port range`);
    }
  }

  get(name: string): BusProperties | undefined {
    return this.signals.get(identifierKey(name));
  }

  forEach(callback: (bus: BusProperties) => void): void {
    this.signals.forEach(callback);
  }
}

function componentName(symbol: NetlistData['symbols'][number][1]): string {
  const name = symbol._symbol?.name?.value || '';
  if (name === 'INPUT' || name === 'OUTPUT') return name;
  return symbol.text.find(({ description }) => description === 'VHDL Component')?.value.trim() || name;
}

// Create netlist and output as VHDL
export function writeVHDL(netlist: NetlistData, filename: string) {
  let txt = '';
  const entity = identifier(filename.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_]/g, '_'));

  txt += '-- File Created by TinyCad VHDL\n';
  txt += 'library ieee;\n';
  txt += 'use ieee.std_logic_1164.all;\n\n';
  txt += `entity ${entity} is\n`;

  const components = new Map<string, Map<string, BusProperties>>();
  const symbols = new Map<string, string>();
  const signals = new Signals();
  const connections = new Map<string, Map<string, string>>();
  const assignments: string[] = [];

  const signalRef = (bus: BusProperties, useElement = false) => {
    const name = identifier(bus.name);
    if (!bus.is_bus) return name;
    if (useElement || !bus.is_range) return `${name}(${bus.start})`;
    const declared = signals.get(bus.name);
    if (declared?.start === bus.start && declared.end === bus.end) return name;
    return `${name}(${busRange(bus)})`;
  };

  const portDeclarations: string[] = [];
  const portMarkers = [['INPUT', 'input'], ['OUTPUT', 'output']] as const;
  for (const [marker, mode] of portMarkers) {
    for (const [, symbol] of netlist.symbols) {
      if (symbol._symbol?.name?.value !== marker) continue;
      const bus = parseBusProperties(symbol.text.find((field) => field.description === 'Ref')?.value || '', mode);
      if (signals.get(bus.name)) throw new Error(`Duplicate VHDL port name ${bus.name}`);
      signals.add(bus);
      portDeclarations.push(formatSignalDec(bus));
    }
  }

  if (portDeclarations.length) txt += `\tport(\t${portDeclarations.join(';\n\t\t')});\n`;
  txt += `end ${entity};\n`;
  txt += `\narchitecture structural of ${entity} is\n`;

  // Keep the input/output ordering used by existing structural exports.
  const pinModes: [BusProperties['type'], number[]][] = [
    ['input', [0]],
    ['output', [1, 2, 3, 11]],
    ['inout', [5]],
  ];
  for (const [, symbol] of netlist.symbols) {
    const name = componentName(symbol);
    const ref = symbol.text.find((field) => field.description === 'Ref')?.value || '';
    symbols.set(ref, name);
    const component = identifierKey(name);
    if (!name || name === 'INPUT' || name === 'OUTPUT' || components.has(component)) continue;

    const points = new updateSymbol(symbol).active_points();
    const pins = new Map<string, BusProperties>();
    const declarations: string[] = [];
    for (const [mode, electricalTypes] of pinModes) {
      for (const [, , pin] of points) {
        if (!electricalTypes.includes(pin.elec)) continue;
        if (pins.has(pin.number))
          throw new Error(`Duplicate pin number ${pin.number} on VHDL component ${name}`);
        const bus = parseBusProperties(pin.name, mode);
        pins.set(pin.number, bus);
        declarations.push(formatSignalDec(bus));
      }
    }
    components.set(component, pins);
    if (declarations.length) {
      txt += `\tcomponent ${identifier(name)}\n`;
      txt += `\t\tport(\t${declarations.join(';\n\t\t\t')});\n\tend component;\n`;
    }
  }

  const labelsByNet = new Map<string, string[]>();
  for (const [label, netId] of Object.entries(netlist.labels)) {
    const labels = labelsByNet.get(netId) ?? [];
    labels.push(label);
    labelsByNet.set(netId, labels);
  }
  const usedNames = new Set([
    ...Object.keys(netlist.labels).map((label) => identifierKey(parseBusProperties(label).name)),
    ...Array.from(symbols).filter(([, name]) => name === 'INPUT' || name === 'OUTPUT')
      .map(([ref]) => identifierKey(parseBusProperties(ref).name)),
  ]);

  for (const [netId, nodes] of Object.entries(netlist.nets)) {
    const physical = nodes.filter(({ a }) => a);
    if (!physical.length) continue;

    const inputs = new Set<string>();
    const outputs = new Set<string>();
    const pins: [string, string][] = [];
    let width = 0;
    const checkWidth = (bus: BusProperties, context: string) => {
      const size = busWidth(bus);
      if (width && width !== size)
        throw new Error(`Different bus sizes at ${context} (net ${netId}: ${width} and ${size})`);
      width = size;
    };
    const labels = labelsByNet.get(netId) ?? [];
    for (const label of labels) checkWidth(parseBusProperties(label), `label ${label}`);

    for (const { reference, pin } of physical) {
      if (!reference) continue;
      const name = symbols.get(reference);
      if (name === 'INPUT' || name === 'OUTPUT') {
        checkWidth(parseBusProperties(reference), reference);
        (name === 'INPUT' ? inputs : outputs).add(reference);
      } else if (name && pin) {
        const port = components.get(identifierKey(name))?.get(pin);
        if (port) {
          checkWidth(port, `${reference} pin ${pin} (${port.name})`);
          pins.push([reference, pin]);
        }
      }
    }

    if (inputs.size > 1)
      throw new Error(`Multiple input ports share net ${netId}: ${Array.from(inputs).join(', ')}`);
    const sourcePort = inputs.values().next().value ?? outputs.values().next().value;
    let label = sourcePort ?? labels[0];
    if (!label) {
      const base = `N${netId.padStart(2, '0')}`;
      let uniqueName = base;
      for (let suffix = 1; usedNames.has(identifierKey(uniqueName)); suffix++)
        uniqueName = `${base}_${suffix}`;
      usedNames.add(identifierKey(uniqueName));
      label = width > 1 ? `${uniqueName}(${width - 1}:0)` : uniqueName;
    }
    if (!sourcePort) signals.add(parseBusProperties(label));
    for (const target of outputs) {
      if (target === label) continue;
      const targetName = signalRef(parseBusProperties(target), width === 1);
      const sourceName = signalRef(parseBusProperties(label), width === 1);
      assignments.push(`\t${targetName} <= ${sourceName};\n`);
    }
    for (const [reference, pin] of pins) {
      const portMap = connections.get(reference) ?? new Map<string, string>();
      portMap.set(pin, label);
      connections.set(reference, portMap);
    }
  }

  signals.forEach((bus) => {
    if (bus.type === 'internal') txt += `\tsignal ${formatSignalDec(bus)};\n`;
  });

  txt += 'begin\n';
  txt += assignments.join('');
  for (const ref of Array.from(connections.keys()).sort()) {
    const name = symbols.get(ref)!;
    const ports = components.get(identifierKey(name))!;
    const portMap = connections.get(ref)!;
    let named = false;
    const associations = Array.from(ports, ([pin, port]) => {
      const label = portMap.get(pin);
      const formal = identifier(port.name);
      if (!label) {
        const actual = port.type === 'input' ? (port.is_bus ? "(others => 'U')" : "'U'") : 'open';
        return { formal, actual };
      }
      const bus = parseBusProperties(label);
      if (port.is_bus && !bus.is_range) {
        // A scalar net or a bit tap can bind to an element of a one-bit vector port.
        named = true;
        return { formal: `${formal}(${port.start})`, actual: signalRef(bus) };
      }
      return { formal, actual: signalRef(bus, !port.is_bus) };
    });
    const actuals = associations.map(({ formal, actual }) => named ? `${formal} => ${actual}` : actual);
    txt += `\t${identifier(ref)}: ${identifier(name)} port map (${actuals.join(', ')});\n`;
  }

  txt += 'end structural;\n';
  return txt;
}
