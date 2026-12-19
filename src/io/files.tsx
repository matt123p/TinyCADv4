import { boardHistoryCommand, boardMenuCommand, boardZoomCommand, canOpenCircuit, circuitOpened, editFootprintLibrary, saveActiveBoard, showOpenedBoard } from './boardWorkspaceEvents';
import { bomCsv } from './bomCsv';
import { BomColumn, normalizeBomColumns } from '../model/dsnBomEntry';
import { uiText } from "../i18n/uiText";
import i18n from '../i18n';
import { publishRecentBrowserDrawings, rememberBrowserDrawing } from './recentBrowserDrawings';
import { openWorkspaceFile, saveWorkspaceFile, ServerUserManager } from './workspace/workspaceFiles';
import { browserProjectHost, isProjectSchematicPath, projectRequest, supportsProjects } from './projects';
import { workspaceParent } from './workspace/workspacePaths';
import { newProjectDocument, projectFilesChanged } from './projectStorage';
import { newProjectDesign, newProjectBoard, startupMode } from './projectMode';
import type { dsnDrawing } from '../model/dsnDrawing';
import { apiServer, tinycadUrl } from './apiServer';
import { withoutResults } from '../simulation/document';
import { drawingFileName, drawingMimeType, isCompressedDrawing, isDrawingFile } from '../../shared/drawingFiles.js';
import { encodeDrawing } from './dsnCodec';
import React from 'react';

import { ActionCreators } from 'redux-undo';
import { ioXML } from './ioXml';
import {
  actionAddImage,
  actionBomGenerate,
  actionSetBomColumns,
  actionCommand,
  actionMenuBrowserOpen,
  actionRename,
  actionSelectDialog,
  actionSetDocument,
  actionSetFileData,
  actionSetLibraryData,
  actionSetLibraryList,
  actionSetSaveInProgress,
  actionUpdateConfig,
  actionUpdateCurrentLibrary,
  actionUpdateNetlistHints,
  userLoginOK,
} from '../state/dispatcher/AppDispatcher';
import { Dispatch } from 'redux';
import { docDrawing } from '../state/undo/undo';
import { CurrentFile, UserConfig, LibraryFile } from '../state/stores/altStoreReducer';
import { saveAs } from 'file-saver';
import { normalizeTclibLoadError, tclib, tclibLibraryEntry, tclibSymbol } from '../model/tclib';
import { libCache } from './libCache';
import TPrintSheet from '../components/svg/PrintSheet';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Coordinate, DocItem, DocItemTypes, dsnPin } from '../model/dsnItem';
import update from 'immutability-helper';

import { ElectronUserManager } from './electron/electronUserManager';
import { UnsavedAction } from '../components/dialogues/unsavedChangesDlg';
import { blank } from './ioXml';
import { updateLibrary } from '../manipulators/updateLibrary';
import { updateDrawing } from '../manipulators/updateDrawing';
import { updateFactory } from '../manipulators/updateFactory';
import { connectGoogleDrive, connectedDrive, driveConnected, restoreGoogleDrive } from './google/driveConnection';
import { chooseBrowserFileLocation } from './browserFileLocation';
import { pickWebFile } from './workspace/browserWorkspace';
import { rememberedCloudProviders, storageConnectionChanged } from './cloud/cloudPreferences';
import { connectStorage, connectedStorage, providerOf, providerPath, storagePath, restoreStorage, type AdditionalProvider } from './cloud/storageProvider';
import { FileSystemUserManager, supportsLocalFileAccess } from './filesystem/filesystemUserManager';
import { wkrGenerateNetlist, wkrGenerateNetlistForSave } from '../web-worker/worker';
import { netlistContents } from './netlists/netlistFiles';
import { bindDrawingExports, designExportSource, driveExportLocation, isLocalDesignExport, rememberDriveExport, saveDesignExport } from './designExports';
import type { DesktopDesignExport, DesignExportFormat } from './designExports';
import { designExportFormats, designExportName } from '../../shared/designExports';
import { findImporter, ImportedSymbol, type SymbolImportFile } from './kicad/importer';
import { actionEditLibrarySymbol, actionSelectLibrarySymbol } from '../state/dispatcher/AppDispatcher';
import { get_global_id } from '../util/global_id';
import { openCurrentAppUrl, openExternalUrl } from '../util/navigation';
import { normalizeUserConfig, sortLibrariesByConfig, ConfiguredLibraryFile } from './libraryConfig';
import { commitExample } from './examples';
import { showWelcomeOnStartup } from './welcomePreferences';
import { updateProjectLibraryConfig } from './projectLibraries';
import { trackFeature } from './analytics';

export type FileIdType = string | FileSystemFileHandle;

export interface UserManager {
  initialize(dispatch: Dispatch): Promise<void>;
  fileOpen(dispatch: Dispatch, file?: CurrentFile, project?: string): void;
  saveFile(xml: string | Uint8Array, file: CurrentFile, expectedVersion?: string): Promise<any>;
  login(): Promise<void>;
  renameFile(title: string, fileId: FileIdType): Promise<boolean>;
  loadLibrary(
    fileId: FileIdType,
    name: string,
    modified: string,
  ): Promise<tclib>;
  saveLibrary(lib: tclib, file: CurrentFile): Promise<any>;
  saveConfig(config: UserConfig): Promise<void>;
  loadConfig(): Promise<UserConfig>;
  updateConfig(callback: (config: UserConfig) => UserConfig): Promise<void>;
  loadFileMetadata(fileId: FileIdType): Promise<any>;
}

export let userManager: UserManager = null;
let startupWelcomeHandled = false;

