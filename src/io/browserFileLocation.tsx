import React from 'react';
import { CloudProviderIcon } from '../components/cloud/CloudProviderIcon';
import { useTranslation } from 'react-i18next';
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
} from '@fluentui/react-components';
import { providerName } from './cloud/cloudSession';
import { additionalProviders, type AdditionalProvider, type BrowserStorageProvider } from './cloud/storageProvider';
import { showWorkspaceDialog } from './workspace/browserWorkspace';

export type BrowserFileLocation = 'local' | 'drive' | AdditionalProvider;
export const fileProviders = ['drive', ...additionalProviders] as const;

export const fileProviderName = (location: Exclude<BrowserFileLocation, 'local'>) =>
  providerName(location === 'drive' ? 'google' : location);

function FileLocationDialog({ mode, finish }: {
  mode: 'open' | 'save' | 'project';
  finish(location?: BrowserFileLocation): void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open onOpenChange={(_, { open }) => { if (!open) finish(); }}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>
            {mode === 'project' ? t('browserStorage.openProject')
              : mode === 'open' ? t('browserStorage.openFile') : t('browserStorage.saveFile')}
          </DialogTitle>
          <DialogContent style={{ display: 'grid', gap: 8 }}>
            {mode !== 'project' && <Button onClick={() => finish('local')}>{t('browserStorage.localFile')}</Button>}
            {fileProviders.map((provider) => (
              <Button key={provider} icon={<CloudProviderIcon provider={provider === 'drive' ? 'google' : provider} />} title={fileProviderName(provider)} onClick={() => finish(provider)}>
                {fileProviderName(provider)}
              </Button>
            ))}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => finish()}>{t('common.cancel')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

export function chooseBrowserFileLocation(mode: 'open' | 'save' | 'project') {
  return showWorkspaceDialog<BrowserFileLocation>((finish) => (
    <FileLocationDialog mode={mode} finish={finish} />
  ));
}

export async function chooseProjectProvider(): Promise<BrowserStorageProvider | undefined> {
  const location = await chooseBrowserFileLocation('project');
  if (location === 'local') return;
  return location === 'drive' ? 'google' : location;
}
