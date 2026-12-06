import { dsnBomEntry, totalBomPrice } from '../model/dsnBomEntry';

function csvText(value: string): string {
  // Treat spreadsheet formula prefixes in symbol fields as literal text.
  const text = /^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function bomCsv(entries: dsnBomEntry[]): string {
  const rows = entries.map(({ References, Quantity, Name, Vendor, SKU, Price, WebLink }) =>
    [
      csvText(References.join(',')),
      Quantity,
      csvText(Name),
      csvText(Vendor),
      csvText(SKU),
      Price,
      csvText(WebLink),
      totalBomPrice([{ Price, Quantity }]),
    ].join(','),
  );
  const total = totalBomPrice(entries);
  if (total) rows.push(`Grand Total,,,,,,,${total}`);
  return ['Reference,Quantity,Name,Vendor,SKU,Price,Web Link,Total Price', ...rows].join('\r\n');
}