export function initialise() {
  return (dispatch: Dispatch, getState: { (): docDrawing }): Promise<void> => {
    if (process.env.TARGET_SYSTEM === 'electron') {
      userManager = new ElectronUserManager();
    } else if (process.env.TARGET_SYSTEM === 'workspace') {
      userManager = new ServerUserManager();
    } else {
      userManager = new FileSystemUserManager();
    }

    if (process.env.TARGET_SYSTEM === 'web') {
      window.addEventListener(storageConnectionChanged, () => publishRecentBrowserDrawings(dispatch));
      window.addEventListener(driveConnected, () => {
        dispatch(userLoginOK(connectedDrive()?.account ?? { id: null, name: null, email: null, imageUrl: null }));
        publishRecentBrowserDrawings(dispatch);
        loadLibraries(dispatch, getState);
      });
    }

    return Promise.resolve(userManager.initialize(dispatch)).then(async () => {
      if (browserProjectHost) publishRecentBrowserDrawings(dispatch);
      const launch = new URLSearchParams(globalThis.window?.location?.search);
      const web = process.env.TARGET_SYSTEM === 'web';
      if (web && ['state', 'library', 'file'].some(key => launch.has(key))) {
        try {
          const library = launch.get('file') ?? launch.get('library');
          const provider = providerOf(library);
          if (provider) {
            if (await connectStorage(provider)) await openWorkspaceFile(dispatch, {
              id: library, name: library.split('/').pop(),
            }, false, undefined, provider);
          } else {
            const drive = await connectGoogleDrive();
            if (drive && launch.has('file')) await openWorkspaceFile(dispatch, {
              id: library, name: library.split('/').pop(),
            }, false, undefined, 'google');
            else if (drive) await drive.loadFileOrNew(dispatch);
          }
        } catch (error) {
          dispatch(actionSelectDialog('io_failure', { message: String(error) }));
        }
      }
      if (web) {
        // Resolve an explicit cloud launch before restoring a remembered provider.
        for (const provider of [...rememberedCloudProviders()].slice(0, 1)) {
          const restore = provider === 'google' ? restoreGoogleDrive() : restoreStorage(provider);
          void restore.catch((): void => {});
        }
      }
      if (startupWelcomeHandled) return;
      startupWelcomeHandled = true;

      const { altStore, docStore } = getState();
      if (
        showWelcomeOnStartup() &&
        (process.env.TARGET_SYSTEM === 'web' || !supportsProjects || startupMode() !== 'project') &&
        altStore.loginState === 3 &&
        !altStore.file.id &&
        !altStore.show_dialogue &&
        !docStore.present.editLibrary &&
        !['about', 'file', 'library', 'action', 'state', 'project', 'local-file', 'workspace'].some((key) => launch.has(key))
      ) {
        dispatch(actionSelectDialog('open_example', null));
      }
    });
  };
}

export function login(dispatch: Dispatch, getState: { (): docDrawing }) {
  userManager.login();
}


// Helper to check if save is needed
function checkSaveNeeded(getState: { (): docDrawing }): boolean {
  const state = getState();
  return state.docStore.present.drawingVersion !== state.altStore.savedVersion;
}

// Performs the actual action after user confirms (or if no save needed)
export function performPendingAction(pendingAction: UnsavedAction) {
  return (dispatch: Dispatch, getState: { (): docDrawing }) => {
    switch (pendingAction.type) {
      case 'file-open-example':
        commitExample(dispatch, pendingAction);
        break;
      case 'file-new':
        if (!canOpenCircuit()) break;
        window.dispatchEvent(new Event(circuitOpened));
        // Create a new blank drawing and reset file data
        dispatch(actionSetDocument(blank(), 'tCad1.dsn', null, null));
        dispatch(ActionCreators.clearHistory());
        break;
      case 'file-open':
      case 'file-open-recent': {
        const file = pendingAction.type === 'file-open-recent' ? pendingAction.file : undefined;
        if (process.env.TARGET_SYSTEM === 'web') {
          const source = pendingAction.type === 'file-open' ? pendingAction.source : undefined;
          void openBrowserFile(dispatch, getState, file, source).catch((error) => {
            dispatch(actionSelectDialog('io_failure', { message: String(error) }));
          });
        } else {
          userManager.fileOpen(dispatch, file, getState().schematicTabs?.projectRoot);
        }
        break;
      }
      case 'app-close':
        if (process.env.TARGET_SYSTEM === 'electron' && window.electronAPI) {
          window.electronAPI.sendAppClosingResponse(true);
        }
        break;
    }
  };
}

export function fileNew() {
  return (dispatch: Dispatch, getState: { (): docDrawing }) => {
    if (supportsProjects && getState().schematicTabs?.enabled &&
        !window.dispatchEvent(new Event(newProjectDesign, { cancelable: true })))
      return;
    const pendingAction: UnsavedAction = { type: 'file-new' };
    
    if ((!getState().schematicTabs?.enabled || getState().docStore.present.editLibrary) && checkSaveNeeded(getState)) {
      dispatch(actionSelectDialog('unsaved_changes', { pendingAction }));
      return;
    }

    // No save needed, perform action directly
    dispatch(performPendingAction(pendingAction) as any);
  };
}

async function openBrowserFile(
  dispatch: Dispatch,
  getState: () => docDrawing,
  file?: CurrentFile,
  source?: 'cloud',
) {
  const project = getState().schematicTabs?.projectRoot;
  const localFiles = userManager as FileSystemUserManager;
  if (!file) {
    if (source !== 'cloud' && supportsLocalFileAccess()) {
      await localFiles.fileOpen(dispatch, undefined, project);
      return;
    }
    const selected = await pickWebFile(project, source !== 'cloud');
    if (!selected) return;
    if ('localFile' in selected) {
      await localFiles.openLocalFile(selected.localFile, null, dispatch, () => true, project);
    } else {
      await openWorkspaceFile(dispatch, { ...selected, folderId: selected.folder }, !!project, project);
    }
    return;
  }
  if (typeof file.id !== 'string') {
    await localFiles.fileOpen(dispatch, file, project);
    return;
  }
  const provider = providerOf(file.id) ?? 'google';
  const connection = provider === 'google' ? await connectGoogleDrive() : await connectStorage(provider);
  if (!connection) return;
  if (project) {
    const nativeId = providerPath(file.id);
    if (!nativeId.startsWith('/')) {
      const storage = provider === 'google' ? connectedDrive()?.workspace : connectedStorage(provider);
      const path = await storage?.pathFor(nativeId);
      if (path) file = { ...file, id: provider === 'google' ? path : storagePath(provider, path) };
    }
  }
  await openWorkspaceFile(dispatch, file, !!project, project, provider);
}

export function fileOpen(file?: CurrentFile, source?: 'cloud') {
  return (dispatch: Dispatch, getState: { (): docDrawing }) => {
    const pendingAction: UnsavedAction = file 
      ? { type: 'file-open-recent', file }
      : { type: 'file-open', source };
    
    if ((!getState().schematicTabs?.enabled || getState().docStore.present.editLibrary) && checkSaveNeeded(getState)) {
      dispatch(actionSelectDialog('unsaved_changes', { pendingAction }));
      return;
    }

    // No save needed, perform action directly
    dispatch(performPendingAction(pendingAction) as any);
  }
}

export function openRecentDrawing(file: CurrentFile) {
  return (dispatch: Dispatch, getState: () => docDrawing) => {
    try {
      dispatch(fileOpen(file) as any);
    } catch (error) {
      dispatch(actionSelectDialog('io_failure', { message: String(error) }));
    }
  };
}

export function rememberDrawingUse(dispatch: Dispatch, file: CurrentFile, project?: string) {
  if (browserProjectHost && typeof file.id === 'string') dispatch(rememberBrowserDrawing(file, !!project) as any);
  else if (process.env.TARGET_SYSTEM === 'electron' && project && typeof file.id === 'string')
    void projectRequest({ operation: 'forget-recent-drawing', id: file.id }).catch(() => {});
}

export function usesLocalDownloads(state: docDrawing) {
  return isLocalDesignExport(state) && !supportsLocalFileAccess();
}

