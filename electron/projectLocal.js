import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import ignore from 'ignore';
import { MAX_PROJECT_CHAT_BYTES, PROJECT_LOCAL_DIRECTORY } from '../shared/projectFiles.js';

function regularFile(filename) {
  const entry = fs.lstatSync(filename, { throwIfNoEntry: false });
  if (entry && (!entry.isFile() || entry.nlink !== 1))
    throw new Error('The project local storage requires regular files.');
  return entry;
}

function ignoreLocalDirectory(root) {
  const filename = path.join(root, '.gitignore');
  const entry = regularFile(filename);
  if (entry?.size > 256 * 1024)
    throw new Error('The project .gitignore is too large to update.');
  const patterns = entry ? fs.readFileSync(filename, 'utf8') : '';
  if (!ignore({ ignorecase: false }).add(patterns).ignores(PROJECT_LOCAL_DIRECTORY + '/'))
    fs.appendFileSync(filename, (patterns && !patterns.endsWith('\n') ? '\n' : '') +
      '/' + PROJECT_LOCAL_DIRECTORY + '/\n', { flag: 'a', mode: 0o644 });
}

function withDatabase(root, write, action) {
  const folder = path.join(root, PROJECT_LOCAL_DIRECTORY);
  if (fs.realpathSync.native(root) !== root)
    throw new Error('The project folder has moved.');
  const entry = fs.lstatSync(folder, { throwIfNoEntry: false });
  if (entry && (!entry.isDirectory() || fs.realpathSync.native(folder) !== folder))
    throw new Error('The project .tc folder must be a regular directory.');
  const filename = path.join(folder, 'project.sqlite');
  const exists = entry && regularFile(filename);
  if (!write && !exists) return;
  if (write) {
    ignoreLocalDirectory(root);
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  }
  return withLocalDatabase(filename, write, true, action);
}

