import React, { useEffect, useRef, useState } from 'react';
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
} from '@fluentui/react-components';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import { withCloudActivity } from './cloudActivity';
import type { CurrentUser } from '../../state/stores/altStoreReducer';
import { showWorkspaceDialog } from '../workspace/browserWorkspace';
import { trackFeature } from '../analytics';

export type RemoteProvider = 'google' | 'onedrive' | 'dropbox';
export const remoteProviders: RemoteProvider[] = ['google', 'onedrive', 'dropbox'];

export function providerName(provider: RemoteProvider) {
  switch (provider) {
    case 'google': return i18n.t('browserStorage.googleDrive');
    case 'onedrive': return 'Microsoft OneDrive';
    case 'dropbox': return 'Dropbox';
  }
}

type CloudSession = { account: CurrentUser };
const backend = process.env.NODE_ENV === 'development'
  ? process.env.TINYCAD_CLOUD_API_DEV || window.location.origin
  : 'https://www.tinycad.net';
const api = process.env.TARGET_SYSTEM === 'web' ? new URL('/api/cloud-storage/', backend) : undefined;
const requests = new Map<RemoteProvider, Promise<CloudSession | undefined>>();
const usedProviders = new Set<RemoteProvider>();

function connectionError(provider: RemoteProvider) {
  return new Error(i18n.t('cloudStorage.connectionFailed', { provider: providerName(provider) }));
}

function cloudFetch(provider: RemoteProvider, path: string, options: RequestInit = {}, accountId?: string) {
  if (process.env.TARGET_SYSTEM !== 'web') throw connectionError(provider);
  const url = new URL(provider + '/' + path, api);
  if (url.origin !== api.origin || !url.pathname.startsWith(api.pathname))
    throw connectionError(provider);
  const headers = new Headers(options.headers);
  headers.set('X-TinyCAD-Cloud', '1');
  if (provider === 'dropbox' && accountId) headers.set('X-TinyCAD-Dropbox-Account', accountId);
  return fetch(url, { ...options, headers, credentials: 'include', redirect: 'error' });
}

export function cloudFileFetch(provider: RemoteProvider, path: string, options?: RequestInit, accountId?: string) {
  return withCloudActivity(async () => {
    if (provider === 'dropbox' && !accountId) throw connectionError(provider);
    const response = await cloudFetch(provider, 'files/' + path, options, accountId);
    if (response.ok && !usedProviders.has(provider)) {
      usedProviders.add(provider);
      trackFeature('cloud_provider_used', { cloud_provider: provider });
    }
    return response;
  });
}

export function googleFileFetch(url: string, options?: RequestInit) {
  const target = new URL(url);
  if (target.origin !== 'https://www.googleapis.com')
    throw new Error(i18n.t('browserStorage.driveInvalidResponse'));
  return cloudFileFetch('google', target.pathname.slice(1) + target.search, options);
}

export async function cloudSession(provider: RemoteProvider): Promise<CloudSession | undefined> {
  if (process.env.TARGET_SYSTEM !== 'web') return;
  const response = await cloudFetch(provider, 'session', { method: 'POST' });
  if (response.status === 401) return;
  if (!response.ok) throw connectionError(provider);
  return response.json();
}

export async function disconnectCloud(provider: RemoteProvider, accountId?: string) {
  if (provider === 'dropbox' && !accountId) return;
  const response = await cloudFetch(provider, 'disconnect', { method: 'POST' }, accountId);
  // A stale tab can forget its local workspace without revoking another tab's session.
  if (provider === 'dropbox' && response.status === 401) return;
  if (!response.ok && response.status !== 404) throw connectionError(provider);
}

async function signIn(provider: RemoteProvider, popup: Window, signal: AbortSignal) {
  const start = await cloudFetch(provider, provider === 'google' ? 'start?install=true' : 'start', {
    method: 'POST', signal,
  });
  if (!start.ok) throw connectionError(provider);
  const { url } = await start.json();
  popup.location.replace(url);
  // The provider can sever window.opener. A credentialed session check also
  // verifies that the browser accepted the backend's cookie.
  for (let attempts = 0; attempts < 150 && !signal.aborted; attempts++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (signal.aborted) return;
    const session = await cloudSession(provider);
    if (session) return session;
  }
  if (!signal.aborted) throw connectionError(provider);
}