function remoteFileManager(provider: AdditionalProvider) {
  return {
    provider,
    saveFile(data: string | Uint8Array, file: CurrentFile) {
      const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
      return saveWorkspaceFile(bytes, file, drawingMimeType(bytes), provider);
    },
    async saveLibrary(library: tclib, file: CurrentFile) {
      const { saveTcLibrary } = await import('./tclib');
      return saveWorkspaceFile(new Uint8Array(await saveTcLibrary(library)), file, undefined, provider);
    },
  };
}

async function saveFileManager(file: CurrentFile, chooseLocation: boolean, project?: string) {
  if (process.env.TARGET_SYSTEM !== 'web') return userManager;
  const source = file.id ?? file.folderId ?? project;
  const cloud = providerOf(source);
  const location = chooseLocation && !project && supportsLocalFileAccess()
    ? await chooseBrowserFileLocation('save')
    : cloud ?? (typeof source === 'string' ? 'drive' : 'local');
  if (location === 'local') return userManager;
  if (location === 'drive') {
    const drive = await connectGoogleDrive();
    if (drive) return drive;
  } else if (location && await connectStorage(location)) {
    return remoteFileManager(location);
  }
  throw undefined;
}

function saveTarget(file: CurrentFile, manager: Awaited<ReturnType<typeof saveFileManager>>, copy: boolean) {
  if (process.env.TARGET_SYSTEM === 'web') {
    const source = file.id ?? file.folderId;
    if (typeof source === 'string' && (manager === userManager
      || providerOf(source) !== ('provider' in manager ? manager.provider : undefined)))
      return { ...file, id: null, folderId: null, projectVersion: undefined };
  }
  return copy ? { ...file, id: null, projectVersion: undefined } : file;
}

export function libraryConfigManager(): Pick<UserManager, 'loadConfig' | 'updateConfig' | 'loadFileMetadata' | 'loadLibrary'> {
  return (process.env.TARGET_SYSTEM === 'web' && connectedDrive()) || userManager;
}

export function fileSave(dispatch: Dispatch, getState: { (): docDrawing }) {
  return internalfileSave(dispatch, getState, false);
}

export function fileSaveAs(dispatch: Dispatch, getState: { (): docDrawing }) {
  if (usesLocalDownloads(getState())) return Promise.resolve(false);
  return internalfileSave(dispatch, getState, true);
}

function withSimulationPanelVisibility(drawing: dsnDrawing, simulationPanelVisible: boolean): dsnDrawing {
  return { ...drawing, settings: { ...drawing.settings, simulationPanelVisible } };
}

// Save a separate copy without changing the open drawing or its saved version.
export async function fileSaveWithoutResults(dispatch: Dispatch, getState: { (): docDrawing }) {
  const state = getState();
  if (state.altStore.saveInProgress || state.docStore.present.editLibrary) return;
  const { drawing } = state.docStore.present;
  const file = state.altStore.file;
  dispatch(actionSetSaveInProgress(true, null));
  try {
    const copy = withoutResults(drawing);
    const name = file.name.replace(/\.(dsn|dzn)$/i, '') + '-without-results';
    const project = state.schematicTabs?.projectRoot;
    if (project) {
      const { hasProjectHierarchy } = await import('./projectHierarchy');
      if (hasProjectHierarchy(copy)) {
        await saveSchematicFile({ ...file, name: name + '.dsn' }, copy, state.altStore.simulationPanelVisible, true, project);
        window.dispatchEvent(new Event(projectFilesChanged));
        return;
      }
    }
    const bytes = await encodeDrawing(withSimulationPanelVisibility(copy, state.altStore.simulationPanelVisible));
    const manager = await saveFileManager(file, !file.id, project);
    await manager.saveFile(bytes, {
      ...saveTarget(file, manager, true),
      name: drawingFileName(name, isCompressedDrawing(bytes)),
    });
  } catch (error) {
    if (error && !(error instanceof DOMException && error.name === 'AbortError')) dispatch(actionSelectDialog('io_failure', { message: String(error) }));
  } finally {
    dispatch(actionSetSaveInProgress(false, null));
  }
}

export async function saveSchematicFile(
  file: CurrentFile, drawing: dsnDrawing, simulationPanelVisible: boolean, saveAs = false, project?: string,
) {
  drawing = withSimulationPanelVisibility(drawing, simulationPanelVisible);
  let updated = drawing;
  try {
    const netlist = await wkrGenerateNetlistForSave(drawing);
    updated = new updateDrawing().updateNetlistHints(drawing, netlist);
  } catch (error) {
    // Net hints retain node numbering. The drawing can be saved with its existing hints.
    console.warn('Saving with existing netlist hints.', error);
  }
  const projectSave = supportsProjects && file.projectVersion && !saveAs;
  const existingCompressed = /\.dzn$/i.test(file.name);
  let bytes = await encodeDrawing(updated, existingCompressed ? 'zip-v1' : undefined);
  const compressed = isCompressedDrawing(bytes);
  const name = drawingFileName(file.name, compressed);
  // Create a sibling on upgrade. Project writes without a file ID never replace a file.
  const projectUpgrade = projectSave && compressed && !existingCompressed;
  if (project) {
    const { hasProjectHierarchy, rebaseProjectHierarchy } = await import('./projectHierarchy');
    const owner = typeof file.id === 'string' ? file.id : undefined;
    if (hasProjectHierarchy(drawing) && (saveAs || !owner || isProjectSchematicPath(project, owner))) {
      const destination = projectSave
        ? {
            id: projectUpgrade ? drawingFileName(owner, true) : owner,
            name: projectUpgrade ? name : file.name,
            folder: file.folderId,
            version: projectUpgrade ? undefined : file.projectVersion,
          }
        : await projectRequest({
            operation: 'choose-hierarchical-save', project, owner, name: file.name, compressed,
          });
      if (!destination) throw undefined;
      const rebased = await rebaseProjectHierarchy(updated, project, owner, destination.id);
      if (rebased !== updated) bytes = await encodeDrawing(rebased, compressed ? 'zip-v1' : 'xml');
      const saved = await projectRequest({
        operation: 'write',
        id: destination.version ? destination.id : undefined,
        folder: destination.folder, name: destination.name, version: destination.version, data: bytes,
      });
      return { ...saved, folderId: destination.folder };
    }
  }
  if (projectSave) {
    const saved = await projectRequest({
      operation: 'write', folder: file.folderId,
      ...(projectUpgrade ? { name } : { id: file.id as string, name: file.name, version: file.projectVersion }),
      data: bytes,
    });
    return { ...saved, folderId: file.folderId };
  }
  const manager = await saveFileManager(file, saveAs || !file.id && !file.folderId, project);
  return manager.saveFile(bytes, {
    ...saveTarget(file, manager, saveAs),
    name,
  });
}

