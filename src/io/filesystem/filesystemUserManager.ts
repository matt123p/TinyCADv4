import { uiText } from "../../i18n/uiText";
import { digest } from '../../util/sha256';
import { canOpenCircuit, circuitOpened, showOpenedBoard, pcbOutsideProject } from '../boardWorkspaceEvents';
import { boardFileName, isBoardFile, drawingFileName, isCompressedDrawing, isDrawingFile, drawingMimeType } from '../../../shared/drawingFiles.js';
import { decodeDrawing } from '../dsnCodec';
import { Dispatch } from 'redux';
import { saveAs } from 'file-saver';
import { ActionCreators } from 'redux-undo';
import { tclib } from '../../model/tclib';
import {
  actionEditLibrary,
  actionSetDocument,
  actionSelectDialog,
  actionSetFileData,
  userLoginOK,
} from '../../state/dispatcher/AppDispatcher';
import { CurrentFile, UserConfig } from '../../state/stores/altStoreReducer';
import { UserManager, FileIdType } from '../files';
import { readRecentDrawings, updateRecentDrawings } from './recentDrawings';
import { publishRecentBrowserDrawings } from '../recentBrowserDrawings';

export function supportsLocalFileAccess() {
  return typeof window.showOpenFilePicker === 'function' &&
    typeof window.showSaveFilePicker === 'function';
}

export class FileSystemUserManager implements UserManager {
  private dispatch: Dispatch;

  private rememberDrawing(handle: FileSystemFileHandle, remove = false) {
    if (!handle) return;
    void updateRecentDrawings(handle, remove).then(
      (handles) => publishRecentBrowserDrawings(this.dispatch, handles),
      () => {},
    );
  }

  public async openLocalFile(file: File, handle: FileSystemFileHandle | null, dispatch: Dispatch, beforeOpen: () => boolean, project?: string) {
    if (project && isBoardFile(file.name)) throw new Error(pcbOutsideProject);
    if (project) {
      const { openLocalFileWindow } = await import('./localFileWindow');
      await openLocalFileWindow(file, handle);
      return;
    }
    const bytes = await file.arrayBuffer();
    if (isBoardFile(file.name)) {
      const { openStandaloneBoard } = await import('../boardWorkspace');
      const session = await openStandaloneBoard(bytes, { name: file.name, id: handle });
      if (!beforeOpen()) return;
      showOpenedBoard(session);
      this.rememberDrawing(handle);
    } else if (isDrawingFile(file.name)) {
      const drawing = await decodeDrawing(bytes);
      if (!canOpenCircuit() || !beforeOpen()) return;
      dispatch(actionSetDocument(drawing, file.name, handle, null));
      dispatch(ActionCreators.clearHistory());
      this.rememberDrawing(handle);
      window.dispatchEvent(new Event(circuitOpened));
    } else if (/\.tclib$/i.test(file.name)) {
      const { loadTcLibrary } = await import('../tclib');
      const library = await loadTcLibrary(handle, file.name, file.lastModified.toString(), bytes);
      if (!beforeOpen()) return;
      dispatch(actionEditLibrary(library, file.name, handle, null));
    }
  }

  private loadFileOrNew(dispatch: Dispatch): void {
    const urlParams = new URLSearchParams(window.location.search);
    const action = urlParams.get('action');

    if (action === 'new-library') {
      const lib = this.newLibrary();
      dispatch(actionEditLibrary(lib, lib.name, null, null));
      return;
    }

    dispatch(actionSetFileData('tCad1.dsn', null, null, 0));
  }

  public async initialize(dispatch: Dispatch): Promise<void> {
    // Create a new file
    dispatch(
      userLoginOK({
        email: null,
        id: null,
        name: null,
        imageUrl: null,
      }),
    );
    this.dispatch = dispatch;
    const ticket = new URLSearchParams(window.location.search).get('local-file');
    if (ticket) {
      try {
        const { takeLocalFileWindow } = await import('./localFileWindow');
        const { file, handle } = await takeLocalFileWindow(ticket);
        await this.openLocalFile(file, handle, dispatch, () => true);
      } catch (error) {
        dispatch(actionSelectDialog('io_failure', { message: String(error) }));
      }
    } else this.loadFileOrNew(dispatch);
    if (supportsLocalFileAccess())
      void readRecentDrawings().then((handles) => publishRecentBrowserDrawings(dispatch, handles));
    return Promise.resolve();
  }

  public login() {
    return Promise.resolve();
  }

  public async fileOpen(dispatch: Dispatch, recent?: CurrentFile, project?: string, beforeOpen = () => true) {
    const handle = recent?.id;
    try {
      if (!supportsLocalFileAccess()) {
        const { pickDroppedLocalFile } = await import('./localFileDrop');
        const file = await pickDroppedLocalFile();
        if (file) await this.openLocalFile(file, null, dispatch, beforeOpen, project);
        return;
      }

      if (handle && typeof handle !== 'string') {
        if (await handle.requestPermission({ mode: 'read' }) === 'granted')
          await this.openLocalFile(await handle.getFile(), handle, dispatch, beforeOpen, project);
        return;
      }

      const [selected] = await window.showOpenFilePicker({
        types: [
          { description: uiText("TinyCAD drawings"), accept: { 'application/octet-stream': ['.dsn', '.dzn', '.dpn'] } },
          { description: uiText("TinyCAD libraries"), accept: { 'application/binary': ['.tclib'] } },
        ],
        excludeAcceptAllOption: true,
      });
      if (selected) await this.openLocalFile(await selected.getFile(), selected, dispatch, beforeOpen, project);
    } catch (error) {
      if (error instanceof DOMException) {
        if (error.name === 'AbortError') return;
        if (error.name === 'NotFoundError' && handle && typeof handle !== 'string') this.rememberDrawing(handle, true);
      }
      dispatch(actionSelectDialog('io_failure', { message: String(error) }));
    }
  }

