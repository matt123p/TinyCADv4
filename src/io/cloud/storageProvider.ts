import { cloudSession, connectCloud, disconnectCloud, selectOnlyProvider } from './cloudSession';
import i18n from '../../i18n';
import { rememberCloudProvider, storageConnectionChanged } from './cloudPreferences';
import type { CurrentUser } from '../../state/stores/altStoreReducer';
import type { DriveWorkspace } from '../google/driveWorkspace';

export type AdditionalProvider = 'onedrive' | 'dropbox';
export type BrowserStorageProvider = 'google' | AdditionalProvider;
export const additionalProviders: AdditionalProvider[] = ['onedrive', 'dropbox'];
const stores = new Map<AdditionalProvider, { account: CurrentUser; storage: DriveWorkspace }>();
const revisions = new Map<AdditionalProvider, number>();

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

export const storageAccount = (provider: AdditionalProvider) => stores.get(provider)?.account;
export const storageAccountId = (provider: AdditionalProvider) => storageAccount(provider)?.id;
export const connectedStorage = (provider: AdditionalProvider) => stores.get(provider)?.storage;

export async function disconnectStorage(provider: AdditionalProvider) {
  if (process.env.TARGET_SYSTEM !== 'web') return;
  revisions.set(provider, (revisions.get(provider) ?? 0) + 1);
  await disconnectCloud(provider, storageAccountId(provider));
  stores.delete(provider);
  window.dispatchEvent(new Event(storageConnectionChanged));
}

async function setStorageAccount(provider: AdditionalProvider, account: CurrentUser, revision?: number) {
  const previous = stores.get(provider);
  if (revision !== revisions.get(provider)) return;
  if (!account) return previous?.storage;
  if (previous?.account.id === account.id) return previous.storage;
  const { OneDriveWorkspace, DropboxWorkspace } = await import('./remoteWorkspace');
  if (revision !== revisions.get(provider)) return;
  const current = stores.get(provider);
  if (current?.account.id === account.id) return current.storage;
  // Opening a path can reconnect implicitly. Never reinterpret it in another workspace.
  if (provider === 'dropbox' && (current || !account.id))
    throw new Error(i18n.t('cloudStorage.sessionExpired'));
  const storage = provider === 'onedrive'
    ? new OneDriveWorkspace(account.id)
    : new DropboxWorkspace(account.id);
  stores.set(provider, { account, storage });
  window.dispatchEvent(new Event(storageConnectionChanged));
  return storage;
}

export async function restoreStorage(provider: AdditionalProvider) {
  if (process.env.TARGET_SYSTEM !== 'web') return;
  const storage = connectedStorage(provider);
  if (storage) return storage;
  const revision = revisions.get(provider);
  return setStorageAccount(provider, (await selectOnlyProvider(provider, await cloudSession(provider)))?.account, revision);
}

export async function connectStorage(provider: AdditionalProvider) {
  if (process.env.TARGET_SYSTEM !== 'web') return;
  const revision = revisions.get(provider);
  const session = await connectCloud(provider);
  const storage = await setStorageAccount(provider, session?.account, revision);
  if (session && storage) rememberCloudProvider(provider);
  return session ? storage : undefined;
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