async function internalfileSave(
  dispatch: Dispatch,
  getState: { (): docDrawing },
  saveAs: boolean,
) {
  const state = getState();
  const { altStore, docStore: { present } } = state;
  const { file, saveInProgress } = altStore;
  if (saveInProgress) return false;
  dispatch(actionSetSaveInProgress(true, null));
  try {
    const meta = await saveSchematicFile(file, present.drawing, altStore.simulationPanelVisible, saveAs, state.schematicTabs?.projectRoot);
    const folderId = typeof meta.id === 'string' ? meta.folderId ?? file.folderId : null;
    dispatch(actionSetFileData(meta.name, meta.id, folderId, present.drawingVersion, meta.version, altStore.simulationPanelVisible));
    rememberDrawingUse(dispatch, { name: meta.name, id: meta.id, folderId }, state.schematicTabs?.projectRoot);
    if (!file.id && typeof meta.id === 'string') {
      void bindDrawingExports({ ...designExportSource(state), drawingId: meta.id, name: meta.name }).catch(() =>
        dispatch(actionSelectDialog('io_failure', { message: i18n.t('browserStorage.exportLocationNotSaved') })),
      );
    }
    if (meta.version)
      window.dispatchEvent(new Event(projectFilesChanged));
    return true;
  } catch (error) {
    if (error && !(error instanceof DOMException && error.name === 'AbortError')) dispatch(actionSelectDialog('io_failure', { message: String(error) }));
    return false;
  } finally {
    if (getState().altStore.saveInProgress) dispatch(actionSetSaveInProgress(false, null));
  }
}

export function librarySave(dispatch: Dispatch, getState: { (): docDrawing }) {
  return internalLibrarySave(dispatch, getState, false);
}

export function librarySaveAs(
  dispatch: Dispatch,
  getState: { (): docDrawing },
) {
  if (usesLocalDownloads(getState())) return;
  return internalLibrarySave(dispatch, getState, true);
}

function internalLibrarySave(
  dispatch: Dispatch,
  getState: { (): docDrawing },
  saveAs: boolean,
) {
  const file = getState().altStore.file;
  const saveInProgress = getState().altStore.saveInProgress;
  let library = getState().docStore.present.editLibrary;
  const editSymbol = getState().docStore.present.editSymbol;
  const drawing = getState().docStore.present.drawing;

  // If we are already saving the file, then ignore this...
  if (saveInProgress) {
    return;
  }

  if (library?.readOnly) return;

  if (editSymbol) {
    // First write back the edited symbol to the library
    const update_library = new updateLibrary(library);
    library = update_library.writeSymbolData(editSymbol, drawing);
    dispatch(actionUpdateCurrentLibrary(library));
  }
  
  const drawingVerison = getState().docStore.present.drawingVersion;

  dispatch(actionSetSaveInProgress(true, null));

  saveFileManager(file, saveAs || !file.id && !file.folderId)
    .then((manager) => manager.saveLibrary(library, saveTarget(file, manager, saveAs)))
    .then(
      (meta) => {
        dispatch(
          actionSetFileData(meta.name, meta.id, typeof meta.id === 'string' ? meta.folderId ?? file.folderId : null, drawingVerison, meta.version),
        );
      },
      (error: unknown) => {
        dispatch(actionSetSaveInProgress(false, null));
        if (error && !(error instanceof DOMException && error.name === 'AbortError')) dispatch(actionSelectDialog('io_failure', { message: String(error) }));
      },
    );
}

export function renameFile(title: string) {
  return async (dispatch: Dispatch, getState: () => docDrawing) => {
    const { file, saveInProgress } = getState().altStore;
    if (saveInProgress) return;
    try {
      if (browserProjectHost && typeof file.id === 'string' && (file.id.startsWith('/') || providerOf(file.id))) {
        const folder = workspaceParent(file.id);
        const extension = file.name.match(/\.[^.]+$/)?.[0];
        const name = extension && !title.toLowerCase().endsWith(extension.toLowerCase())
          ? title + extension : title;
        const result = await projectRequest({
          operation: 'rename', id: file.id, folder, from: folder, name,
          directory: false, version: file.projectVersion,
        });
        const current = getState().altStore;
        if (current.file === file) {
          dispatch(actionSetFileData(result.name, result.id, folder, current.savedVersion, result.version ?? file.projectVersion));
          if (isDrawingFile(result.name)) {
            dispatch(rememberBrowserDrawing(file, true) as any);
            rememberDrawingUse(dispatch, { name: result.name, id: result.id, folderId: folder }, getState().schematicTabs?.projectRoot);
          }
        }
        window.dispatchEvent(new Event(projectFilesChanged));
      } else if (await (process.env.TARGET_SYSTEM === 'web' && typeof file.id === 'string'
        ? (await connectGoogleDrive())?.renameFile(title, file.id)
        : userManager.renameFile(title, file.id))) {
        if (getState().altStore.file === file) {
          dispatch(actionRename(title));
          if (isDrawingFile(title))
            rememberDrawingUse(dispatch, { ...file, name: title }, getState().schematicTabs?.projectRoot);
        }
      }
    } catch (error) {
      dispatch(actionSelectDialog('io_failure', { message: String(error) }));
    }
  };
}

async function exportDrawingData(
  dispatch: Dispatch,
  source: DesktopDesignExport,
  chooseLocation: boolean,
  contents: () => string | Promise<string>,
): Promise<boolean> {
  if (process.env.TARGET_SYSTEM !== 'web' || !(source.project || source.drawingId || source.folderId))
    return saveDesignExport(source, chooseLocation, contents);
  if (providerOf(source.project ?? source.drawingId ?? source.folderId))
    return saveDesignExport(source, chooseLocation, contents);
  const manager = await connectGoogleDrive();
  if (!manager) return false;
  const remembered = driveExportLocation(source);
  const { mime, extension } = designExportFormats[source.format];
  if (!chooseLocation && remembered) {
    rememberDriveExport(source, await manager.saveExport(await contents(), remembered, mime));
    return true;
  }
  dispatch(actionSelectDialog('drive_export', {
    filename: remembered?.name ?? designExportName(source.name, source.format),
    folderId: remembered?.folderId,
    load: async () => {
      const options = await manager.exportFolders(remembered ? undefined : source.drawingId);
      if (!remembered && !options.preferred && source.folderId)
        options.preferred = await manager.workspace.driveId(source.folderId);
      return options;
    },
    save: async (enteredName: string, folderId?: string) => {
      const name = /\.[^/.]+$/.test(enteredName) ? enteredName : enteredName + extension;
      if (!name.toLowerCase().endsWith(extension))
        throw new Error(i18n.t('browserStorage.wrongExtension', { extension }));
      const id = remembered?.name === name && remembered.folderId === folderId ? remembered.id : undefined;
      const saved = await manager.saveExport(await contents(), { id, name, folderId }, mime);
      rememberDriveExport(source, saved);
    },
  }));
  return false;
}

