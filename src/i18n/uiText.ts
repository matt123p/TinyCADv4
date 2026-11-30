import i18next from 'i18next';
import catalog from './uiCatalog.json';

const keys: Record<string, string> = catalog;
const patterns = Object.entries(keys)
  .filter(([text]) => text.includes('{{') && text.replace(/{{.*?}}/g, '').trim().length > 8)
  .map(([text, key]) => {
    const names: string[] = [];
    const expression = text.split(/({{\w+}})/g).map((part) => {
      if (/^{{\w+}}$/.test(part)) {
        names.push(part.slice(2, -2));
        return '([\\s\\S]*?)';
      }
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }).join('');
    return { key, text, names, expression: new RegExp('^' + expression + '$') };
  });

/** Translate presentation text without coupling shared modules to the browser.
 * Unknown provider diagnostics and user content remain verbatim.
 */
export function uiText(text: string, values: Record<string, unknown> = {}): string {
  if (!text) return text;
  const key = keys[text];
  if (i18next.isInitialized) {
    if (key) return String(i18next.t(key, { ...values, defaultValue: text }));
    // Core errors remain canonical for classification; translate them only when displayed.
    for (const pattern of patterns) {
      const match = pattern.expression.exec(text);
      if (match) return String(i18next.t(pattern.key, {
        ...Object.fromEntries(pattern.names.map((name, index) => [name, match[index + 1]])),
        defaultValue: text,
      }));
    }
  }
  return text.replace(/{{\s*(\w+)\s*}}/g, (match, name) =>
    values[name] === undefined ? match : String(values[name]),
  );
}
