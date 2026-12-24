export const BOM_ATTRIBUTE_NAMES = [
  'Vendor', 'SKU', 'Price', 'Web Link', 'Purchasing Notes', 'Manufacturer Part Number',
] as const;
export type BomAttributeName = (typeof BOM_ATTRIBUTE_NAMES)[number];

export function bomAttributeName(name: string): BomAttributeName | undefined {
  const lower = name.toLowerCase();
  return BOM_ATTRIBUTE_NAMES.find((attribute) => attribute.toLowerCase() === lower);
}

export interface dsnBomEntry {
  References: string[];
  Name: string;
  Quantity: number | null;
  Vendor: string;
  SKU: string;
  Price: string;
  TotalCost?: string;
  WebLink: string;
  PurchasingNotes: string;
  ManufacturerPartNumber: string;
}

export const bomColumnLabels = {
  reference: 'Reference',
  quantity: 'Quantity',
  name: 'Name',
  vendor: 'Vendor',
  sku: 'SKU',
  manufacturerPartNumber: 'Manufacturer Part Number',
  purchasingNotes: 'Purchasing Notes',
  unitCost: 'Unit Cost',
  webLink: 'Web Link',
  totalCost: 'Total Cost',
} as const;

export type BomColumn = keyof typeof bomColumnLabels;
export type BomColumnWidths = Partial<Record<BomColumn, number>>;
export type BomTableSource = { drawingId: string; columns: BomColumn[] };
export const defaultBomColumns = Object.keys(bomColumnLabels) as BomColumn[];

export function normalizeBomColumns(columns?: readonly string[]): BomColumn[] {
  const selected = [...new Set(columns)].filter((column): column is BomColumn =>
    Object.hasOwn(bomColumnLabels, column),
  );
  return selected.length ? selected : [...defaultBomColumns];
}

function bomLabel(value: string): string {
  return value.normalize('NFC').replace(/[\u200B\u2060\uFEFF]/gu, '').replace(/\s+/gu, ' ').trim();
}

export function bomCellValue(entry: dsnBomEntry, column: BomColumn): string {
  switch (column) {
    case 'reference': return entry.References.join(', ');
    case 'quantity': return entry.Quantity === null ? '' : String(entry.Quantity);
    case 'name': return bomLabel(entry.Name);
    case 'vendor': return bomLabel(entry.Vendor);
    case 'sku': return bomLabel(entry.SKU);
    case 'manufacturerPartNumber': return bomLabel(entry.ManufacturerPartNumber);
    case 'purchasingNotes': return entry.PurchasingNotes;
    case 'unitCost': return entry.Price;
    case 'webLink': return entry.WebLink;
    case 'totalCost': return totalBomPrice([entry]);
  }
}

export function bomGrandTotal(entries: dsnBomEntry[], columns: readonly BomColumn[], label = 'Grand Total') {
  const total = totalBomPrice(entries) || '0.00';
  if (columns.length === 1) return [`${label} ${total}`];
  const totalColumn = columns.includes('totalCost') ? columns.indexOf('totalCost') : columns.length - 1;
  const cells = Array<string>(columns.length).fill('');
  cells[totalColumn] = total;
  cells[totalColumn === 0 ? 1 : 0] = label;
  return cells;
}

export const minBomColumnWidth = 48;
export const maxBomColumnWidth = 2000;
export function validBomColumnWidth(width: number) {
  return Number.isInteger(width) && width >= minBomColumnWidth && width <= maxBomColumnWidth;
}

// Price values use a decimal point and may have a currency prefix.
export function parseBomPrice(price: string): string {
  const amount = /^[^\d+-]*?([+-]?\s*(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+))$/
    .exec(price.trim())?.[1];
  if (!amount) return '';

  const [whole, fraction = ''] = amount.replace(/[+,\s]/g, '').split('.');
  const negative = whole.startsWith('-');
  const integer = BigInt(whole.replace('-', '') || '0');
  const decimal = fraction.replace(/0+$/, '').padEnd(2, '0');
  const sign = negative && (integer !== BigInt(0) || /[1-9]/.test(decimal)) ? '-' : '';
  return `${sign}${integer}.${decimal}`;
}

export function totalBomPrice(entries: Pick<dsnBomEntry, 'Price' | 'Quantity' | 'TotalCost'>[]): string {
  const priced = entries.map(({ Price, Quantity, TotalCost }) => TotalCost === undefined
    ? { Price, Quantity } : { Price: TotalCost, Quantity: 1 })
    .filter(({ Price, Quantity }) => Price && Quantity !== null);
  if (priced.length === 0) return '';

  // Scale all prices to the same integer units before multiplying or adding.
  const scale = priced.reduce((precision, { Price }) =>
    Math.max(precision, Price.length - Price.indexOf('.') - 1), 2);
  const total = priced.reduce((sum, { Price, Quantity }) => {
    const [whole, fraction] = Price.split('.');
    return sum + BigInt(whole + fraction.padEnd(scale, '0')) * BigInt(Quantity);
  }, BigInt(0));
  const negative = total < BigInt(0);
  const digits = String(negative ? -total : total).padStart(scale + 1, '0');
  const fraction = digits.slice(-scale).replace(/0+$/, '').padEnd(2, '0');
  return `${negative ? '-' : ''}${digits.slice(0, -scale)}.${fraction}`;
}