export function generateBom(columns: BomColumn[]) {
  return async (dispatch: Dispatch, getState: () => docDrawing) => {
    const state = getState();
    const project = state.schematicTabs?.projectRoot;
    trackFeature('advanced_feature_used', { feature_name: 'bill_of_materials' });
    try {
      if (!project) {
        dispatch(actionSetBomColumns(columns));
        dispatch(actionBomGenerate());
        return;
      }
      const { readCurrentHierarchy } = await import('./projects');
      const linked = await readCurrentHierarchy(state, true);
      const current = getState();
      if (current.schematicTabs?.projectRoot !== project ||
          current.docStore.present.drawing !== state.docStore.present.drawing) return;
      const text = bomCsv(new updateDrawing().makeBomForDrawing(linked, columns), columns);
      dispatch(actionSetBomColumns(columns));
      window.dispatchEvent(new CustomEvent(newProjectDocument, {
        detail: {
          project, name: designExportName(state.altStore.file.name, 'bom'), text,
          bomSource: { drawingId: state.docStore.present.drawing.documentId, columns: normalizeBomColumns(columns) },
        },
      }));
    } catch (error) {
      dispatch(actionSelectDialog('io_failure', { message: String(error) }));
    }
  };
}

export function saveBom(chooseLocation: boolean) {
  return async (dispatch: Dispatch, getState: () => docDrawing) => {
    const state = getState();
    const { bom, drawing } = state.docStore.present;
    if (!bom) return false;
    return exportDrawingData(
      dispatch,
      { ...designExportSource(state), format: 'bom' },
      chooseLocation,
      () => bomCsv(bom, drawing.settings.bomColumns),
    ).catch((error) => {
      dispatch(actionSelectDialog('io_failure', { message: String(error) }));
      return false;
    });
  };
}

export function saveNetlist(format: Exclude<DesignExportFormat, 'bom'> | 'VHDL', chooseLocation: boolean) {
  return async (dispatch: Dispatch, getState: () => docDrawing) => {
    const state = getState();
    const { drawing, editSymbol, editLibrary } = state.docStore.present;
    const source = designExportSource(state);
    if (format === 'VHDL' && (!source.project || editSymbol || editLibrary))
      return false;
    const generate = async () => {
      const { readCurrentHierarchy } = await import('./projects');
      const linked = await readCurrentHierarchy(state, true);
      const netlist = await wkrGenerateNetlist(linked, !!source.project);
      const contents = netlistContents(source.name, format, netlist, drawing.spiceModelPacks);
      if (format === 'VHDL') {
        trackFeature('advanced_feature_used', { feature_name: 'vhdl_export' });
      } else {
        trackFeature('advanced_feature_used', {
          feature_name: 'netlist_generation',
          netlist_format: format,
        });
      }
      if (getState().docStore.present.drawing === drawing)
        dispatch(actionUpdateNetlistHints(netlist));
      return contents;
    };

    try {
      if (format !== 'VHDL')
        return await exportDrawingData(dispatch, { ...source, format }, chooseLocation, generate);

      const { saveProjectVhdl } = await import('./projectVhdl');
      return await saveProjectVhdl(
        source.project, source.name, generate,
        () => getState().schematicTabs?.projectRoot === source.project,
      );
    } catch (error) {
      dispatch(actionSelectDialog('io_failure', { message: String(error) }));
      return false;
    }
  };
}

export function removeLibrary(fileId: string) {
  return (dispatch: Dispatch, getState: { (): docDrawing }) => {
    const state = getState();
    const libraries: tclib[] = state.altStore.libraries.filter(
      (f) => f.fileId !== fileId,
    );
    const currentConfig = normalizeUserConfig(state.altStore.config);
    const updatedConfig = update(currentConfig, {
      libraries: {
        $apply: (items: ConfiguredLibraryFile[]) => items.filter((library) => `${library.id}` !== fileId),
      },
    });

    if (state.schematicTabs?.projectRoot) {
      return updateProjectLibraryConfig(updatedConfig, dispatch, getState).catch((error) =>
        dispatch(actionSelectDialog('io_failure', { message: String(error) })));
    }

    dispatch(actionUpdateConfig(updatedConfig));
    dispatch(actionSetLibraryList(sortLibrariesByConfig(libraries, updatedConfig)));

    libraryConfigManager().updateConfig(() => updatedConfig);
  };
}

export function saveLibraryConfig(config: UserConfig) {
  return (dispatch: Dispatch, getState: { (): docDrawing }) => {
    if (getState().schematicTabs?.projectRoot) {
      return updateProjectLibraryConfig(config, dispatch, getState).catch((error) =>
        dispatch(actionSelectDialog('io_failure', { message: String(error) })));
    }
    const normalizedConfig = normalizeUserConfig(config);
    const libraries = sortLibrariesByConfig(
      getState().altStore.libraries,
      normalizedConfig,
    );

    dispatch(actionUpdateConfig(normalizedConfig));
    dispatch(actionSetLibraryList(libraries));

    libraryConfigManager().updateConfig(() => normalizedConfig);
  };
}

function createSymbolXml(items: any[][]): string {
  const io = new ioXML();
  const drawing = blank();
  drawing.sheets = items.map((sheetItems, index) => ({
    ...drawing.sheets[0],
    name: `Part ${index + 1}`,
    items: sheetItems,
    symbols: {},
    images: {},
    hatches: [] as any[],
    hierarchicalSymbol: false,
  }));

  let xml = io.to_dsn(drawing, false, false).tostring();
  if (drawing.sheets.length === 1) {
    xml = xml.replace('<TinyCADSheets>', '').replace('</TinyCADSheets>', '');
  }
  return xml;
}

const IMPORTED_SYMBOL_PAGE_MARGIN = 20;
const IMPORTED_SYMBOL_GRID = 10;
const GRID_EPSILON = 1e-6;

function isOnGrid(value: number, grid: number): boolean {
  return Math.abs(value / grid - Math.round(value / grid)) < GRID_EPSILON;
}

function quantizeOffsetForMargin(minValue: number, margin: number, grid: number): number {
  const rawOffset = minValue - margin;
  return Math.floor(rawOffset / grid) * grid;
}

