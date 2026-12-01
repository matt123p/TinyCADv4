import React, { useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { CloudProviderIcon } from './CloudProviderIcon';
import { Button, Menu, MenuTrigger, MenuPopover, MenuList, MenuItem, makeStyles, tokens } from '@fluentui/react-components';
import { githubInstallationUrl, providerName, remoteProviders, type RemoteProvider } from '../../io/cloud/cloudSession';
import { lastCloudProvider, storageConnectionChanged } from '../../io/cloud/cloudPreferences';
import { connectStorage, disconnectStorage, storageAccount } from '../../io/cloud/storageProvider';
import { connectGoogleDrive, disconnectGoogleDrive, connectedDrive, driveConnected } from '../../io/google/driveConnection';

const useStyles = makeStyles({
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    minWidth: 0,
    maxWidth: '100%',
  },
  icon: {
    color: tokens.colorBrandForeground1,
    flexShrink: 0,
    fontSize: '16px',
  },
  label: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
});

function subscribe(listener: () => void) {
  window.addEventListener(driveConnected, listener);
  window.addEventListener(storageConnectionChanged, listener);
  return () => {
    window.removeEventListener(driveConnected, listener);
    window.removeEventListener(storageConnectionChanged, listener);
  };
}

function accountFor(provider: RemoteProvider) {
  return provider === 'google' ? connectedDrive()?.account : storageAccount(provider);
}

function activeProvider() {
  const last = lastCloudProvider();
  return last && accountFor(last) ? last : remoteProviders.find(accountFor);
}

export function CloudAccountBadge({ location }: { location?: string }) {
  const styles = useStyles();
  const { t } = useTranslation();
  const [error, setError] = useState('');
  const provider = useSyncExternalStore(subscribe, () =>
    activeProvider(),
  );
  const account = useSyncExternalStore(subscribe, () => provider && accountFor(provider));
  const name = account?.name || account?.email;
  const label = provider ? (name ? `${providerName(provider)} · ${name}` : providerName(provider)) : t('cloudStorage.connections');
  const run = (task: () => Promise<unknown>) => {
    setError('');
    void task().catch(error => setError(String(error)));
  };
  return (
    <>
      <Menu>
        <MenuTrigger disableButtonEnhancement>
          <Button appearance="subtle" className={styles.badge} title={label}>
            {provider && <CloudProviderIcon provider={provider} className={styles.icon} />}
            <span className={styles.label}>{label}</span>
          </Button>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            {remoteProviders.map(next => <MenuItem key={next}
              icon={<CloudProviderIcon provider={next} />}
              onClick={() => run(() => next === 'google' ? connectGoogleDrive() : connectStorage(next))}>
              {t('cloudStorage.connect', { provider: providerName(next) })}
            </MenuItem>)}
            {provider === 'github' && <MenuItem onClick={() => {
              const popup = window.open('', '_blank');
              if (popup) { popup.opener = null; run(() => githubInstallationUrl().then(url => { popup.location.replace(url); }).catch(error => { popup.close(); throw error; })); }
            }}>{t('githubStorage.manageAccess')}</MenuItem>}
            {provider === 'google' && <MenuItem onClick={() => run(() => connectGoogleDrive(true))}>{t('cloudStorage.installDrive')}</MenuItem>}
            {provider && <MenuItem onClick={() => run(() => provider === 'google' ? disconnectGoogleDrive() : disconnectStorage(provider))}>
              {t('cloudStorage.disconnect', { provider: providerName(provider) })}
            </MenuItem>}
          </MenuList>
        </MenuPopover>
      </Menu>
      {error && <span role="alert" title={error}>{error}</span>}
    </>
  );
}
