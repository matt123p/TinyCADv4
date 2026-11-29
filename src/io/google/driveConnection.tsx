import { connectCloud, disconnectCloud } from '../cloud/cloudSession';
import type { GoogleUserManager } from './googleUserManager';

export const driveConnected = 'tinycad:drive-connected';
let manager: GoogleUserManager | undefined;
const loadGoogleManager = process.env.TARGET_SYSTEM === 'web'
  ? () => import('./googleUserManager')
  : undefined;

export function driveAccountId() {
  return manager?.accountId;
}

export function connectedDrive() {
  return manager;
}

export async function connectGoogleDrive(install = false) {
  if (!loadGoogleManager) return;
  const session = await connectCloud('google', install);
  if (!session) return;
  if (manager?.accountId !== session.account.id) {
    const { GoogleUserManager } = await loadGoogleManager();
    manager = new GoogleUserManager(session.account);
    window.dispatchEvent(new Event(driveConnected));
  }
  return manager;
}

export async function disconnectGoogleDrive() {
  await disconnectCloud('google');
  manager = undefined;
  window.dispatchEvent(new Event(driveConnected));
}