export function useCloudSignIn(
  provider: RemoteProvider,
  finish: (session: CloudSession) => void | Promise<void>,
) {
  const attempt = useRef<AbortController>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => attempt.current?.abort(), []);

  function begin() {
    if (attempt.current) return;
    const popup = window.open('', '_blank', 'popup,width=530,height=700');
    if (!popup) {
      setError(connectionError(provider).message);
      return;
    }
    popup.opener = null;
    const controller = new AbortController();
    attempt.current = controller;
    controller.signal.addEventListener('abort', () => popup.close(), { once: true });
    setPending(true);
    setError('');
    void signIn(provider, popup, controller.signal).then(async (session) => {
      if (session && !controller.signal.aborted) await finish(session);
    }).catch(() => {
      if (!controller.signal.aborted) setError(connectionError(provider).message);
    }).finally(() => {
      popup.close();
      attempt.current = undefined;
      if (!controller.signal.aborted) setPending(false);
    });
  }

  return { begin, pending, error };
}

export function CloudConsent({ provider }: { provider: RemoteProvider }) {
  const { t } = useTranslation();
  const name = providerName(provider);
  return (
    <>
      <p>{t(provider === 'google' ? 'cloudStorage.googleAccess' : 'cloudStorage.appFolderAccess', { provider: name })}</p>
      <p>{t('cloudStorage.fileProcessing')}</p>
      <p>{t('cloudStorage.credentials', { provider: name })}</p>
      <p><a href="https://www.tinycad.net/Privacy" target="_blank" rel="noopener noreferrer">{t('cloudStorage.privacyPolicy')}</a></p>
      {provider === 'onedrive' && <p>
        {t('cloudStorage.reconnectNotice')}{' '}
        <a href="https://account.live.com/consent/Manage" target="_blank" rel="noopener noreferrer">{t('cloudStorage.manageMicrosoftPermissions')}</a>
      </p>}
    </>
  );
}

export function ConnectDialog({ provider, finish }: {
  provider: RemoteProvider;
  finish(session?: CloudSession): void;
}) {
  const { t } = useTranslation();
  const { begin, pending, error } = useCloudSignIn(provider, finish);
  return (
    <Dialog open onOpenChange={(_, { open }) => { if (!open) finish(); }}>
      <DialogSurface style={{ maxHeight: 'calc(100dvh - 48px)' }}>
        <DialogBody>
          <DialogTitle>{t('cloudStorage.connect', { provider: providerName(provider) })}</DialogTitle>
          <DialogContent style={{ overflowY: 'auto' }}>
            <CloudConsent provider={provider} />
            {error && <p role="alert">{error}</p>}
            {pending && <p role="status">{t('cloudStorage.waitForSignIn')}</p>}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => finish()}>{t('common.cancel')}</Button>
            <Button appearance="primary" disabled={pending} onClick={begin}>
              {t('cloudStorage.signIn')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

let connecting: RemoteProvider | undefined;

export async function selectOnlyProvider(provider: RemoteProvider, session?: CloudSession) {
  if (!session) return;
  const [{ disconnectGoogleDrive }, { disconnectStorage }] = await Promise.all([
    import('../google/driveConnection'), import('./storageProvider'),
  ]);
  for (const other of remoteProviders) {
    if (other === provider) continue;
    if (other === 'google') await disconnectGoogleDrive();
    else await disconnectStorage(other);
  }
  return session;
}

export function connectCloud(provider: RemoteProvider) {
  if (process.env.TARGET_SYSTEM !== 'web') return Promise.resolve(undefined);
  if (connecting && connecting !== provider) return Promise.reject(connectionError(provider));
  connecting = provider;
  const pending = requests.get(provider);
  if (pending) return pending;
  const request = cloudSession(provider).then((session) => {
    if (session) return session;
    return showWorkspaceDialog<CloudSession>((finish) => (
      <ConnectDialog provider={provider} finish={finish} />
    ));
  }).then(session => selectOnlyProvider(provider, session)).finally(() => {
    requests.delete(provider);
    connecting = undefined;
  });
  requests.set(provider, request);
  return request;
}
