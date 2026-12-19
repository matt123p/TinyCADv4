import i18n from '../../i18n';
import { rememberBrowserDrawing } from '../recentBrowserDrawings';
import { isFileInProject } from './projectMembership';
import { workspaceParent } from './workspacePaths';
import { openCurrentAppUrl } from '../../util/navigation';
import { loadWorkspaceStartupMode } from '../projectMode';
import { ActionCreators } from 'redux-undo';
import type { Dispatch } from 'redux';
import {
  actionEditLibrary,
  actionSelectDialog,
  actionSetFileData,
  userLoginOK,
} from '../../state/dispatcher/AppDispatcher';
import type {
  CurrentFile,
  UserConfig,
} from '../../state/stores/altStoreReducer';
import type { FileIdType, UserManager } from '../files';
import { normalizeUserConfig } from '../libraryConfig';
import { projectRequest, readProjectDrawing } from '../projects';
import { openProjectDrawing, projectFilesChanged } from '../projectStorage';
import { showOpenedBoard, pcbOutsideProject } from '../boardWorkspaceEvents';
import { isBoardFile, isDrawingFile } from '../../../shared/drawingFiles';
import type { tclib } from '../../model/tclib';
import { pickWorkspace } from './browserWorkspace';
import { serverStorage } from './serverStorage';
import { providerOf, type BrowserStorageProvider } from '../cloud/storageProvider';

const libraryName = (name: string) => /\.tclib$/i.test(name);

export async function openWorkspaceFile(
  dispatch: Dispatch,
  recent?: CurrentFile,
  newLibraryTab = false,
  project?: string,
  provider?: BrowserStorageProvider,
  beforeOpen = () => true,
) {
  const selected =
    typeof recent?.id === 'string'
      ? {
          id: recent.id,
          name: recent.name,
          folder: recent.folderId ?? workspaceParent(recent.id),
        }
      : await pickWorkspace({
          mode: 'open',
          provider,
          title: i18n.t('browserStorage.openFile'),
          start: process.env.TARGET_SYSTEM === 'web' &&
            (provider ?? 'google') !== (providerOf(project) ?? 'google') ? undefined : project,
          accept: (name) => isDrawingFile(name) || isBoardFile(name) || libraryName(name),
        });
  if (!selected) return;
  if (isBoardFile(selected.name)) {
    if (project && !isFileInProject(project, selected.id)) throw new Error(pcbOutsideProject);
    if (!project) {
      const { openStandaloneBoard } = await import('../boardWorkspace');
      const { data, version } = await projectRequest({ operation: 'read', id: selected.id });
      const file = { id: selected.id, name: selected.name, folderId: selected.folder, projectVersion: version };
      const session = await openStandaloneBoard(data, file);
      if (!beforeOpen()) return;
      showOpenedBoard(session, selected.id);
      dispatch(rememberBrowserDrawing(file) as any);
      return;
    }
  }
  if (project && !isFileInProject(project, selected.id)) {
    openCurrentAppUrl(new URLSearchParams({ [libraryName(selected.name) ? 'library' : 'file']: selected.id }));
    return;
  }
  if (!beforeOpen()) return;
  if (libraryName(selected.name)) {
    if (newLibraryTab) {
      openCurrentAppUrl(new URLSearchParams({ library: selected.id }));
      return;
    }
    const { data, version } = await projectRequest({
      operation: 'read',
      id: selected.id,
    });
    const { loadTcLibrary } = await import('../tclib');
    const library: tclib = data.length
      ? await loadTcLibrary(
          selected.id,
          selected.name,
          version,
          new Uint8Array(data).buffer,
        )
      : {
          fileId: selected.id,
          name: selected.name,
          modified: version,
          names: [],
          symbols: [],
        };
    dispatch(
      actionEditLibrary(library, selected.name, selected.id, selected.folder),
    );
    dispatch(
      actionSetFileData(
        selected.name,
        selected.id,
        selected.folder,
        0,
        version,
      ),
    );
    return;
  }
  if (
    project &&
    !window.dispatchEvent(
      new CustomEvent(openProjectDrawing, {
        detail: selected,
        cancelable: true,
      }),
    )
  )
    return;
  if (isBoardFile(selected.name)) throw new Error(pcbOutsideProject);
  dispatch(await readProjectDrawing(selected));
  dispatch(ActionCreators.clearHistory());
  dispatch(rememberBrowserDrawing({ ...selected, folderId: selected.folder }, !!project) as any);
}

