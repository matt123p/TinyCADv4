import type { ChatMessage } from './types';
import { projectRequest } from '../io/projects';

export interface SavedChat {
  id: string;
  messages: ChatMessage[];
  overview?: boolean;
}

export function loadChatHistory(key: string): SavedChat[] | undefined {
  try {
    const history = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (!Array.isArray(history)) return [];
    return history.filter((chat) =>
      typeof chat?.id === 'string' &&
      Array.isArray(chat.messages) &&
      chat.messages[0]?.role === 'user' &&
      chat.messages.every((message: Partial<ChatMessage> | null) =>
        (message?.role === 'tool' && !!message.call && !!message.result) ||
        ((message?.role === 'user' || message?.role === 'assistant') &&
          (typeof message.text === 'string' || !!message.calls?.length || !!message.reasoning)),
      ),
    );
  } catch {
    return undefined;
  }
}

export function chatTranscript(id: string, messages: ChatMessage[]): SavedChat {
  return {
    id,
    messages: messages.map((message) => ({
      ...message,
      status: message.status === 'working' ? 'stopped' : message.status,
      progress: message.progress?.slice(),
    })),
  };
}

export function saveProjectChatHistory(project: string, chat: SavedChat, importing = false) {
  return projectRequest({
    operation: 'save-chat-history', project, importing,
    data: new TextEncoder().encode(JSON.stringify(chat)),
  });
}

export async function loadProjectChatHistory(project: string, legacyKey: string) {
  const legacy = loadChatHistory(legacyKey) ?? [];
  for (const chat of [...legacy].reverse())
    await saveProjectChatHistory(project, chat, true);
  if (legacy.length) {
    try { localStorage.removeItem(legacyKey); } catch { /* Import is safe to repeat. */ }
  }
  return projectRequest({ operation: 'chat-history', project });
}

export function saveAppChatHistory(chat: SavedChat, importing = false) {
  return projectRequest({
    operation: 'save-app-chat-history', importing,
    data: new TextEncoder().encode(JSON.stringify(chat)),
  });
}

export async function loadAppChatHistory(legacyKey: string) {
  let stored: SavedChat[];
  try {
    stored = await loadLocalChatHistory(legacyKey);
  } catch {
    stored = loadChatHistory(legacyKey) ?? [];
  }
  for (const entry of stored) {
    const chat = entry.overview ? await loadLocalChatTranscript(legacyKey, entry.id) : entry;
    if (!chat) throw new Error('The previous desktop chat is unavailable.');
    await saveAppChatHistory(chat, true);
  }
  const imported = stored.filter(({ overview }) => overview);
  if (imported.length) {
    try {
      const db = await openLocalChatDatabase();
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction([localChatStore, localChatIndex], 'readwrite');
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
        for (const { id } of imported) {
          transaction.objectStore(localChatStore).delete([legacyKey, id]);
          transaction.objectStore(localChatIndex).delete([legacyKey, id]);
        }
      });
    } catch { /* The SQLite import already succeeded. Retrying it is safe. */ }
  }
  if (stored.length) {
    try { localStorage.removeItem(legacyKey); } catch { /* Import is safe to repeat. */ }
  }
  return projectRequest({ operation: 'app-chat-history' });
}

const localChatStore = 'chats';
const localChatIndex = 'overview';
let localDatabase: Promise<IDBDatabase>;
function openLocalChatDatabase() {
  return (localDatabase ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('tinycad.chat.history', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(localChatStore);
      request.result.createObjectStore(localChatIndex);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
}

export async function loadLocalChatHistory(key: string): Promise<SavedChat[]> {
  const db = await openLocalChatDatabase();
  const stored = await new Promise<SavedChat[]>((resolve, reject) => {
    const request = db.transaction(localChatIndex).objectStore(localChatIndex)
      .getAll(IDBKeyRange.bound([key], [key, []]));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const ids = new Set(stored.map(({ id }) => id));
  const legacy = (loadChatHistory(key) ?? []).filter(({ id }) => !ids.has(id));
  return [...stored, ...legacy].sort((a, b) =>
    (b.messages.findLast(({ role }) => role === 'user')?.activityStarted ?? 0) -
    (a.messages.findLast(({ role }) => role === 'user')?.activityStarted ?? 0));
}

export async function loadLocalChatTranscript(key: string, id: string): Promise<SavedChat | undefined> {
  const db = await openLocalChatDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction(localChatStore).objectStore(localChatStore).get([key, id]);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveLocalChatHistory(key: string, chat: SavedChat) {
  const db = await openLocalChatDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction([localChatStore, localChatIndex], 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.objectStore(localChatStore).put(chat, [key, chat.id]);
    transaction.objectStore(localChatIndex).put({
      id: chat.id, overview: true,
      messages: chat.messages.filter(({ role }) => role === 'user')
        .map(({ role, text, activityStarted }) => ({ role, text, activityStarted })),
    }, [key, chat.id]);
  });
}

export function previousPrompts(history: SavedChat[]): string[] {
  return history
    .flatMap(({ messages }) => messages.filter(({ role }) => role === 'user'))
    .sort((a, b) => (b.activityStarted ?? 0) - (a.activityStarted ?? 0))
    .flatMap(({ text }) => text ? [text] : []);
}
