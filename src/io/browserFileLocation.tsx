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

export function chooseBrowserFileLocation(title: string) {
  return showWorkspaceDialog<BrowserFileLocation>((finish) => (
    <Dialog open onOpenChange={(_, { open }) => { if (!open) finish(); }}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          <DialogContent>
            <Button onClick={() => finish('local')}>Local File</Button>{' '}
            <Button onClick={() => finish('drive')}>Google Drive</Button>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => finish()}>Cancel</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  ));
}
