import type { ChatMessage } from './types';
import { projectRequest } from '../io/projects';

export interface SavedChat {
  id: string;
  messages: ChatMessage[];
  overview?: boolean;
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
  // Save the visible conversation and provenance. Provider continuation
  // state and binary attachments belong to the live session.
  const attachments = (files: ChatMessage['attachments']) => files?.map(({ name, mime }) => ({ name, mime, data: '' }));
  return {
    id,
    messages: messages.map(({ role, text, calls, call, result, activityStarted,
      lastActivity, status, progress, reasoning, webSearches, usage, attachments: files }) => ({
      role, text, calls, call, activityStarted, lastActivity,
      status: status === 'working' ? 'stopped' : status, progress,
      reasoning, webSearches, usage, attachments: attachments(files),
      result: result && { data: result.data, error: result.error,
        attachments: attachments(result.attachments ?? result.images) },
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

export function saveChatHistory(key: string, history: SavedChat[], chat: SavedChat): SavedChat[] {
  const saved = loadChatHistory(key) ?? [];
  const known = new Set(saved.map((entry) => entry.id));
  const previous = [...saved, ...history.filter((entry) => !known.has(entry.id))];
  const next = [chat, ...previous.filter((entry) => entry.id !== chat.id)].slice(0, historyLimit);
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
    .flatMap(({ text }) => text ? [text] : []);
}
