import { ioXML } from '../io/ioXml';
import { tidyWires } from '../manipulators/sheetGeometry';
import { dsnDrawing, dsnSheet } from '../model/dsnDrawing';
import { XMLBuilder } from '../util/xmlbuilder';
import { applyLayoutChanges } from './applyLayout';
import { hasUnverifiedAttachments, layoutSymbolIds, nativeTopology } from './equivalence';
import { LayoutChange } from './types';

export type LayoutVerification =
  | { ok: true; sheet: dsnSheet }
  | { ok: false; reason: 'attachments' | 'electrical' | 'patch' | 'native' | 'identity' };

export function verifyNativeLayout(
  drawing: dsnDrawing,
  source: dsnSheet,
  changes: LayoutChange[],
  symbols?: dsnSheet['symbols'],
  lockLooseEnds = true,
): LayoutVerification {
  const sheetIndex = drawing.sheets.indexOf(source);
  if (sheetIndex < 0 || source.kind === 'simulation') return { ok: false, reason: 'patch' };
  if (hasUnverifiedAttachments(source)) return { ok: false, reason: 'attachments' };
  let id = 0;
  const proposal = applyLayoutChanges(drawing, source, changes, symbols, () => --id);
  if (!proposal) return { ok: false, reason: 'patch' };

  try {
    const topology = (sheet: dsnSheet) => nativeTopology(sheet, lockLooseEnds);
    if (topology(source) !== topology(proposal))
      return { ok: false, reason: 'electrical' };

    const xml = new ioXML();
    const reload = (document: dsnDrawing) => {
      const image = new XMLBuilder();
      // The native encoder assigns resource IDs to its input while writing.
      image.fromText(xml.to_dsn(structuredClone(document), true, true).tostring());
      return xml.from_dsn(image);
    };
    const original = reload(drawing);
    const proposed = reload({
      ...drawing,
      sheets: drawing.sheets.map((sheet, index) => index === sheetIndex ? proposal : sheet),
    });
    if (original.sheets.length !== proposed.sheets.length) return { ok: false, reason: 'native' };
    // The patch preserves symbol order. Match both reloads to the IDs from
    // the source snapshot, which the native file itself does not store.
    const sourceIds = layoutSymbolIds(source);
    const reloadedTopology = (sheet: dsnSheet) => nativeTopology(sheet, lockLooseEnds, sourceIds);
    for (const [index, sheet] of original.sheets.entries()) {
      const candidate = proposed.sheets[index];
      if (sheet.kind === 'simulation' || index !== sheetIndex) {
        // Compare untouched sheets using native XML, which omits allocated
        // item IDs and serializes hierarchy links as file references.
        const encode = (s: dsnSheet) => xml.to_dsn({ ...original, sheets: [s] }, true, true).tostring();
        // A simulation-only document is legal to write as a comparison image.
        if (encode(sheet) !== encode(candidate)) return { ok: false, reason: 'native' };
        continue;
      }
      if (reloadedTopology(sheet) !== reloadedTopology(candidate) ||
          reloadedTopology(tidyWires(sheet)) !== reloadedTopology(tidyWires(candidate)))
        return { ok: false, reason: 'native' };
    }
    return { ok: true, sheet: proposal };
  } catch (error) {
    return { ok: false, reason: error instanceof Error && error.message.startsWith('ambiguous-')
      ? 'identity' : 'native' };
  }
}
