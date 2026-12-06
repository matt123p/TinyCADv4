import { BOM_ATTRIBUTE_NAMES, bomAttributeName } from './dsnBomEntry';
import { TextDisplayMethod, tclibLibraryAttributes } from './tclib';

export const PCB_PACKAGE_ATTRIBUTE = 'Package';
export const SYMBOL_INFORMATION_NAMES = [...BOM_ATTRIBUTE_NAMES, PCB_PACKAGE_ATTRIBUTE] as const;
export type SymbolInformationName = (typeof SYMBOL_INFORMATION_NAMES)[number];
export type SymbolInformation = { name: SymbolInformationName; value: string };

export function matchesSymbolInformation(existing: string, name: SymbolInformationName): boolean {
  return existing === name || bomAttributeName(existing) === name;
}

export function setLibrarySymbolInformation(
  attributes: tclibLibraryAttributes[],
  information: readonly SymbolInformation[],
): tclibLibraryAttributes[] {
  const updated = [...attributes];
  for (const { name, value } of information) {
    const exact = updated.findIndex((attribute) => attribute.AttName === name);
    const index = exact >= 0 ? exact : updated.findIndex((attribute) =>
      matchesSymbolInformation(attribute.AttName, name),
    );
    if (index < 0) {
      updated.push({ AttName: name, AttValue: value, ShowAtt: TextDisplayMethod.HideValue });
    } else {
      updated[index] = { ...updated[index], AttValue: value };
    }
  }
  return updated;
}