function offsetImportedSymbolToPage(items: DocItem[]): DocItem[] {
  if (!items || items.length === 0) {
    return items;
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;

  for (const item of items) {
    const updater = updateFactory(item);
    if (!updater || !updater.getBoundingRect) {
      continue;
    }

    const bounds = updater.getBoundingRect();
    minX = Math.min(minX, bounds.x1);
    minY = Math.min(minY, bounds.y1);
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return items;
  }

  const offset: Coordinate = [
    quantizeOffsetForMargin(minX, IMPORTED_SYMBOL_PAGE_MARGIN, IMPORTED_SYMBOL_GRID),
    quantizeOffsetForMargin(minY, IMPORTED_SYMBOL_PAGE_MARGIN, IMPORTED_SYMBOL_GRID),
  ];

  const samplePin = items.find((item) => item.NodeName === DocItemTypes.Pin) as dsnPin | undefined;
  if (samplePin) {
    const pinWasOnGrid =
      isOnGrid(samplePin.point[0], IMPORTED_SYMBOL_GRID) &&
      isOnGrid(samplePin.point[1], IMPORTED_SYMBOL_GRID);

    if (pinWasOnGrid) {
      const shiftedPinX = samplePin.point[0] - offset[0];
      const shiftedPinY = samplePin.point[1] - offset[1];
      if (
        !isOnGrid(shiftedPinX, IMPORTED_SYMBOL_GRID) ||
        !isOnGrid(shiftedPinY, IMPORTED_SYMBOL_GRID)
      ) {
        offset[0] = Math.round(offset[0] / IMPORTED_SYMBOL_GRID) * IMPORTED_SYMBOL_GRID;
        offset[1] = Math.round(offset[1] / IMPORTED_SYMBOL_GRID) * IMPORTED_SYMBOL_GRID;
      }
    }
  }

  if (offset[0] === 0 && offset[1] === 0) {
    return items;
  }

  return items.map((item) => {
    const updater = updateFactory(item);
    if (!updater || !updater.relative_move) {
      return item;
    }
    return updater.relative_move(offset);
  });
}

function offsetImportedSymbolDataToPage(symbolData: DocItem[][]): DocItem[][] {
  return symbolData.map((sheetItems) => offsetImportedSymbolToPage(sheetItems));
}

function mergeImportedSymbolsIntoLibrary(
  library: tclib,
  imported: ImportedSymbol[],
): tclib {
  let nextNameId =
    library.names.reduce((maxId, n) => Math.max(maxId, n.NameID), 0) + 1;
  let nextSymbolId =
    library.symbols.reduce((maxId, s) => Math.max(maxId, s.SymbolId), 0) + 1;

  const names = [...library.names];
  const symbols = [...library.symbols];
  const usedNames = new Set(names.map((n) => n.Name.toLowerCase()));

  for (const symbol of imported) {
    const normalizedSymbolData = offsetImportedSymbolDataToPage(symbol.symbolData);
    let symbolName = symbol.name.Name || uiText("Imported Symbol");
    let suffix = 2;
    while (usedNames.has(symbolName.toLowerCase())) {
      symbolName = `${symbol.name.Name} ${suffix}`;
      suffix += 1;
    }
    usedNames.add(symbolName.toLowerCase());

    names.push({
      ...symbol.name,
      id: symbol.name.id || `import-${get_global_id()}`,
      Name: symbolName,
      NameID: nextNameId,
      SymbolID: nextSymbolId,
      ppp: Math.max(1, normalizedSymbolData.length),
    });

    symbols.push({
      SymbolId: nextSymbolId,
      Data: createSymbolXml(normalizedSymbolData),
    });

    nextNameId += 1;
    nextSymbolId += 1;
  }

  return {
    ...library,
    names,
    symbols,
  };
}

export function importSelectedSymbolsToCurrentLibrary(selectedSymbols: ImportedSymbol[]) {
  return (dispatch: Dispatch<any>, getState: { (): docDrawing }) => {
    if (!selectedSymbols || selectedSymbols.length === 0) {
      dispatch(
        actionSelectDialog('io_failure', {
          message: uiText("No symbols were selected for import."),
        }),
      );
      return;
    }

    const state = getState();
    const editLibrary = state.docStore.present.editLibrary;
    if (!editLibrary) {
      dispatch(
        actionSelectDialog('io_failure', {
          message: uiText("No library is currently open for editing."),
        }),
      );
      return;
    }

    const merged = mergeImportedSymbolsIntoLibrary(editLibrary, selectedSymbols);
    dispatch(actionUpdateCurrentLibrary(merged));
    dispatch(actionEditLibrarySymbol(merged.names[merged.names.length - 1]));
  };
}

function pickImportFile(): Promise<SymbolImportFile | null> {
  if (process.env.TARGET_SYSTEM === 'electron' && window.electronAPI?.openKicadImport) {
    return window.electronAPI.openKicadImport();
  }

  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.kicad_sym,.lib,.cir,.sub,.mod,.model,.spice,.sp,.spi,.inc,.txt';
    input.multiple = true;
    input.oncancel = () => resolve(null);
    input.onchange = async () => {
      try {
        const files = Array.from(input.files ?? []);
        if (!files.length) return resolve(null);
        const libraries = files.filter((file) => findImporter(file.name));
        if (libraries.length !== 1)
          throw new Error('Select one KiCad symbol library and any accompanying SPICE files.');
        const [file] = libraries;
        const companions = files.filter((entry) => entry !== file);
        if (companions.some(({ size }) => size > 8 * 1024 * 1024))
          throw new Error('An accompanying SPICE file exceeds 8 MiB.');
        const modelFiles = await Promise.all(companions.map(async (entry) => ({
          fileName: entry.name, content: await entry.text(),
        })));
        resolve({ fileName: file.name, content: await file.text(), modelFiles });
      } catch (error) {
        reject(error);
      }
    };
    input.click();
  });
}

export function importSymbolsFromFile() {
  return async (dispatch: Dispatch<any>, getState: { (): docDrawing }) => {
    try {
      const picked = await pickImportFile();
      if (!picked) {
        return;
      }

      const importer = findImporter(picked.fileName);
      if (!importer) {
        dispatch(
          actionSelectDialog('io_failure', {
            message: uiText("No importer is available for this file type."),
          }),
        );
        return;
      }

      const importedSymbols = await importer.importSymbols(
        picked.content,
        picked.fileName,
        picked.modelFiles,
      );

      if (importedSymbols.length === 0) {
        dispatch(
          actionSelectDialog('io_failure', {
            message: uiText("No symbols were found in the selected file."),
          }),
        );
        return;
      }
      trackFeature('advanced_feature_used', { feature_name: 'kicad_symbol_import' });

      const state = getState();
      const editLibrary = state.docStore.present.editLibrary;
      if (editLibrary) {
        dispatch(
          actionSelectDialog('import_library_symbol_picker', {
            symbols: importedSymbols,
          }),
        );
        return;
      }

      dispatch(
        actionSelectDialog('import_symbol_picker', {
          symbols: importedSymbols,
        }),
      );
    } catch (error) {
      dispatch(
        actionSelectDialog('io_failure', {
          message: uiText("Failed to import symbols: {{value0}}", { value0: (error) }),
        }),
      );
    }
  };
}