function withLocalDatabase(filename, write, project, action) {
  if (!regularFile(filename) && !write) return;
  for (const suffix of ['-journal', '-wal', '-shm']) regularFile(filename + suffix);
  const db = new DatabaseSync(filename, { readOnly: !write });
  try {
    db.exec('PRAGMA busy_timeout = 2000');
    if (write && db.prepare('PRAGMA user_version').get().user_version === 0) db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS chats (
        id TEXT PRIMARY KEY, updated INTEGER NOT NULL, messages TEXT NOT NULL
      );
      ${project ? `
      CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS memories (
        id INTEGER PRIMARY KEY AUTOINCREMENT, note TEXT UNIQUE NOT NULL, updated INTEGER NOT NULL
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS memory_search USING fts5(note);` : ''}
      PRAGMA user_version = 1;
      COMMIT;
    `);
    return action(db);
  } finally {
    db.close();
  }
}

export function readProjectLocal(root, key) {
  const row = withDatabase(root, false, (db) =>
    db.prepare('SELECT value FROM state WHERE key = ?').get(key));
  return row ? JSON.parse(row.value) : null;
}

export function writeProjectLocal(root, key, value) {
  withDatabase(root, true, (db) => db.prepare(
    'INSERT INTO state VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, JSON.stringify(value)));
}


function readChatHistory(database, chatId) {
  if (chatId !== undefined) {
    if (typeof chatId !== 'string' || !chatId || chatId.length > 128)
      throw new Error('Invalid project chat ID.');
    return database(false, (db) => {
      const row = db.prepare('SELECT messages FROM chats WHERE id = ?').get(chatId);
      return row ? { id: chatId, messages: JSON.parse(row.messages) } : null;
    }) ?? null;
  }
  return database(false, (db) => db.prepare(`
    SELECT id, (SELECT json_group_array(json_object(
      'role', 'user', 'text', json_extract(value, '$.text'),
      'activityStarted', json_extract(value, '$.activityStarted')
    )) FROM json_each(messages) WHERE json_extract(value, '$.role') = 'user') AS prompts
    FROM chats ORDER BY updated DESC, rowid DESC
  `).all().map(({ id, prompts }) => ({ id, messages: JSON.parse(prompts), overview: true }))) ?? [];
}

function saveChat(database, data, importing) {
  if (!(data instanceof Uint8Array) || data.byteLength > MAX_PROJECT_CHAT_BYTES)
    throw new Error('Invalid or oversized project chat history.');
  let chat;
  try {
    chat = JSON.parse(Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8'));
  } catch {
    throw new Error('Invalid project chat history.');
  }
  if (typeof chat?.id !== 'string' || !chat.id || chat.id.length > 128 ||
      !Array.isArray(chat.messages) || chat.messages[0]?.role !== 'user' ||
      chat.messages.some((message) => !['user', 'assistant', 'tool'].includes(message?.role) ||
        (message.role === 'user' && typeof message.text !== 'string') ||
        (message.role === 'tool' && (!message.call || !message.result)) ||
        (message.activityStarted !== undefined && !Number.isSafeInteger(message.activityStarted))))
    throw new Error('Invalid project chat history.');
  const { id, messages } = chat;
  database(true, (db) => {
    const upsert = db.prepare(importing
      ? 'INSERT OR IGNORE INTO chats VALUES (?, ?, ?)'
      : 'INSERT INTO chats VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET updated = excluded.updated, messages = excluded.messages');
    db.exec('BEGIN IMMEDIATE');
    try {
      const updated = importing
        ? messages.reduce((latest, message) => Math.max(latest, message.activityStarted ?? 0), 0)
        : Date.now();
      upsert.run(id, updated, JSON.stringify(messages));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  });
  return null;
}

export function projectChatHistory(root, chatId) {
  return readChatHistory((write, action) => withDatabase(root, write, action), chatId);
}

export function saveProjectChat(root, data, importing) {
  return saveChat((write, action) => withDatabase(root, write, action), data, importing);
}

export function appChatHistory(directory, request) {
  const filename = path.join(directory, 'chat-history.sqlite');
  const database = (write, action) => {
    if (write) {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      if (!regularFile(filename)) {
        try {
          fs.closeSync(fs.openSync(filename, 'wx', 0o600));
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
      }
    }
    return withLocalDatabase(filename, write, false, action);
  };
  return request.operation === 'save-app-chat-history'
    ? saveChat(database, request.data, request.importing)
    : readChatHistory(database, request.operation === 'app-chat-transcript' ? request.chatId : undefined);
}

export function projectMemory(root, { operation, note, query = '', offset = 0, id }) {
  if (operation === 'chat-remember') {
    if (typeof note !== 'string' || !note.trim() || note.length > 2000)
      throw new Error('Provide a project memory of up to 2,000 characters.');
    return withDatabase(root, true, (db) => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const { id } = db.prepare(`
          INSERT INTO memories (note, updated) VALUES (?, ?)
          ON CONFLICT(note) DO UPDATE SET updated = excluded.updated RETURNING id
        `).get(note.trim(), Date.now());
        db.prepare('INSERT OR REPLACE INTO memory_search (rowid, note) VALUES (?, ?)').run(id, note.trim());
        db.exec('COMMIT');
        return { id };
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    });
  }
  if (operation === 'chat-forget' || operation === 'chat-clear-memories') {
    const clear = operation === 'chat-clear-memories';
    if (!clear && (!Number.isSafeInteger(id) || id < 1)) throw new Error('Invalid memory ID.');
    return withDatabase(root, true, (db) => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const { changes } = clear
          ? db.prepare('DELETE FROM memories').run()
          : db.prepare('DELETE FROM memories WHERE id = ?').run(id);
        if (clear) db.exec('DELETE FROM memory_search');
        else db.prepare('DELETE FROM memory_search WHERE rowid = ?').run(id);
        db.exec('COMMIT');
        return { removed: clear ? changes : changes > 0 };
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    });
  }
  if (typeof query !== 'string' || query.length > 256 || !Number.isSafeInteger(offset) || offset < 0)
    throw new Error('Invalid memory search.');
  const words = query.match(/[\p{L}\p{N}]+/gu)?.slice(0, 20);
  const pageSize = 8;
  const rows = withDatabase(root, false, (db) => words?.length
    ? db.prepare(`
      SELECT m.id, m.note FROM memory_search JOIN memories m ON m.id = memory_search.rowid
      WHERE memory_search MATCH ? ORDER BY rank, m.updated DESC, m.id DESC LIMIT ? OFFSET ?
    `).all(words.map((word) => '"' + word + '"*').join(' OR '), pageSize + 1, offset)
    : db.prepare('SELECT id, note FROM memories ORDER BY updated DESC, id DESC LIMIT ? OFFSET ?')
      .all(pageSize + 1, offset)) ?? [];
  return { memories: rows.slice(0, pageSize), ...(rows.length > pageSize ? { nextOffset: offset + pageSize } : {}) };
}
