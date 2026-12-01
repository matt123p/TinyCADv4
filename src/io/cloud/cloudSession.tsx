import React, { useState } from 'react';
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
} from '@fluentui/react-components';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import { withCloudActivity } from './cloudActivity';
import type { CurrentUser } from '../../state/stores/altStoreReducer';
import { showWorkspaceDialog } from '../workspace/browserWorkspace';

export type RemoteProvider = 'google' | 'onedrive' | 'dropbox' | 'github';
export const remoteProviders: RemoteProvider[] = ['google', 'onedrive', 'dropbox', 'github'];

export function providerName(provider: RemoteProvider) {
  switch (provider) {
    case 'google': return i18n.t('browserStorage.googleDrive');
    case 'onedrive': return 'Microsoft OneDrive';
    case 'dropbox': return 'Dropbox';
    case 'github': return 'GitHub';
  }
}

type CloudSession = { account: CurrentUser; installation: boolean };
const backend = process.env.NODE_ENV === 'development'
  ? process.env.TINYCAD_CLOUD_API_DEV || window.location.origin
  : 'https://www.tinycad.net';
const api = process.env.TARGET_SYSTEM === 'web' ? new URL('/api/cloud-storage/', backend) : undefined;
const requests = new Map<RemoteProvider, Promise<CloudSession | undefined>>();

function connectionError(provider: RemoteProvider) {
  return new Error(i18n.t('cloudStorage.connectionFailed', { provider: providerName(provider) }));
}

function cloudFetch(provider: RemoteProvider, path: string, options: RequestInit = {}) {
  if (process.env.TARGET_SYSTEM !== 'web') throw connectionError(provider);
  const url = new URL(provider + '/' + path, api);
  if (url.origin !== api.origin || !url.pathname.startsWith(api.pathname))
    throw connectionError(provider);
  const headers = new Headers(options.headers);
  headers.set('X-TinyCAD-Cloud', '1');
  return fetch(url, { ...options, headers, credentials: 'include', redirect: 'error' });
}

export function cloudFileFetch(provider: RemoteProvider, path: string, options?: RequestInit) {
  return withCloudActivity(() => cloudFetch(provider, 'files/' + path, options));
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

export async function disconnectCloud(provider: RemoteProvider) {
  const response = await cloudFetch(provider, 'disconnect', { method: 'POST' });
  if (!response.ok && response.status !== 404) throw connectionError(provider);
}

async function signIn(provider: RemoteProvider, popup: Window, install: boolean, signal: AbortSignal) {
  const start = await cloudFetch(provider, 'start' + (install ? '?install=true' : ''), {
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
    if (session && (!install || session.installation)) return session;
  }
  if (!signal.aborted) throw connectionError(provider);
}

export async function githubInstallationUrl() {
  const response = await cloudFetch('github', 'settings');
  if (!response.ok) throw connectionError('github');
  const { installUrl } = await response.json();
  if (!installUrl?.startsWith('https://github.com/apps/')) throw connectionError('github');
  return installUrl as string;
}

export function GitHubInstallationLink() {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string>();
  React.useEffect(() => {
    let active = true;
    void githubInstallationUrl().then(url => { if (active) setUrl(url); })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  return url ? <p><a href={url} target="_blank" rel="noopener noreferrer">{t('githubStorage.manageAccess')}</a></p> : null;
}

export function ConnectDialog({ provider, install, finish }: {
  provider: RemoteProvider;
  install: boolean;
  finish(session?: CloudSession): void;
}) {
  const { t } = useTranslation();
  const [pending, setPending] = useState<AbortController>();
  const [error, setError] = useState('');
  const cancel = () => {
    pending?.abort();
    finish();
  };
  return (
    <Dialog open onOpenChange={(_, { open }) => { if (!open) cancel(); }}>
      <DialogSurface style={{ maxHeight: 'calc(100dvh - 48px)' }}>
        <DialogBody>
          <DialogTitle>{t('cloudStorage.connect', { provider: providerName(provider) })}</DialogTitle>
          <DialogContent style={{ overflowY: 'auto' }}>
            <p>{t(provider === 'github' ? 'githubStorage.access' : provider === 'google' ? 'cloudStorage.googleAccess' : 'cloudStorage.appFolderAccess', { provider: providerName(provider) })}</p>
            <p>{t('cloudStorage.fileProcessing')}</p>
            {provider === 'github' && <p>{t('githubStorage.saveNotice')}</p>}
            {provider === 'github' && <GitHubInstallationLink />}
            <p>{t('cloudStorage.credentials', { provider: providerName(provider) })}</p>
            <p><a href="https://www.tinycad.net/Privacy" target="_blank" rel="noopener noreferrer">{t('cloudStorage.privacyPolicy')}</a></p>
            {provider === 'onedrive' && <p>
              {t('cloudStorage.reconnectNotice')}{' '}
              <a href="https://account.live.com/consent/Manage" target="_blank" rel="noopener noreferrer">{t('cloudStorage.manageMicrosoftPermissions')}</a>
            </p>}
            {error && <p role="alert">{error}</p>}
            {pending && <p role="status">{t('cloudStorage.waitForSignIn')}</p>}
          </DialogContent>
          <DialogActions>
            <Button onClick={cancel}>{t('common.cancel')}</Button>
            <Button appearance="primary" disabled={!!pending} onClick={() => {
              const popup = window.open('', '_blank', 'popup,width=530,height=700');
              if (!popup) {
                setError(connectionError(provider).message);
                return;
              }
              // The popup does not need access to the editor after navigation.
              popup.opener = null;
              const controller = new AbortController();
              setPending(controller);
              setError('');
              void signIn(provider, popup, install, controller.signal).then((session) => {
                if (session && !controller.signal.aborted) finish(session);
              }).catch(() => {
                if (!controller.signal.aborted) {
                  setError(connectionError(provider).message);
                  setPending(undefined);
                }
              }).finally(() => popup.close());
            }}>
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

export function connectCloud(provider: RemoteProvider, install = false) {
  if (process.env.TARGET_SYSTEM !== 'web') return Promise.resolve(undefined);
  if (connecting && connecting !== provider) return Promise.reject(connectionError(provider));
  connecting = provider;
  const pending = requests.get(provider);
  if (pending) return pending;
  const request = cloudSession(provider).then((session) => {
    if (session && (!install || session.installation)) return session;
    return showWorkspaceDialog<CloudSession>((finish) => (
      <ConnectDialog provider={provider} install={install} finish={finish} />
    ));
  }).then(session => selectOnlyProvider(provider, session)).finally(() => {
    requests.delete(provider);
    connecting = undefined;
  });
  requests.set(provider, request);
  return request;
}