export function loadLibraries(
  dispatch: Dispatch,
  getState: { (): docDrawing },
) {
  // In Electron mode, libraries are loaded via the electronAPI.libraries() callback
  // during initialization (in ElectronUserManager.initialize). We should not call
  // loadConfig() here as it returns an empty library list, which would overwrite
  // the actual libraries that Electron provides.
  const inProject = () => !!getState().schematicTabs?.projectRoot;
  if (process.env.TARGET_SYSTEM === 'electron' || inProject()) return;

  const manager = libraryConfigManager();
  manager.loadConfig().then((config) => {
    if (inProject() || manager !== libraryConfigManager()) return;
    config = normalizeUserConfig(config);
    dispatch(actionUpdateConfig(config));
    const libraries: tclib[] = config.libraries.map((l) => ({
      fileId: l.id,
      name: l.name,
      modified: null as string | null,
      names: [] as tclibLibraryEntry[],
      symbols: [] as tclibSymbol[],
    }));
    dispatch(actionSetLibraryList(sortLibrariesByConfig(libraries, config)));
    libCache().then((lc) => {
      libraries.reduce(
        (p, file) =>
          p
            .then(() => lc.getLibrary(file.fileId as string))
            .then((cachedLib) => {
              // Do we have a cached version of this library?
              if (cachedLib && !inProject()) {
                dispatch(actionSetLibraryData(cachedLib));
              }

              // Now fetch the metadata for this library
              return manager
                .loadFileMetadata(file.fileId)
                .then((libMetaData) => {
                  // Has the cached version of the library changed?
                  if (
                    !libMetaData ||
                    !cachedLib ||
                    libMetaData.modifiedDate !== cachedLib?.modified
                  ) {
                    return manager
                      .loadLibrary(
                        file.fileId,
                        file.name,
                        libMetaData.modifiedDate,
                      )
                      .then((loadedLib) => {
                        if (!inProject()) dispatch(actionSetLibraryData(loadedLib));
                        lc.addLibrary(loadedLib);
                      });
                  } else {
                    return null;
                  }
                }).catch((error) => {
                  if (!inProject()) dispatch(actionSetLibraryData({ ...file, bad: true, loadError: normalizeTclibLoadError(error) }));
                });
            }),
        Promise.resolve(),
      );
    });
  }).catch((error) => dispatch(actionSelectDialog('io_failure', { message: String(error) })));
}

export function print(dispatch: Dispatch<any>, getState: { (): docDrawing }) {
  import('./print').then((module) => {
    module.pdfPrint(dispatch, getState);
  });
}

export function exportPdf(dispatch: Dispatch<any>, getState: { (): docDrawing }) {
  import('./print').then((module) => module.pdfExport(dispatch, getState));
}

export function exportSvg(
  dispatch: Dispatch<any>,
  getState: { (): docDrawing },
) {
  const state = getState();
  const sheet = state.docStore.present.drawing.sheets[0];
  const fileName = state.altStore.file?.name
    ? `${state.altStore.file.name.replace(/\.[^.]+$/, '')}.svg`
    : 'drawing.svg';

  const svg = (
    <TPrintSheet
      items={sheet.items}
      page_size={sheet.details.page_size}
      details={sheet.details}
      options={sheet.options}
      images={sheet.images}
      hatches={sheet.hatches}
    />
  );

  const element = document.createElement('div');
  const root = createRoot(element);
  let markup: string;
  try {
    flushSync(() => root.render(svg));
    markup = new XMLSerializer().serializeToString(element.children[0]);
  } finally {
    root.unmount();
  }

  const blob = new Blob(
    [
      '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n' +
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n' +
      markup,
    ],
    { type: 'image/svg+xml' },
  );

  if (process.env.TARGET_SYSTEM === 'electron' && window.electronAPI?.saveSvg) {
    blob.text().then((content) => {
      window.electronAPI.saveSvg({ content, name: fileName });
    });
    return;
  }

  const url = URL.createObjectURL(blob);
  openExternalUrl(url);
}

export function importImageFromFile() {
  return async (dispatch: Dispatch<any>) => {
    if (
      process.env.TARGET_SYSTEM === 'electron' &&
      window.electronAPI?.openImageImport
    ) {
      try {
        const picked = await window.electronAPI.openImageImport();
        if (!picked) return;
        const data = Uint8Array.from(atob(picked.content), (character) =>
          character.charCodeAt(0),
        );
        const file = new File([data], picked.fileName, { type: picked.mime });
        dispatch(imageFile(file, null));
      } catch {
        dispatch(
          actionSelectDialog('io_failure', {
            message: uiText("Could not open the image file."),
          }),
        );
      }
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.hidden = true;
    input.oncancel = () => input.remove();
    input.onchange = () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      dispatch(imageFile(file, null));
    };
    document.body.appendChild(input);
    input.click();
  };
}

export function imageFile(
  file: File | Blob,
  pos: Coordinate,
  imgType = file.type === 'image/png'
    ? 'PNG'
    : file.type === 'image/jpeg'
    ? 'JPEG'
    : '',
) {
  return (dispatch: Dispatch<any>, getState: { (): docDrawing }) => {
    const failed = () =>
      dispatch(
        actionSelectDialog('io_failure', {
          message:
            uiText("Could not read the image. Select an image format supported by your browser."),
        }),
      );
    const reader = new FileReader();
    reader.onerror = failed;
    reader.onload = (event) => {
      const img = new Image();
      img.onerror = failed;
      img.onload = () => {
        try {
          let data = event.target.result as string;
          let type = imgType;
          let dataSize = file.size;
          if (type !== 'PNG' && type !== 'JPEG') {
            // TinyCAD stores PNG/JPEG bitmaps. Decode other browser-supported
            // formats and capture a still frame, preserving transparency.
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const context = canvas.getContext('2d');
            if (!context) throw new Error('Image conversion unavailable.');
            context.drawImage(img, 0, 0);
            data = canvas.toDataURL('image/png');
            if (!data.startsWith('data:image/png;base64,'))
              throw new Error('Image conversion failed.');
            dataSize = atob(data.split(',')[1]).length;
            type = 'PNG';
          }
          const present = getState().docStore.present;
          const index =
            present.editSymbol && !present.heterogeneous
              ? 0
              : present.view.selected_sheet;
          const sheet = present.drawing.sheets[index];
          if (!sheet) return;
          const location =
            pos ??
            present.view.contextMenuLastPoint ??
            ([
              sheet.details.page_size[0] / 2,
              sheet.details.page_size[1] / 2,
            ] as Coordinate);
          dispatch(
            actionAddImage(
              data,
              type,
              dataSize,
              [img.naturalWidth, img.naturalHeight],
              location,
            ),
          );
        } catch {
          failed();
        }
      };
      img.src = event.target.result as string;
    };
    reader.readAsDataURL(file);
  };
}

export interface WebUserModel {
  provider: string;
  email: string;
  displayName: string;
}

export function logWebUser(user: WebUserModel) {
  // It is not that important to us if this fails...
  void fetch(`${apiServer}/api/Account/webUser`, {
    credentials: 'include',
    mode: 'cors',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(user),
  }).catch(() => {});
}

let lastWindowLaunchTime = 0;

export function selectAllInDrawing(state: docDrawing): boolean {
  return !state.altStore.show_dialogue &&
    state.altStore.activeSheets.some((sheet) => sheet.selectAll());
}

