import React from 'react';
import {
  BoxRegular,
  CloudRegular,
  DocumentRegular,
  FolderOpenRegular,
  TriangleRegular,
} from '@fluentui/react-icons';
import { providerName, type RemoteProvider } from '../../io/cloud/cloudSession';
import { providerOf } from '../../io/cloud/storageProvider';

const icons = {
  google: TriangleRegular,
  onedrive: CloudRegular,
  dropbox: BoxRegular,
};

export function CloudProviderIcon({ provider, className }: {
  provider: RemoteProvider;
  className?: string;
}) {
  const Icon = icons[provider];
  return <Icon className={className} aria-hidden="true" />;
}

export function RecentStorageIcon({ id, project = false }: {
  id: unknown;
  project?: boolean;
}) {
  if (process.env.TARGET_SYSTEM === 'web' && typeof id === 'string') {
    const provider = providerOf(id) ?? 'google';
    return (
      <span title={providerName(provider)} aria-hidden="true">
        <CloudProviderIcon provider={provider} />
      </span>
    );
  }
  return project ? <FolderOpenRegular aria-hidden="true" /> : <DocumentRegular aria-hidden="true" />;
}
