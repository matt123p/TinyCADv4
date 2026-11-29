import type { Dispatch } from 'redux';
import { actionMenuSetRecentFileList } from '../state/dispatcher/AppDispatcher';
import type { CurrentFile } from '../state/stores/altStoreReducer';
import { driveAccountId } from './google/driveConnection';

function key() {
  if (process.env.TARGET_SYSTEM === 'workspace') return 'tinycad.recentDrawings.["workspace","workspace"]';
  const account = driveAccountId();
  return account && 'tinycad.recentDrawings.' + JSON.stringify(['google', account]);
}

let localDrawings: CurrentFile[] = [];

function read(storageKey: string): CurrentFile[] {
  try {
    const files = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(files)
      ? files.filter(
          (file) =>
            typeof file?.id === 'string' && typeof file.name === 'string',
        )
      : [];
  } catch {
    return [];
  }
}

export function publishRecentBrowserDrawings(
  dispatch: Dispatch,
  handles?: FileSystemFileHandle[],
) {
  if (handles) localDrawings = handles.map((id) => ({ id, name: id.name }));
  const storageKey = key();
  dispatch(actionMenuSetRecentFileList([...localDrawings, ...(storageKey ? read(storageKey) : [])]));
}

export function rememberBrowserDrawing(file: CurrentFile, remove = false) {
  return (dispatch: Dispatch) => {
    if (typeof file.id !== 'string') return;
    const storageKey = key();
    if (!storageKey) return;
    const files = read(storageKey).filter(({ id }) => id !== file.id);
    if (!remove)
      files.unshift({ name: file.name, id: file.id, folderId: file.folderId });
    const recent = files.slice(0, 10);
    try {
      localStorage.setItem(storageKey, JSON.stringify(recent));
    } catch {
      /* Keep the current list available when storage is disabled. */
    }
    dispatch(actionMenuSetRecentFileList([...localDrawings, ...recent]));
  };
}
