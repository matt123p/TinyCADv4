import { TSheet } from '../../components/svg/Sheet';
import React from 'react';
import { docDrawing } from '../undo/undo';
import { Panels } from '../dispatcher/AppDispatcher';
import { shallowEqual, useDispatch, useSelector } from 'react-redux';
import { activeSheet } from '../stores/docStoreReducer';
import { drcResultInActiveDrawing, projectDrcDrawing } from '../projectDrc';

const mapStateToProps = (state: docDrawing) => {
  const sheet = activeSheet(state.docStore.present);
  if (!sheet) return { visible: false } as const;
  const view = state.docStore.present.view;

  const heterogeneous = state.docStore.present.heterogeneous;
  const part =
    !state.docStore.present.editSymbol || heterogeneous
      ? 0
      : view.selected_sheet;
  const show_power =
    !state.docStore.present.editSymbol ||
    (view.selected_sheet !== 0 && !heterogeneous)
      ? false
      : true;

  const checked = state.altStore.panel === Panels.DrcPanel ? projectDrcDrawing(state) : undefined;
  const markers = state.altStore.panel === Panels.DrcPanel
    ? (checked?.drawing.drcTable ?? state.docStore.present.drawing.drcTable).filter((p) =>
        p.sheet === sheet.name && (checked ? drcResultInActiveDrawing(state, p) : !p.source?.fileId))
    : [];
  return {
    visible: true as const,
    sheet_name: sheet.name,
    items: view.hiddenItemIds?.length
      ? sheet.items.filter((item) => !view.hiddenItemIds.includes(item._id))
      : sheet.items,
    page_size: sheet.details.page_size,
    add: view.add,
    display_add: view.display_add,
    _selected_handle: view._selected_handle,
    _in_select_rect: view._in_select_rect,
    _select_rect_a: view._select_rect_a,
    _select_rect_b: view._select_rect_b,
    _selected_array: view._selected_array,
    hover_obj: view.hover_obj,
    hover_ids: view.hover_ids,
    hover_pins: view.hover_pins,
    hover_point: view.hover_point,
    cursor: view.cursor,
    paintingReferences: view.menu_command === 'reference_painter',
    details: sheet.details,
    options: sheet.options,
    markers,
    zoom: view.zoom,
    images: sheet.images,
    hatches: sheet.hatches,
    contextMenu:
      state.altStore.contextMenu && !state.altStore.contextMenu?.hidden,
    part: part,
    show_power: show_power,
    editingLibrary: !!state.docStore.present.editLibrary,
    heterogeneous: heterogeneous,
    showRulers: state.docStore.present.drawing.settings.showRulers,
    netlistTypes: state.docStore.present.drawing.netlistTypes,
    netTypeAssignments: state.docStore.present.drawing.netTypeAssignments,
  };
};

function SheetContainer() {
  const props = useSelector(mapStateToProps, shallowEqual);
  const dispatch = useDispatch();
  return props.visible ? <TSheet {...props} dispatch={dispatch} /> : null;
}

export default SheetContainer;
