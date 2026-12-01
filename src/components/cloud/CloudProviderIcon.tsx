import React from 'react';
import {
  CloudRegular,
  DocumentRegular,
  FolderOpenRegular,
} from '@fluentui/react-icons';
import { providerName, type RemoteProvider } from '../../io/cloud/cloudSession';
import { providerOf } from '../../io/cloud/storageProvider';

import googleDriveLogo from 'url:./brand-images/google-drive.png';
import githubLogo from 'url:./brand-images/github.svg';
import dropboxLogo from 'url:./brand-images/dropbox.png';
const logos = { google: googleDriveLogo, dropbox: dropboxLogo, github: githubLogo };

export function CloudProviderIcon({ provider, className }: {
  provider: RemoteProvider;
  className?: string;
}) {
  if (provider === 'github') return <span className={className} aria-hidden="true" style={{ display: 'inline-block', width: 20, height: 20, flexShrink: 0, backgroundColor: 'currentColor', mask: `url(${githubLogo}) center / contain no-repeat`, WebkitMask: `url(${githubLogo}) center / contain no-repeat` }} />;
  return provider === 'onedrive'
    ? <CloudRegular className={className} aria-hidden="true" />
    : <img src={logos[provider]} className={className} alt="" aria-hidden="true"
        width="20" height="20" style={{ objectFit: 'contain', flexShrink: 0 }} />;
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
