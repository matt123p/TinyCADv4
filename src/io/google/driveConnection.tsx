import { cloudSession, connectCloud, disconnectCloud, selectOnlyProvider } from '../cloud/cloudSession';
import { rememberCloudProvider } from '../cloud/cloudPreferences';
import type { CurrentUser } from '../../state/stores/altStoreReducer';
import type { GoogleUserManager } from './googleUserManager';

export const driveConnected = 'tinycad:drive-connected';
let manager: GoogleUserManager | undefined;
let connectionRevision = 0;
const loadGoogleManager = process.env.TARGET_SYSTEM === 'web'
  ? () => import('./googleUserManager')
  : undefined;

export function driveAccountId() {
  return manager?.accountId;
}

export function connectedDrive() {
  return manager;
}

async function setDriveAccount(account: CurrentUser, revision: number) {
  if (!account || revision !== connectionRevision) return manager;
  if (manager?.accountId !== account.id) {
    const { GoogleUserManager } = await loadGoogleManager();
    if (revision !== connectionRevision || manager?.accountId === account.id) return manager;
    manager = new GoogleUserManager(account);
    window.dispatchEvent(new Event(driveConnected));
  }
  return manager;
}

export async function restoreGoogleDrive() {
  if (!loadGoogleManager || manager) return manager;
  const revision = connectionRevision;
  return setDriveAccount((await selectOnlyProvider('google', await cloudSession('google')))?.account, revision);
}

export async function connectGoogleDrive(install = false) {
  if (!loadGoogleManager) return;
  const revision = connectionRevision;
  const session = await connectCloud('google', install);
  const drive = await setDriveAccount(session?.account, revision);
  if (session && drive) rememberCloudProvider('google');
  return session ? drive : undefined;
}

export async function disconnectGoogleDrive() {
  if (!loadGoogleManager) return;
  connectionRevision++;
  await disconnectCloud('google');
  manager = undefined;
  window.dispatchEvent(new Event(driveConnected));
}
