import { useTranslation } from 'react-i18next';
import React, { useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
} from '@fluentui/react-components';
import { showWorkspaceDialog } from '../workspace/browserWorkspace';
import type { GoogleUserManager } from './googleUserManager';

export const driveConnected = 'tinycad:drive-connected';
let manager: GoogleUserManager | undefined;
let pending: Promise<GoogleUserManager | undefined> | undefined;
const loadGoogleManager = process.env.TARGET_SYSTEM === 'web'
  ? () => import('./googleUserManager')
  : undefined;

export function driveAccountId() {
  return manager?.accountId;
}

export function connectedDrive() {
  return manager?.authorized ? manager : undefined;
}

function DriveSignIn({ finish }: { finish(manager?: GoogleUserManager): void }) {
  const { t } = useTranslation();
  const [drive, setDrive] = useState<GoogleUserManager>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void loadGoogleManager()
      .then(async ({ GoogleUserManager }) => {
        const client = manager ?? new GoogleUserManager();
        await client.prepareSignIn();
        if (active) setDrive(client);
      })
      .catch((error) => {
        if (active) setError(error instanceof Error ? error.message : String(error));
      });
    return () => { active = false; };
  }, []);

  return (
    <Dialog open onOpenChange={(_, { open }) => { if (!open && !busy) finish(); }}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{t('browserStorage.connectDrive')}</DialogTitle>
          <DialogContent>
            {error && <p role="alert">{error}</p>}
            {!drive && !error && <p role="status">{t('browserStorage.loadingSignIn')}</p>}
          </DialogContent>
          <DialogActions>
            <Button disabled={busy} onClick={() => finish()}>{t('common.cancel')}</Button>
            <Button
              appearance="primary"
              disabled={!drive || busy}
              onClick={() => {
                setBusy(true);
                setError('');
                void drive.signIn().then(() => finish(drive), (error) => {
                  setBusy(false);
                  setError(error instanceof Error ? error.message : String(error));
                });
              }}
            >
{t('browserStorage.signInGoogle')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

export function connectGoogleDrive() {
  if (!loadGoogleManager) return Promise.resolve(undefined);
  const connected = connectedDrive();
  if (connected) return Promise.resolve(connected);
  return (pending ??= showWorkspaceDialog<GoogleUserManager>((finish) => (
    <DriveSignIn finish={finish} />
  )).then((drive) => {
    if (drive) {
      manager = drive;
      window.dispatchEvent(new Event(driveConnected));
    }
    return drive;
  }).finally(() => { pending = undefined; }));
}
