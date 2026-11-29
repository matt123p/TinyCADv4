import { useTranslation } from 'react-i18next';
import React from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
} from '@fluentui/react-components';
import { showWorkspaceDialog } from './workspace/browserWorkspace';

export type BrowserFileLocation = 'local' | 'drive';

export function chooseBrowserFileLocation(mode: 'open' | 'save') {
  return showWorkspaceDialog<BrowserFileLocation>((finish) => (
    <FileLocationDialog mode={mode} finish={finish} />
  ));
}

function FileLocationDialog({ mode, finish }: {
  mode: 'open' | 'save';
  finish(location?: BrowserFileLocation): void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open onOpenChange={(_, { open }) => { if (!open) finish(); }}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{mode === 'open' ? t('browserStorage.openFile') : t('browserStorage.saveFile')}</DialogTitle>
          <DialogContent>
            <Button onClick={() => finish('local')}>{t('browserStorage.localFile')}</Button>{' '}
            <Button onClick={() => finish('drive')}>{t('browserStorage.googleDrive')}</Button>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => finish()}>{t('common.cancel')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
