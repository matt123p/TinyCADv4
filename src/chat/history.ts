import type { ChatMessage } from './types';

export interface SavedChat {
  id: string;
  messages: {
    role: 'user' | 'assistant';
    text: string;
    activityStarted?: number;
  }[];
}

const historyLimit = 20;

export function loadChatHistory(key: string): SavedChat[] | undefined {
  try {
    const history = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (!Array.isArray(history)) return [];
    return history.filter((chat) =>
      typeof chat?.id === 'string' &&
      Array.isArray(chat.messages) &&
      chat.messages[0]?.role === 'user' &&
      chat.messages.every((message: Partial<ChatMessage> | null) =>
        (message?.role === 'user' || message?.role === 'assistant') &&
        typeof message.text === 'string',
      ),
    );
  } catch {
    return undefined;
  }
}

export function saveChatHistory(
  key: string,
  history: SavedChat[],
  id: string,
  messages: ChatMessage[],
): SavedChat[] {
  // Persist the text transcript only. The live session owns tool data,
  // provider state, attachments and generated files.
  const chat: SavedChat = {
    id,
    messages: messages.flatMap(({ role, text, calls, activityStarted }) =>
      text && (role === 'user' || (role === 'assistant' && !calls?.length))
        ? [{ role, text, activityStarted }]
        : [],
    ),
  };
  const saved = loadChatHistory(key) ?? [];
  const known = new Set(saved.map((entry) => entry.id));
  const previous = [...saved, ...history.filter((entry) => !known.has(entry.id))];
  const next = [chat, ...previous.filter((entry) => entry.id !== id)].slice(0, historyLimit);
  try {
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Keep history available in the panel if storage is full or disabled.
  }
  return next;
}

export function previousPrompts(history: SavedChat[]): string[] {
  return history
    .flatMap(({ messages }) => messages.filter(({ role }) => role === 'user'))
    .sort((a, b) => (b.activityStarted ?? 0) - (a.activityStarted ?? 0))
    .map(({ text }) => text);
}
