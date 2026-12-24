import type { dsnDrawing } from '../model/dsnDrawing';
import { DocItemTypes, type dsnSymbol } from '../model/dsnItem';

type Placement = Pick<dsnSymbol, '_id' | 'text'>;
export const drawingReference = (part: Placement) => part.text.find((field) => field.description === 'Ref')?.value;

export function placedReferences(parts: Placement[]) {
  const counts = new Map<string, number>();
  for (const part of parts) {
    const key = drawingReference(part)?.trim().toLowerCase() ?? '';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const used = new Set(counts.keys());
  const references = new Map<number, string>();
  for (const part of parts) {
    const reference = drawingReference(part)?.trim();
    if (reference && !reference.includes('?') && counts.get(reference.toLowerCase()) === 1) {
      references.set(part._id, reference);
      continue;
    }
    const prefix = reference?.match(/^[A-Za-z]+/)?.[0] ?? 'Part';
    let alias = `${prefix}_ID${part._id}`;
    while (used.has(alias.toLowerCase())) alias += '_';
    used.add(alias.toLowerCase());
    references.set(part._id, alias);
  }
  return references;
}

export function drawingPlacements(drawing: dsnDrawing) {
  return drawing.sheets.flatMap(({ items }) =>
    items.filter((item): item is dsnSymbol => item.NodeName === DocItemTypes.Symbol));
}

export function matchPlacedReference<T extends Placement>(parts: T[], reference: string, aliases: Map<number, string>) {
  const key = reference.trim().toLowerCase();
  const byAlias = parts.filter((part) => aliases.get(part._id)?.toLowerCase() === key);
  if (byAlias.length || !key || key.includes('?')) return byAlias;
  return parts.filter((part) => drawingReference(part)?.trim().toLowerCase() === key);
}
