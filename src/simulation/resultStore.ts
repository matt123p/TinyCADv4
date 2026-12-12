import { ResultData } from './contracts';
import type { dsnDrawing } from '../model/dsnDrawing';

// Numerical buffers deliberately live outside Redux and its undo snapshots.
// The scope travels with drawing edits and distinguishes files that share a saved ID.
export const resultScope = Symbol('resultScope');
const stores = new WeakMap<object, Map<string, ResultData>>();
let activeScope: object | undefined;
export const MAX_RUN_BYTES = 64 * 1024 * 1024;
export const MAX_RESULT_BYTES = 256 * 1024 * 1024;

export function resultBytes(data: ResultData): number {
  return (
    new TextEncoder().encode(data.log || '').byteLength +
    [data, ...(data.plots || [])].reduce(
      (total, plot) =>
        total +
        plot.vectors.reduce(
          (n, v) => n + (v.real.length + (v.imaginary?.length || 0)) * 8,
          0,
        ),
      0,
    )
  );
}

export function getResult(id: string, drawing?: dsnDrawing): ResultData | undefined {
  return stores.get(drawing ? drawing[resultScope] : activeScope)?.get(id);
}

export function putResult(id: string, data: ResultData, drawing: dsnDrawing): void {
  const scope = drawing[resultScope];
  const results = stores.get(scope) ?? new Map<string, ResultData>();
  const size = resultBytes(data);
  const total = [...results.entries()].reduce(
    (n, [key, value]) => n + (key === id ? 0 : resultBytes(value)),
    0,
  );
  if (size > MAX_RUN_BYTES || total + size > MAX_RESULT_BYTES) {
    throw new Error(
      'Result memory limit reached. Save a compact copy and reopen it to release session and Undo buffers.',
    );
  }
  results.set(id, data);
  stores.set(scope, results);
}

export function releaseResult(id: string, drawing: dsnDrawing): void {
  stores.get(drawing[resultScope])?.delete(id);
}

export function restoreResults(
  entries: [string, ResultData][],
  drawing: dsnDrawing,
): void {
  const ids = new Set<string>();
  let total = 0;
  for (const [id, data] of entries) {
    if (ids.has(id)) throw new Error('Duplicate saved run identity.');
    ids.add(id);
    const size = resultBytes(data);
    total += size;
    if (size > MAX_RUN_BYTES || total > MAX_RESULT_BYTES)
      throw new Error('Saved results exceed the document storage limit.');
  }
  if (entries.length) stores.set(drawing[resultScope], new Map(entries));
}

export function activateResultDocument(drawing: dsnDrawing): void {
  activeScope = drawing[resultScope];
}

export function vectorUnit(name: string): string {
  if (/\[(?:i|id|ic|ib|ie|ig|is)\]$/i.test(name)) return 'A';
  if (/\[p\]$/i.test(name)) return 'W';
  if (/impedance/i.test(name)) return 'Ohm';
  if (/transfer_function/i.test(name)) return 'V/V';
  if (/^(?:pole|zero)\(/i.test(name)) return 'rad/s';
  if (name === 'time') return 's';
  if (name === 'frequency') return 'Hz';
  if (/branch|^i\(|\[i\]$/.test(name)) return 'A';
  if (/onoise|inoise/.test(name)) return /total/.test(name) ? 'V RMS' : 'V/√Hz';
  return 'V';
}
