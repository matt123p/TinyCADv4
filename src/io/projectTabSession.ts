import { bomColumnLabels, BomTableSource } from '../model/dsnBomEntry';
import { projectRequest } from './projects';

type LinkedDrawing = { id: string; name: string; rootId: string; entryId: string; folderId?: string };

export type ProjectTabLocation =
  | { kind: 'schematic'; location: LinkedDrawing }
  | { kind: 'drawing'; id: string; folder: string; name: string }
  | { kind: 'board'; rootId: string; boardId: string }
  | { kind: 'file'; id: string; folder: string; path?: string; ancestors?: readonly string[]; bomSource?: BomTableSource };

export interface ProjectTabSession {
  tabs: ProjectTabLocation[];
  active?: number;
  pinned?: number[];
  preview?: number;
}

export interface ProjectTabRestore {
  root: string;
  session: ProjectTabSession;
}

const sessionPrefix = 'tinycad.projectTabs.';
const maxSessions = 50;
// Count UTF-16 bytes for keys and values, leaving room for other preferences.
const maxSessionBytes = 256 * 1024;
const sessionKey = (root: string, account: string) => sessionPrefix + JSON.stringify([account, root]);
const storageBytes = (key: string, value: string) => (key.length + value.length) * 2;

function parseStoredSession(value: string) {
  try {
    return JSON.parse(value);
  } catch {
    // Treat a malformed preference as missing.
  }
}

function saveSession(key: string, session: ProjectTabSession) {
  const value = JSON.stringify({ lastUsed: Date.now(), session });
  const bytes = storageBytes(key, value);
  if (bytes > maxSessionBytes) {
    localStorage.removeItem(key);
    return;
  }

  // Collect keys before removing anything because Storage indices can change.
  const older = [];
  let totalBytes = bytes;
  for (let index = 0; index < localStorage.length; index++) {
    const otherKey = localStorage.key(index);
    if (!otherKey?.startsWith(sessionPrefix) || otherKey === key) continue;
    const stored = localStorage.getItem(otherKey);
    if (stored === null) continue;
    const data = parseStoredSession(stored);
    const lastUsed = Number.isFinite(data?.lastUsed) ? data.lastUsed : 0;
    const bytes = storageBytes(otherKey, stored);
    older.push({ key: otherKey, lastUsed, bytes });
    totalBytes += bytes;
  }
  older.sort((first, second) => first.lastUsed - second.lastUsed);
  while (older.length >= maxSessions || totalBytes > maxSessionBytes) {
    const entry = older.shift();
    localStorage.removeItem(entry.key);
    totalBytes -= entry.bytes;
  }

  // Other features can consume the remaining quota. Reclaim only tab sessions.
  for (;;) {
    try {
      localStorage.setItem(key, value);
      return;
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'QuotaExceededError' || !older.length) throw error;
      localStorage.removeItem(older.shift().key);
    }
  }
}

function validLocation(tab: ProjectTabLocation): boolean {
  if (tab?.kind === 'schematic') return typeof tab.location?.rootId === 'string' &&
    typeof tab.location.id === 'string' && typeof tab.location.entryId === 'string' &&
    typeof tab.location.name === 'string';
  if (tab?.kind === 'drawing') return typeof tab.id === 'string' &&
    typeof tab.folder === 'string' && typeof tab.name === 'string';
  if (tab?.kind === 'board') return typeof tab.rootId === 'string' && typeof tab.boardId === 'string';
  return tab?.kind === 'file' && typeof tab.id === 'string' && typeof tab.folder === 'string' &&
    (tab.path === undefined || typeof tab.path === 'string') &&
    (tab.bomSource === undefined || typeof tab.bomSource?.drawingId === 'string' &&
      Array.isArray(tab.bomSource.columns) && tab.bomSource.columns.every((column) => Object.hasOwn(bomColumnLabels, column))) &&
    (tab.ancestors === undefined || Array.isArray(tab.ancestors) && tab.ancestors.every((id) => typeof id === 'string'));
}

function parseProjectTabSession(data: ProjectTabSession): ProjectTabSession | undefined {
  if (!Array.isArray(data?.tabs)) return;
  const tabs: ProjectTabLocation[] = [];
  let active: number;
  let preview: number;
  const pinned: number[] = [];
  const pinnedIndices = new Set(Array.isArray(data.pinned) ? data.pinned : []);
  for (const [index, tab] of data.tabs.entries()) {
    if (!validLocation(tab)) continue;
    if (index === data.active) active = tabs.length;
    if (pinnedIndices.has(index)) pinned.push(tabs.length);
    else if (index === data.preview) preview = tabs.length;
    tabs.push(tab);
  }
  return {
    tabs, active,
    ...(pinned.length ? { pinned } : {}),
    ...(preview !== undefined ? { preview } : {}),
  };
}

export function readProjectTabSession(root: string, account: string): ProjectTabSession | undefined {
  try {
    const key = sessionKey(root, account);
    const stored = parseStoredSession(localStorage.getItem(key));
    const session = parseProjectTabSession(stored?.session ?? stored);
    if (!session) return;
    try {
      saveSession(key, session);
    } catch {
      // Restore the session even when its recency could not be saved.
    }
    return session;
  } catch {
    // An unavailable preference does not prevent opening a project.
  }
}

export function writeProjectTabSession(root: string, account: string, session: ProjectTabSession) {
  try {
    const key = sessionKey(root, account);
    const stored = parseStoredSession(localStorage.getItem(key));
    if (JSON.stringify(stored?.session) === JSON.stringify(session)) return;
    saveSession(key, session);
  } catch {
    // Tabs remain usable without local preferences.
  }
}

export async function restoreProjectTabSession(root: string, account: string) {
  if (process.env.TARGET_SYSTEM === 'web') return readProjectTabSession(root, account);
  try {
    const saved = await projectRequest({ operation: 'project-local-preference', project: root, key: 'tabs' });
    const session = parseProjectTabSession(saved as ProjectTabSession);
    if (session) return session;
    const legacy = readProjectTabSession(root, account);
    if (legacy) {
      await saveProjectTabSession(root, account, legacy);
      localStorage.removeItem(sessionKey(root, account));
    }
    return legacy;
  } catch {
    return readProjectTabSession(root, account);
  }
}

export async function saveProjectTabSession(root: string, account: string, session: ProjectTabSession) {
  if (process.env.TARGET_SYSTEM === 'web') {
    writeProjectTabSession(root, account, session);
    return;
  }
  await projectRequest({ operation: 'project-local-preference', project: root, key: 'tabs', value: session });
}
