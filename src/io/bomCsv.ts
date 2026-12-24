import {
  BomColumn, dsnBomEntry, bomCellValue, bomColumnLabels, bomGrandTotal, normalizeBomColumns,
} from '../model/dsnBomEntry';

function csvText(value: string): string {
  // Treat spreadsheet formula prefixes in symbol fields as literal text.
  const text = /^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function bomCsv(entries: dsnBomEntry[], selection?: readonly BomColumn[]): string {
  const columns = normalizeBomColumns(selection);
  const rows = entries.map((entry) => columns.map((column) => {
    const value = bomCellValue(entry, column);
    if (column === 'reference') return csvText(entry.References.join(','));
    return column === 'quantity' || column === 'unitCost' || column === 'totalCost'
      ? value : csvText(value);
  }).join(','));
  return [
    columns.map((column) => bomColumnLabels[column]).join(','),
    ...rows,
    bomGrandTotal(entries, columns).join(','),
  ].join('\r\n');
}
