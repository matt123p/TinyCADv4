import { connectCloud, disconnectCloud } from './cloudSession';
import type { DriveWorkspace } from '../google/driveWorkspace';

export type AdditionalProvider = 'onedrive' | 'dropbox';
export type BrowserStorageProvider = 'google' | AdditionalProvider;
export const additionalProviders: AdditionalProvider[] = ['onedrive', 'dropbox'];
const stores = new Map<AdditionalProvider, { account: string; storage: DriveWorkspace }>();

export const providerOf = (id?: unknown): AdditionalProvider | undefined => {
  if (typeof id !== 'string') return;
  return additionalProviders.find((provider) => id.startsWith(provider + ':/'));
};

export function providerPath(id: string, provider = providerOf(id)) {
  if (!provider || providerOf(id) !== provider) return id;
  const path = id.slice(provider.length + 1);
  return path.startsWith('/?id=') ? decodeURIComponent(path.slice(5)) : path;
}

export function storagePath(provider: AdditionalProvider, id: string) {
  return provider + ':' + (id.startsWith('/') ? id : '/?id=' + encodeURIComponent(id));
}

export const storageAccountId = (provider: AdditionalProvider) => stores.get(provider)?.account;

export async function disconnectStorage(provider: AdditionalProvider) {
  await disconnectCloud(provider);
  stores.delete(provider);
  window.dispatchEvent(new Event('tinycad:storage-connection-changed'));
}

export const connectedStorage = (provider: AdditionalProvider) => stores.get(provider)?.storage;

export async function connectStorage(provider: AdditionalProvider) {
  const session = await connectCloud(provider);
  if (!session) return;
  const previous = stores.get(provider);
  if (previous?.account === session.account.id) return previous.storage;
  const { OneDriveWorkspace, DropboxWorkspace } = await import('./remoteWorkspace');
  const storage = provider === 'onedrive'
    ? new OneDriveWorkspace(session.account.id)
    : new DropboxWorkspace(session.account.id);
  stores.set(provider, { account: session.account.id, storage });
  window.dispatchEvent(new Event('tinycad:storage-connection-changed'));
  return storage;
}

const pathFields = new Set(['id', 'folder', 'from', 'project', 'owner', 'filename', 'selection', 'containProject', 'folderId', 'fileId']);

export function storagePaths<T>(data: T, transform: (id: string) => string): T {
  if (Array.isArray(data)) return data.map((item) => storagePaths(item, transform)) as T;
  if (!data || typeof data !== 'object' || data instanceof Uint8Array) return data;
  return Object.fromEntries(Object.entries(data).map(([key, value]) =>
    [key, typeof value === 'string' && pathFields.has(key)
      ? transform(value)
      : storagePaths(value, transform)],
  )) as T;
}

export function requestProvider(request: object): AdditionalProvider | undefined {
  for (const [key, value] of Object.entries(request)) {
    if (pathFields.has(key)) {
      const provider = providerOf(value);
      if (provider) return provider;
    }
  }
}
