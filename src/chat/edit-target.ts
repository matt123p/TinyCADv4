import type { Store } from 'redux';
import { blank } from '../io/ioXml';
import { projectRequest } from '../io/projects';
import { projectFilesChanged } from '../io/projectStorage';
import { actionSetDocument } from '../state/dispatcher/AppDispatcher';
import { activeSchematicTabKey, openSchematicTabs, schematicFileTabKey } from '../state/schematicTabs';
import type { docDrawing } from '../state/undo/undo';
import { projectRelativePath } from '../../shared/projectFiles';
import { isDrawingFile } from '../../shared/drawingFiles';
import { chatEditingTarget } from './project-context';

export type ChatTarget = ReturnType<typeof chatEditingTarget>;

export function chatTargetStore(
  store: Store<docDrawing>,
  scope: () => { target: ChatTarget; project?: { root: { id: string } } },
) {
  function selected() {
    const state = store.getState();
    const { target, project } = scope();
    if (!target) throw new Error('Open or create a schematic to select an editing target.');
    if (target.kind === 'schematic') {
      const withOriginalSheet = (editor: docDrawing) => {
        if (!target.sheetId) return editor;
        const current = editor.docStore.present;
        const sheet = current.drawing.sheets.findIndex(({ id }) => id === target.sheetId);
        if (sheet < 0 || sheet === current.view.selected_sheet) return editor;
        return { ...editor, docStore: { ...editor.docStore,
          present: { ...current, view: { ...current.view, selected_sheet: sheet } } } };
      };
      if (project && state.schematicTabs?.projectRoot !== project.root.id)
        throw new Error('The original project is closed.');
      if (project && !state.schematicTabs.order.includes(target.key)) {
        const matches = openSchematicTabs(state).filter(({ tab }) =>
          tab.history.present.drawing.documentId === target.id);
        if (matches.length === 1) target.key = matches[0].key;
      }
      if (activeSchematicTabKey(state) === target.key &&
          state.docStore.present.drawing.documentId === target.id) return withOriginalSheet(state);
      const tab = state.schematicTabs?.inactive[target.key];
      if (tab?.history.present.drawing.documentId === target.id)
        return withOriginalSheet({ ...state, docStore: tab.history,
          altStore: { ...state.altStore, file: tab.file, savedVersion: tab.savedVersion } });
      throw new Error('The target schematic is closed. Open it with open_project_design.');
    }
    const live = chatEditingTarget(state);
    if (live?.kind === 'library' && live.key === target.key && live.name === target.name && live.symbol === target.symbol)
      return state;
    throw new Error('The target library symbol is closed.');
  }
  return {
    getState: selected,
    dispatch(action: any) {
      selected();
      const { target, project } = scope();
      if (target.kind === 'schematic' && project)
        return store.dispatch({ type: 'schematic-tabs/chat-edit', key: target.key,
          documentId: target.id, project: project.root.id, action });
      const result = store.dispatch(action);
      if (target.kind === 'library') {
        const updated = chatEditingTarget(store.getState());
        if (updated?.kind === 'library' && updated.key === target.key && updated.name === target.name)
          target.symbol = updated.symbol;
      }
      return result;
    },
  };
}

export async function selectProjectDesign(
  store: Store<docDrawing>, project: string, relative: string, create: boolean, signal: AbortSignal,
): Promise<ChatTarget> {
  const path = projectRelativePath(relative);
  const name = path.split('/').at(-1);
  if (!isDrawingFile(name)) throw new Error('Use a .dsn or .dzn schematic filename.');
  const { decodeDrawing, encodeDrawing } = await import('../io/dsnCodec');
  signal.throwIfAborted();
  const state = store.getState();
  if (state.schematicTabs?.projectRoot !== project) throw new Error('The original project is closed.');
  const initial = create ? blank() : undefined;
  const bytes = initial && await encodeDrawing(initial, /\.dzn$/i.test(name) ? 'zip-v1' : 'xml');
  signal.throwIfAborted();
  const file = initial
    ? await projectRequest({ operation: 'chat-create-design', project, relative: path,
        data: bytes })
    : await projectRequest({ operation: 'chat-open-design', project, relative: path });
  signal.throwIfAborted();
  const key = schematicFileTabKey({ id: file.id, name: file.name });
  const current = store.getState();
  const existing = activeSchematicTabKey(current) === key ? current.docStore :
    current.schematicTabs?.inactive[key]?.history;
  if (current.schematicTabs?.projectRoot !== project) throw new Error('The original project is closed.');
  if (existing)
    return { kind: 'schematic', key, name: file.name, id: existing.present.drawing.documentId,
      sheetId: existing.present.drawing.sheets[existing.present.view.selected_sheet]?.id };
  const drawing = initial ?? await decodeDrawing('data' in file && file.data instanceof Uint8Array ? file.data : new Uint8Array());
  signal.throwIfAborted();
  store.dispatch({ type: 'schematic-tabs/chat-open', key, project,
    document: actionSetDocument(drawing, file.name, file.id, file.folder, file.version) });
  const opened = store.getState();
  const tab = activeSchematicTabKey(opened) === key ? opened.docStore : opened.schematicTabs?.inactive[key]?.history;
  if (!tab) throw new Error('The original project is closed.');
  if (create) window.dispatchEvent(new Event(projectFilesChanged));
  return { kind: 'schematic', key, name: file.name, id: tab.present.drawing.documentId,
    sheetId: tab.present.drawing.sheets[tab.present.view.selected_sheet]?.id };
}