export function handleMenuCommand(command: string) {
  return (dispatch: Dispatch<any>, getState: { (): docDrawing }) => {
    const state = getState();
    const editLibrary = state.docStore.present.editLibrary;

    if (command.startsWith('pcb-menu:')) {
      window.dispatchEvent(new CustomEvent(boardMenuCommand, { detail: command.slice(9) }));
      return;
    }
    if (command === 'file-save' || command === 'file-save-as') {
      if (!window.dispatchEvent(new CustomEvent(saveActiveBoard, { cancelable: true, detail: command === 'file-save-as' }))) return;
    }
    if (command === 'edit-undo' || command === 'edit-redo') {
      if (!window.dispatchEvent(new CustomEvent(boardHistoryCommand, { cancelable: true, detail: command === 'edit-undo' ? 'undo' : 'redo' }))) return;
    }
    if (command === 'view-zoom-in' || command === 'view-zoom-out') {
      if (!window.dispatchEvent(new CustomEvent(boardZoomCommand, { cancelable: true, detail: command === 'view-zoom-in' ? 'in' : 'out' }))) return;
    }
    switch (command) {
      case 'file-new':
        if (editLibrary) {
          const now = Date.now();
          if (now - lastWindowLaunchTime < 1000) {
            return;
          }
          lastWindowLaunchTime = now;
          if (process.env.TARGET_SYSTEM === 'electron') {
            window.electronAPI.openNewWindow('');
          } else {
            openCurrentAppUrl();
          }
        } else {
          dispatch(fileNew() as any);
        }
        break;
      case 'file-open-example':
        dispatch(actionSelectDialog('open_example', null));
        break;
      case 'file-new-pcb':
        if (state.schematicTabs?.projectRoot && !window.dispatchEvent(new Event(newProjectBoard, { cancelable: true }))) break;
        if (editLibrary) openCurrentAppUrl(new URLSearchParams({ workspace: 'pcb' }));
        else void import('./boardWorkspace').then(({ newStandaloneBoard }) =>
          showOpenedBoard(newStandaloneBoard()),
        ).catch((error) => dispatch(actionSelectDialog('io_failure', { message: String(error) })));
        break;
      case 'file-new-footprint-library':
        window.dispatchEvent(new Event(editFootprintLibrary));
        break;
      case 'file-open':
        dispatch(fileOpen() as any);
        break;
      case 'file-save':
        if (state.docStore.present.view.selected_sheet === -1) {
          dispatch(saveBom(false) as any);
        } else if (editLibrary) {
          dispatch(librarySave as any);
        } else {
          dispatch(fileSave as any);
        }
        break;
      case 'file-save-without-results':
        dispatch(fileSaveWithoutResults as any);
        break;
      case 'file-save-as':
        if (state.docStore.present.view.selected_sheet === -1) {
          dispatch(saveBom(true) as any);
        } else if (editLibrary) {
          dispatch(librarySaveAs as any);
        } else {
          dispatch(fileSaveAs as any);
        }
        break;
      case 'file-print':
        dispatch(print as any);
        break;
      case 'file-export-svg':
        dispatch(exportSvg as any);
        break;
      case 'file-export-pdf':
        dispatch(exportPdf as any);
        break;
      // Edit
      case 'edit-undo':
        dispatch(ActionCreators.undo());
        break;
      case 'edit-redo':
        dispatch(ActionCreators.redo());
        break;
      case 'edit-select-all':
        if (!selectAllInDrawing(state)) {
          document.execCommand('selectAll');
        }
        break;
      case 'edit-rotate-left':
        dispatch(actionCommand('rotate_left'));
        break;
      case 'edit-rotate-right':
        dispatch(actionCommand('rotate_right'));
        break;
      case 'edit-flip-h':
        dispatch(actionCommand('mirror_h'));
        break;
      case 'edit-flip-v':
        dispatch(actionCommand('mirror_v'));
        break;
      // View
      case 'view-explanation':
        if (!state.docStore.present.editSymbol && !editLibrary && state.altStore.exampleExplanation) {
          dispatch({ type: 'example/explanation', visible: !state.altStore.exampleExplanationVisible });
        }
        break;
      case 'view-show-charts':
        if (!state.docStore.present.editSymbol && !editLibrary) {
          dispatch({ type: 'simulation/panel', visible: !state.altStore.simulationPanelVisible });
        }
        break;
      case 'view-zoom-in':
        dispatch(actionCommand('zoom_in'));
        break;
      case 'view-zoom-out':
        dispatch(actionCommand('zoom_out'));
        break;
      // Tools
      case 'tools-auto-layout': {
        const present = state.docStore.present;
        const sheet = present.drawing.sheets[present.view.selected_sheet];
        if (!present.editSymbol && !editLibrary && sheet && sheet.kind !== 'simulation') {
          dispatch(actionSelectDialog('auto_layout', null));
        }
        break;
      }
      case 'tools-annotate':
        dispatch(actionSelectDialog('annotate', null));
        break;
      case 'tools-bom':
        dispatch(actionSelectDialog('bom_columns', null));
        break;
      case 'tools-netlist':
        dispatch(actionSelectDialog('netlist', null));
        break;
      case 'tools-spice':
        dispatch(saveNetlist('SPICE', true) as any);
        break;
      case 'tools-vhdl':
        dispatch(saveNetlist('VHDL', false) as any);
        break;
      case 'import-kicad-symbols':
        dispatch(importSymbolsFromFile() as any);
        break;
      case 'import-image':
        dispatch(importImageFromFile() as any);
        break;
      case 'tools-drc':
        dispatch(actionSelectDialog('drc', null));
        break;
      case 'tools-new-lib':
        if (process.env.TARGET_SYSTEM === 'electron') {
          window.electronAPI.openNewWindow('new');
        } else {
          const qp = new URLSearchParams();
          qp.set('action', 'new-library');
          openCurrentAppUrl(qp);
        }
        break;
      case 'settings-design-details':
        dispatch(actionSelectDialog('design_details', null));
        break;
      case 'settings-page-size':
        dispatch(actionSelectDialog('page_size', null));
        break;
      case 'settings-settings':
        if (window.dispatchEvent(new CustomEvent(boardMenuCommand, { cancelable: true, detail: 'settings' })))
          dispatch(actionSelectDialog('settings', null));
        break;
      case 'settings-symbol-property-fonts':
        dispatch(actionSelectDialog('symbol_property_font_defaults', null));
        break;
      case 'settings-colours':
        dispatch(actionSelectDialog('colours', null));
        break;
      // Help
      case 'help-discord':
        openExternalUrl('https://discord.gg/bdXnjhrSYQ');
        break;
      case 'help-help':
        dispatch(
          actionMenuBrowserOpen(
            tinycadUrl('/Online/Home'),
            'Help',
          ),
        );
        break;
      case 'help-about':
        dispatch(actionSelectDialog('about', null));
        break;
    }
  };
}

export function handleMenuCommandWithData(command: string, data: any) {
  return (dispatch: Dispatch<any>, getState: { (): docDrawing }) => {
    switch (command) {
      case 'file-open-recent':
        // data contains { name: string, id: string }
        if (data?.id) {
          const now = Date.now();
          if (now - lastWindowLaunchTime < 1000) {
            return;
          }
          lastWindowLaunchTime = now;
          dispatch(openRecentDrawing({ name: data.name, id: data.id }) as any);
        }
        break;
    }
  };
}
