import type { Middleware } from 'redux';
import { trackFeature } from '../io/analytics';
import { DocItemTypes } from '../model/dsnItem';
import { DocActionTypes } from './actions/docActions';
import { LibraryActionTypes } from './actions/libraryActions';
import { MenuActionTypes } from './actions/menuActions';
import { TextActionTypes } from './actions/menuText';
import { SymbolActionTypes } from './actions/symbolActions';
import { activeSheet } from './stores/docStoreReducer';
import type { docDrawing } from './undo/undo';

const drawingActions = new Set<string>([
  MenuActionTypes.MenuEditor,
  MenuActionTypes.MenuCommand,
  MenuActionTypes.MenuCommandWithDefault,
  MenuActionTypes.MenuPaste,
  MenuActionTypes.MenuCut,
  MenuActionTypes.MenuSetStyle,
  LibraryActionTypes.SelectLibrarySymbol,
  DocActionTypes.AddImage,
  DocActionTypes.ApplyAutoLayout,
  SymbolActionTypes.SetSymbolName,
  SymbolActionTypes.SetSymbolValue,
  SymbolActionTypes.SetSymbolSpiceProperty,
  SymbolActionTypes.ReplaceSymbol,
  ...Object.values(TextActionTypes),
]);

export const drawingAnalytics: Middleware<{}, docDrawing> = ({ getState }) => {
  if (process.env.TARGET_SYSTEM !== 'web') return (next) => next;

  let started = false;
  return (next) => (action) => {
    if (
      started ||
      !drawingActions.has(action.type) ||
      action.hierarchicalRefresh ||
      action.hierarchicalReload ||
      action.beginPlacement ||
      action.event_name === 'mousemove'
    ) return next(action);

    const previous = getState().docStore.present;
    const result = next(action);
    const current = getState().docStore.present;
    const add = previous.view.add;

    // Starting a wire on an existing wire can temporarily split it.
    if (action.event_name === 'lbuttondown' && add && current.view.add)
      return result;
    if (action.event_name === 'rbuttondown' && add?.NodeName === DocItemTypes.Wire) {
      const [start, ...points] = add.d_points;
      if (
        previous.view.menu_command === 'add_wire_point_to_point' ||
        (previous.view.wireMode && previous.view.wireMode !== '90') ||
        !points.some(([x, y]) => x !== start[0] || y !== start[1])
      ) return result;
    }

    const before = activeSheet(previous)?.items;
    const after = activeSheet(current)?.items;
    if (
      before && after && before !== after &&
      (before.length !== after.length || before.some((item, index) => item !== after[index]))
    ) {
      started = true;
      trackFeature('drawing_started');
    }
    return result;
  };
};