  loadFileMetadata(fileId: FileIdType) {
    return Promise.resolve(null);
  }

  async saveFile(xml: string | Uint8Array, file: CurrentFile, expectedVersion?: string): Promise<any> {
    const pcb = isBoardFile(file.name);
    const compressed = !pcb && isCompressedDrawing(xml);
    const name = pcb ? boardFileName(file.name) : drawingFileName(file.name, compressed);
    const extension = pcb ? '.dpn' : compressed ? '.dzn' : '.dsn';
    if (!supportsLocalFileAccess()) {
      saveAs(new Blob([typeof xml === 'string' ? xml : new Uint8Array(xml).buffer], { type: drawingMimeType(xml) }), name);
      return { name, id: null };
    }
    let handle = file.id as FileSystemFileHandle;
    // A file handle cannot be renamed portably. On a format change save a new
    // sibling through the picker, keeping the original file until save succeeds.
    if (!handle || handle.name !== name) {
      handle = await window.showSaveFilePicker({
        types: [{description: pcb ? 'TinyCAD PCB board' : compressed ? 'TinyCAD compressed drawings' : 'TinyCAD drawings',accept:{'application/octet-stream':[extension]}}],
        suggestedName:name,excludeAcceptAllOption:true,
      });
    }
    const writable = await handle.createWritable();
    try {
      if (pcb && expectedVersion && handle === file.id) {
        const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
        if (await digest(bytes) !== expectedVersion)
          throw new Error('This PCB changed on disk. Reopen it or use Save As.');
      }
      await writable.write(xml);
      await writable.close();
    }
    catch(error) { await writable.abort().catch(()=>{}); throw error; }
    this.rememberDrawing(handle);
    return {name:handle.name,id:handle,mimeType:drawingMimeType(xml)};
  }

  saveFileArrayBuffer(data: ArrayBuffer, file: CurrentFile): Promise<any> {
    if (!supportsLocalFileAccess()) {
      saveAs(new Blob([data], { type: 'application/octet-stream' }), file.name);
      return Promise.resolve({ name: file.name, id: null });
    }

    if (file.id) {
      const fsFile = file.id as FileSystemFileHandle;
      return fsFile
        .createWritable()
        .then((writable: FileSystemWritableFileStream) => {
          return writable.write(data).then(() => writable.close());
        })
        .then(() => {
          const meta = {
            name: file.name,
            id: file.id,
            mimeType: 'application/binary',
          };
          return meta;
        });
    } else {
      const pickerOpts: SaveFilePickerOptions = {
        types: [
          {
            description: uiText("TinyCAD libraries"),
            accept: {
              'application/binary': ['.tclib'],
            },
          },
        ],
        suggestedName: file.name,
        excludeAcceptAllOption: true,
      };
      return window
        .showSaveFilePicker(pickerOpts)
        .then((file: FileSystemFileHandle) => {
          if (file) {
            return this.saveFileArrayBuffer(data, {
              name: file.name,
              id: file,
              folderId: null,
            });
          }
        });
    }
  }

  renameFile(title: string, fileId: FileIdType): Promise<boolean> {
    return Promise.resolve(null);
  }

  loadLibrary(
    fileId: FileIdType,
    name: string,
    modified: string,
  ): Promise<tclib> {
    const handle = fileId as FileSystemFileHandle;
    return handle
      .getFile()
      .then((file) => file.arrayBuffer()) 

      .then((r) =>
        import('../tclib').then((module) =>
          module.loadTcLibrary(fileId, name, modified, r),
        ),
      );
  }

  newLibrary(): tclib {
    return {
      fileId: null,
      modified: null,
      name: 'Library1.tclib',
      names: [],
      symbols: [],
    };
  }

  saveLibrary(lib: tclib, file: CurrentFile): Promise<any> {
    return import('../tclib').then((module) =>
      module
        .saveTcLibrary(lib)
        .then((data) => this.saveFileArrayBuffer(data, file)),
    );
  }

  saveConfig(config: UserConfig): Promise<void> {
    return Promise.resolve();
  }

  loadConfig(): Promise<UserConfig> {
    return Promise.resolve({
      fileId: null,
      libraries: [],
      libraryFolders: [],
    });
  }

  public updateConfig(
    callback: (config: UserConfig) => UserConfig,
  ): Promise<void> {
    return this.loadConfig().then((config) => {
      const updatedConfig = callback(config);
      if (updatedConfig != config) {
        return this.saveConfig(updatedConfig);
      } else {
        return Promise.resolve();
      }
    });
  }
}
