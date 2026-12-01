import { useSyncExternalStore } from 'react';
import { connectedDrive, driveConnected } from '../google/driveConnection';
import { connectedStorage } from './storageProvider';
import { storageConnectionChanged } from './cloudPreferences';

export function cloudConnectionAvailable() {
  return process.env.TARGET_SYSTEM !== 'web' ||
    !!(connectedDrive() || connectedStorage('onedrive') || connectedStorage('dropbox') || connectedStorage('github'));
}

function subscribe(listener: () => void) {
  if (process.env.TARGET_SYSTEM !== 'web') return () => {};
  window.addEventListener(driveConnected, listener);
  window.addEventListener(storageConnectionChanged, listener);
  return () => {
    window.removeEventListener(driveConnected, listener);
    window.removeEventListener(storageConnectionChanged, listener);
  };
}

export function useCloudConnection() {
  return useSyncExternalStore(subscribe, cloudConnectionAvailable);
}