export async function saveWorkspaceFile(
  data: Uint8Array,
  file: CurrentFile,
  mediaType?: string,
  provider?: BrowserStorageProvider,
) {
  let id = typeof file.id === 'string' ? file.id : undefined;
  let folder = typeof file.folderId === 'string' ? file.folderId : undefined;
  let name = file.name;
  let version = file.projectVersion;
  if (!id || id.split('/').pop() !== name) {
    const extension = name.toLowerCase().match(/\.[^.]+$/)?.[0];
    const destination = await pickWorkspace({
      mode: 'save',
      provider: provider ?? providerOf(folder),
      title: i18n.t('browserStorage.saveFile'),
      start: folder,
      name,
      accept: extension
        ? (value) => value.toLowerCase().endsWith(extension)
        : undefined,
    });
    if (!destination) throw undefined;
    ({ folder, name } = destination);
    id = destination.existing?.id;
    version = destination.version;
  }
  folder ??= id
    ? workspaceParent(id)
    : (await projectRequest({ operation: 'root' }, provider)).id;
  const result = await projectRequest({
    operation: 'write',
    id,
    folder,
    name,
    version,
    data,
    mediaType,
  });
  window.dispatchEvent(new Event(projectFilesChanged));
  return { ...result, folderId: folder };
}

export async function readWorkspaceLibrary(id: FileIdType, name: string, modified: string) {
  const result = await projectRequest({ operation: 'read', id: String(id) });
  if (!result.data.length)
    return { fileId: id, name, modified, names: [], symbols: [] };
  const { loadTcLibrary } = await import('../tclib');
  return loadTcLibrary(
    id,
    name,
    modified,
    new Uint8Array(result.data).buffer,
  );
}

export class ServerUserManager implements UserManager {
  async initialize(dispatch: Dispatch) {
    try {
      await projectRequest({ operation: 'root' });
      await loadWorkspaceStartupMode();
      dispatch(
        userLoginOK({
          id: 'workspace',
          email: null,
          name: null,
          imageUrl: null,
        }),
      );
      const params = new URLSearchParams(window.location.search);
      const id = params.get('file') ?? params.get('library');
      if (id)
        await openWorkspaceFile(dispatch, {
          id,
          name: id.split('/').pop(),
          folderId: workspaceParent(id),
        });
      else if (params.get('action') === 'new-library') {
        const library: tclib = {
          fileId: null,
          modified: null,
          name: 'Library1.tclib',
          names: [],
          symbols: [],
        };
        dispatch(actionEditLibrary(library, library.name, null, null));
      }
    } catch (error) {
      dispatch(actionSelectDialog('io_failure', { message: String(error) }));
      dispatch(
        userLoginOK({
          id: 'workspace',
          email: null,
          name: null,
          imageUrl: null,
        }),
      );
    }
  }

  async login() {}

  fileOpen(dispatch: Dispatch, file?: CurrentFile, project?: string) {
    void openWorkspaceFile(dispatch, file, true, project).catch((error) =>
      dispatch(actionSelectDialog('io_failure', { message: String(error) })),
    );
  }

  saveFile(data: string | Uint8Array, file: CurrentFile) {
    return saveWorkspaceFile(
      typeof data === 'string' ? new TextEncoder().encode(data) : data,
      file,
    );
  }

  async saveLibrary(library: tclib, file: CurrentFile) {
    const { saveTcLibrary } = await import('../tclib');
    return saveWorkspaceFile(
      new Uint8Array(await saveTcLibrary(library)),
      file,
    );
  }

  loadLibrary(id: FileIdType, name: string, modified: string) {
    return readWorkspaceLibrary(id, name, modified);
  }

  async loadFileMetadata(id: FileIdType) {
    const modifiedDate = await projectRequest({
      operation: 'fingerprint',
      id: String(id),
    });
    return { modifiedDate };
  }

  async renameFile(name: string, id: FileIdType) {
    if (!id) return true;
    if (typeof id !== 'string') return false;
    const folder = workspaceParent(id);
    await projectRequest({
      operation: 'rename',
      id,
      from: folder,
      folder,
      name,
      directory: false,
    });
    window.dispatchEvent(new Event(projectFilesChanged));
    return true;
  }

  async loadConfig() {
    return normalizeUserConfig(
      await serverStorage({ operation: 'load-config' }),
    );
  }

  async saveConfig(config: UserConfig) {
    const request = { operation: 'save-config', config };
    await serverStorage(request);
  }

  private configQueue = Promise.resolve();

  updateConfig(change: (config: UserConfig) => UserConfig) {
    const result = this.configQueue.then(async () => {
      const config = await this.loadConfig();
      const updated = change(config);
      if (updated !== config) await this.saveConfig(updated);
    });
    this.configQueue = result.catch(() => {});
    return result;
  }
}
