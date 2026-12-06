export const BOM_ATTRIBUTE_NAMES = ['Vendor', 'SKU', 'Price', 'Web Link'] as const;
export type BomAttributeName = (typeof BOM_ATTRIBUTE_NAMES)[number];

export function bomAttributeName(name: string): BomAttributeName | undefined {
  const lower = name.toLowerCase();
  return BOM_ATTRIBUTE_NAMES.find((attribute) => attribute.toLowerCase() === lower);
}

export interface dsnBomEntry {
  References: string[];
  Name: string;
  Quantity: number;
  Vendor: string;
  SKU: string;
  Price: string;
  WebLink: string;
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

export function totalBomPrice(entries: Pick<dsnBomEntry, 'Price' | 'Quantity'>[]): string {
  const priced = entries.filter(({ Price }) => Price);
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
