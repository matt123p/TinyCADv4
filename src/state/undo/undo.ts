import type { SchematicTabs } from '../schematicTabs';
import undoable from 'redux-undo';

import { StateWithHistory } from 'redux-undo';
import { activeSheet, docStore, DocStoreReducer } from '../stores/docStoreReducer';
import { AppActionTypes } from '../dispatcher/AppDispatcher';
import { MenuActionTypes } from '../actions/menuActions';
import { altStore } from '../stores/altStoreReducer';
import { SymbolActionTypes } from '../actions/symbolActions';
import { LibraryActionTypes } from '../actions/libraryActions';
import { DocActionTypes } from '../actions/docActions';
import { DialogActionTypes } from '../actions/dialogActions';

let lastEvent = new Date();
let needHistory = false;

export interface docDrawing {
  schematicTabs?: SchematicTabs;
  docStore: StateWithHistory<docStore>;
  altStore: altStore;
}

function isAnnotationEdit(action: AppActionTypes, state: docStore) {
  return action.type === DialogActionTypes.SetAnnotate ||
    (action.type === MenuActionTypes.MenuEditor && state.view.menu_command === 'reference_painter' &&
      (action.event_name === 'lbuttondown' || action.event_name === 'rbuttonup'));
}

const reduceWithHistory = undoable(DocStoreReducer, {
  filter: (
    action: AppActionTypes,
    currentState: docStore,
    previousHistory: StateWithHistory<docStore>,
  ) => {
    if (action.type === MenuActionTypes.MenuCommand &&
        (action.hierarchicalRefresh || action.hierarchicalReload)) return false;
    if (action.type === DialogActionTypes.SetDRC) return false;
    if (action.type === 'simulation/diagnostics' || action.type === 'simulation/panel') return false;
    const now = new Date();
    needHistory =
      needHistory ||
      currentState.drawing != previousHistory._latestUnfiltered?.drawing ||
      (action.type === SymbolActionTypes.SymbolEditSymbol &&
        currentState.editSymbol?.Attributes !== previousHistory._latestUnfiltered?.editSymbol?.Attributes);
    let undoCheckpoint = now.getTime() - lastEvent.getTime() > 500;
    if (isAnnotationEdit(action, currentState)) undoCheckpoint = true;
    if (action.type === MenuActionTypes.MenuSetStyle && action.style.image) undoCheckpoint = true;
    if (action.type.startsWith('simulation/') || action.type === MenuActionTypes.MenuCommand || action.type === DocActionTypes.ApplyAutoLayout || action.type === DocActionTypes.ApplyChatEdit || action.type === DocActionTypes.ApplyChatLibrary) {
      undoCheckpoint = true;
    }
    if (
      action.type === DocActionTypes.SetBomColumns ||
      action.type === DocActionTypes.SetBomColumnWidth ||
      action.type === SymbolActionTypes.SetPropertyFonts ||
      action.type === SymbolActionTypes.SymbolEditOutline ||
      action.type === SymbolActionTypes.SymbolEditSymbol ||
      action.type === SymbolActionTypes.ReplaceSymbol
    ) {
      undoCheckpoint = true;
    }
    if (action.type === LibraryActionTypes.SetPPP) {
      if (
        currentState.editSymbol !==
        previousHistory._latestUnfiltered?.editSymbol
      ) {
        needHistory = true;
      }
      undoCheckpoint = true;
    }
    if (!!currentState.view.add) {
      undoCheckpoint = false;
    }

    if (undoCheckpoint) {
      lastEvent = now;
    }

    const r = undoCheckpoint && needHistory;

    if (r) {
      needHistory = false;
    }

    return r;
  },
  ignoreInitialState: true,
});

export function DocStoreWithHistory(
  state: StateWithHistory<docStore> | undefined,
  action: AppActionTypes,
): StateWithHistory<docStore> {
  if (state && (isAnnotationEdit(action, state.present) ||
      action.type === DocActionTypes.SetBomColumns ||
      action.type === DocActionTypes.SetBomColumnWidth ||
      action.type === SymbolActionTypes.SetPropertyFonts ||
      (action.type === SymbolActionTypes.SymbolEditSymbol &&
        action.editSymbol.Attributes !== state.present.editSymbol?.Attributes) ||
      (action.type === MenuActionTypes.MenuSetStyle && action.style.image))) {
    state = { ...state, _latestUnfiltered: state.present };
  }
  if (
    state && action.type === DocActionTypes.ApplyAutoLayout && action.changes.length &&
    activeSheet(state.present) === action.source &&
    (!action.sourceDrawing || (state.present.drawing === action.sourceDrawing &&
      state.present.hierarchyRevision === action.hierarchyRevision)) &&
    !state.present.editSymbol && !state.present.editLibrary
  ) {
    // clearHistory omits the initial checkpoint. Layout always needs the exact
    // current sheet as its undo baseline, including immediately after opening.
    state = { ...state, _latestUnfiltered: state.present };
  }
  if (state && action.type === DocActionTypes.ApplyChatLibrary && state.present.drawing === action.source && state.present.editLibrary === action.sourceLibrary && state.present.editSymbol === action.sourceSymbol) {
    state = { ...state, _latestUnfiltered: state.present };
  }
  if (state && action.type === DocActionTypes.ApplyChatEdit && state.present.drawing === action.source && state.present.editSymbol === action.sourceSymbol) {
    state = { ...state, _latestUnfiltered: state.present };
  }
  if (state && action.type === 'simulation/catalog-model' && state.present.drawing === action.source &&
      action.source !== action.drawing && !state.present.editSymbol && !state.present.editLibrary) {
    state = { ...state, _latestUnfiltered: state.present };
  }
  return reduceWithHistory(state, action);
}
