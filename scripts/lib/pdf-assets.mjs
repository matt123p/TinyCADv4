import { cp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const manifest = require.resolve('pdfjs-dist/package.json');

// Parcel's optimizer can generate invalid private field references in the PDF.js
// worker. Ship the upstream module unchanged alongside its matching WASM files.
export async function packagePdfAssets(directory) {
  const source = path.dirname(manifest);
  const target = path.resolve(directory, 'pdfjs', require(manifest).version);
  await cp(path.join(source, 'wasm'), path.join(target, 'wasm'), { recursive: true });
  await cp(path.join(source, 'build/pdf.worker.min.mjs'), path.join(target, 'pdf.worker.min.mjs'));
}
