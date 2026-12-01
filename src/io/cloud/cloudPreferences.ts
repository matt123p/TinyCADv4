import type { RemoteProvider } from './cloudSession';

const lastProviderKey = 'tinycad.lastCloudProvider';
const projectKeyPrefix = 'tinycad.drive-project.';
let activeProvider: RemoteProvider | undefined;

export const storageConnectionChanged = 'tinycad:storage-connection-changed';

export function lastCloudProvider(): RemoteProvider | undefined {
  if (activeProvider) return activeProvider;
  try {
    const saved = localStorage.getItem(lastProviderKey);
    if (saved === 'google' || saved === 'onedrive' || saved === 'dropbox' || saved === 'github') return saved;
  } catch {
    // Browsers may disable local storage.
  }
}

export function rememberCloudProvider(provider: RemoteProvider) {
  if (lastCloudProvider() === provider) return;
  activeProvider = provider;
  try {
    localStorage.setItem(lastProviderKey, provider);
  } catch {
    // The active account is still available for this page.
  }
  window.dispatchEvent(new Event(storageConnectionChanged));
}

export function rememberedCloudProviders() {
  const providers = new Set<RemoteProvider>();
  const last = lastCloudProvider();
  if (last) providers.add(last);
  try {
    // Existing project histories are already stored per provider and account.
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key?.startsWith(projectKeyPrefix)) continue;
      const account = key.slice(projectKeyPrefix.length);
      providers.add(account.startsWith('onedrive:') ? 'onedrive'
        : account.startsWith('dropbox:') ? 'dropbox' : account.startsWith('github:') ? 'github' : 'google');
    }
  } catch {
    // Restore any provider already discovered above.
  }
  return providers;
}
