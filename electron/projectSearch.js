import { decodeProjectText } from '../shared/projectText.js';

const matchLimit = 50;
const entryLimit = 250;
const projectReadLimit = 32 * 1024 * 1024;

export async function searchProjectFiles(request, list, read) {
  const { query, relative = '', mode = 'content', caseSensitive = false, cursor } = request;
  if (typeof query !== 'string' || (mode === 'content' && !query.length) || query.length > 256 ||
      /[\r\n]/.test(query) || !['content', 'path'].includes(mode) ||
      typeof caseSensitive !== 'boolean')
    throw new Error('Invalid project search. Use a single line of literal text.');

  const resume = cursor?.path.slice(relative ? relative.length + 1 : 0).split('/') ?? [];
  const matches = [];
  const skipped = { nonText: 0, unreadable: 0 };
  const fold = caseSensitive ? (text) => text : (text) => text.toLowerCase();
  const needle = fold(query);
  let scanned = 0;
  let bytesRead = 0;

  async function* entries(folder, start) {
    let children;
    try {
      children = await list(folder);
    } catch (error) {
      if (folder === relative) throw error;
      skipped.unreadable++;
      return;
    }
    children.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const child of children) {
      if (start.length && child.name < start[0]) continue;
      const path = folder ? `${folder}/${child.name}` : child.name;
      const next = child.name === start[0] ? start.slice(1) : [];
      const kind = child.isDirectory() ? 'folder' : 'file';
      if (!next.length) yield { path, kind };
      if (kind === 'folder') yield* entries(path, next);
    }
  }

  const result = (nextCursor = null) => ({ matches, nextCursor, scanned, skipped });
  for await (const entry of entries(relative, resume)) {
    const { path, kind } = entry;
    const startLine = cursor?.path === path ? cursor.line : 1;
    if (scanned >= entryLimit || bytesRead >= projectReadLimit || matches.length >= matchLimit)
      return result({ path, line: startLine });
    scanned++;
    if (mode === 'path') {
      if (fold(path).includes(needle)) matches.push(entry);
      continue;
    }
    if (kind === 'folder') continue;
    let bytes;
    try {
      bytes = await read(path, projectReadLimit);
    } catch {
      skipped.unreadable++;
      continue;
    }
    bytesRead += bytes.length;
    let text;
    try {
      text = decodeProjectText(bytes);
    } catch {
      skipped.nonText++;
      continue;
    }
    let offset = 0;
    for (let line = 1; offset < text.length; line++) {
      const newline = text.indexOf('\n', offset);
      const end = newline < 0 ? text.length : newline;
      if (line >= startLine) {
        const value = text.slice(offset, end).replace(/\r$/, '');
        const column = fold(value).indexOf(needle);
        if (column !== -1) {
          const excerptStart = Math.max(0, column - 100);
          matches.push({ path, kind, line, text: value.slice(excerptStart, excerptStart + 400) });
          if (matches.length >= matchLimit && end + 1 < text.length)
            return result({ path, line: line + 1 });
        }
      }
      offset = end + 1;
    }
  }
  return result();
}
