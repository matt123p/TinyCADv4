import { DocItem, DocItemTypes, dsnSymbol } from '../model/dsnItem';
import { updateSymbol } from './updateSymbol';

// The painter uses the library template, even if a placed reference was edited.
function template(symbol: dsnSymbol) {
  const ref = symbol._symbol.ref?.value;
  if (ref?.endsWith('?')) return ref;
  const placed = symbol.text.find(field => field.description === 'Ref')?.value;
  return placed?.replace(/(?:\d+|\?)$/, '?');
}

export function paintReference(
  items: DocItem[],
  symbol: dsnSymbol,
  start: number,
  clear: boolean,
): dsnSymbol {
  const field = symbol.text.find(entry => entry.description === 'Ref');
  const pattern = template(symbol);
  if (!field || !pattern?.endsWith('?')) return symbol;

  const definition = symbol._symbol;
  const interchangeable = !definition.heterogeneous && definition.parts > 1;
  let part = definition.heterogeneous ? symbol.part : 0;
  let value = pattern;
  if (!clear) {
    const prefix = pattern.slice(0, -1);
    let next = Math.max(1, start);
    let lastPackage = 0;
    let lastPart = -1;
    for (const other of items) {
      if (other.NodeName !== DocItemTypes.Symbol || other._id === symbol._id) continue;
      const ref = other.text.find(entry => entry.description === 'Ref')?.value;
      if (!ref || !ref.toLowerCase().startsWith(prefix.toLowerCase())) continue;
      const suffix = ref.slice(prefix.length);
      if (!/^\d+$/.test(suffix)) continue;
      const number = Number(suffix);
      next = Math.max(next, number + 1);

      // Different devices may share a prefix, but cannot share package units.
      if (interchangeable && number >= start && other._symbol.id === definition.id &&
          (number > lastPackage || (number === lastPackage && other.part > lastPart))) {
        lastPackage = number;
        lastPart = other.part;
      }
    }
    if (lastPart >= 0 && lastPart + 1 < definition.parts) {
      next = lastPackage;
      part = lastPart + 1;
    }
    value = prefix + next;
  }

  if (field.value === value && part === symbol.part) return symbol;
  const text = symbol.text.map(entry => entry === field ? { ...entry, value } : entry);
  return new updateSymbol({ ...symbol, text, part, _active_points: null }).post_construction();
}
