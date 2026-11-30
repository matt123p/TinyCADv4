import { openCurrentAppUrl } from '../../util/navigation';
import i18n from '../../i18n';

type Handoff = { file: File; handle: FileSystemFileHandle | null; expires: number };
const databaseName = 'tinycad.localFileWindows';
const lifetime = 5 * 60 * 1000;

async function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function openLocalFileWindow(file: File, handle: FileSystemFileHandle | null) {
  const ticket = crypto.randomUUID();
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('files', 'readwrite');
      const store = transaction.objectStore('files');
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const entry = cursor.result;
        if (!entry) return;
        if (entry.value.expires <= Date.now()) entry.delete();
        entry.continue();
      };
      store.put({ file, handle, expires: Date.now() + lifetime } satisfies Handoff, ticket);
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
  openCurrentAppUrl(new URLSearchParams({ 'local-file': ticket }));
}

export async function takeLocalFileWindow(ticket: string): Promise<Handoff> {
  const db = await database();
  try {
    const handoff = await new Promise<Handoff>((resolve, reject) => {
      const transaction = db.transaction('files', 'readwrite');
      const store = transaction.objectStore('files');
      const request = store.get(ticket);
      request.onsuccess = () => store.delete(ticket);
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
    if (!handoff || handoff.expires <= Date.now()) throw new Error(i18n.t('browserStorage.fileUnavailable'));
    return handoff;
  } finally { db.close(); }
}
