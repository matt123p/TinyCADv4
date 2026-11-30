import React, { useSyncExternalStore } from 'react';
import { CloudProviderIcon } from './CloudProviderIcon';
import { makeStyles, tokens } from '@fluentui/react-components';
import { providerName, remoteProviders, type RemoteProvider } from '../../io/cloud/cloudSession';
import { lastCloudProvider, storageConnectionChanged } from '../../io/cloud/cloudPreferences';
import { providerOf, storageAccount } from '../../io/cloud/storageProvider';
import { connectedDrive, driveConnected } from '../../io/google/driveConnection';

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
  const provider = useSyncExternalStore(subscribe, () =>
    location ? providerOf(location) ?? 'google' : activeProvider(),
  );
  const account = useSyncExternalStore(subscribe, () => provider && accountFor(provider));
  if (!provider) return null;
  const name = account?.name || account?.email;
  const label = name ? `${providerName(provider)} · ${name}` : providerName(provider);
  return (
    <span className={styles.badge} title={label}>
      <CloudProviderIcon provider={provider} className={styles.icon} />
      <span className={styles.label}>{label}</span>
    </span>
  );
}
