import i18n from '../../i18n';

/** Only uncommitted edits and their base revision are retained; repositories are never cloned. */
export type GitHubEntry = { path: string; sha: string; mode: string; type: string; size?: number };
export type GitHubChange = {
  base?: GitHubEntry;
  data: Uint8Array | null;
  staged?: Uint8Array | null;
  token: string;
  stagedId?: string;
};
export type GitHubDraft = { revision?: string; head: string; tree: string; branch?: string; changes: Record<string, GitHubChange>; versions?: Record<string, { sha: string; token: string }> };
export interface GitHubDraftStore {
  read(key: string): Promise<GitHubDraft | undefined>;
  write(key: string, draft: GitHubDraft): Promise<void>;
}
let database: Promise<IDBDatabase>;
function db() {
  return database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('tinycad-github-drafts', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { database = undefined; reject(request.error); };
  });
}
export const githubDrafts: GitHubDraftStore = {
  async read(key) {
    const database = await db();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction('drafts', 'readonly');
      const request = transaction.objectStore('drafts').get(key);
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = transaction.onerror = () => reject(transaction.error);
    });
  },
  async write(key, draft) {
    const database = await db();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction('drafts', 'readwrite');
      const entries = transaction.objectStore('drafts');
      const current = entries.get(key);
      let conflict: Error;
      const revision = crypto.randomUUID();
      current.onsuccess = () => {
        if (current.result?.revision !== draft.revision) {
          conflict = new Error(i18n.t('githubStorage.localChanged'));
          transaction.abort();
          return;
        }
        entries.put({ ...draft, revision }, key);
      };
      transaction.oncomplete = () => { draft.revision = revision; resolve(); };
      transaction.onabort = transaction.onerror = () => reject(conflict ?? transaction.error);
    });
  },
};
