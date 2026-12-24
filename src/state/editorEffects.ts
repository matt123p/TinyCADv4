import type { AnyAction, Dispatch } from 'redux';

let editorDispatch: Dispatch | undefined;

export function registerEditorDispatch(dispatch: Dispatch) {
  editorDispatch = dispatch;
}

export function dispatchAfterEditorUpdate(action: AnyAction) {
  const dispatch = editorDispatch;
  if (dispatch) setTimeout(() => dispatch(action), 0);
}
