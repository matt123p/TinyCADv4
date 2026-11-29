import type { Dispatch } from 'redux';
import { actionMenuSetRecentFileList } from '../state/dispatcher/AppDispatcher';
import type { CurrentFile } from '../state/stores/altStoreReducer';
import type { docDrawing } from '../state/undo/undo';

function key(state: docDrawing) {
  return (
    'tinycad.recentDrawings.' +
    JSON.stringify([process.env.TARGET_SYSTEM, state.altStore.user?.id])
  );
}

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
  getState: () => docDrawing,
) {
  dispatch(actionMenuSetRecentFileList(read(key(getState()))));
}

export function rememberBrowserDrawing(file: CurrentFile, remove = false) {
  return (dispatch: Dispatch, getState: () => docDrawing) => {
    if (typeof file.id !== 'string') return;
    const storageKey = key(getState());
    const files = read(storageKey).filter(({ id }) => id !== file.id);
    if (!remove)
      files.unshift({ name: file.name, id: file.id, folderId: file.folderId });
    const recent = files.slice(0, 10);
    try {
      localStorage.setItem(storageKey, JSON.stringify(recent));
    } catch {
      /* Keep the current list available when storage is disabled. */
    }
    dispatch(actionMenuSetRecentFileList(recent));
  };
}
