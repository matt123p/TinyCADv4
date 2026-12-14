import i18n from '../../i18n';
import { rememberBrowserDrawing } from '../recentBrowserDrawings';
import { DriveWorkspace } from './driveWorkspace';
import { openWorkspaceFile, saveWorkspaceFile } from '../workspace/workspaceFiles';
import { normalizeUserConfig } from '../libraryConfig';
import { drawingFileName, isCompressedDrawing, drawingMimeType } from '../../../shared/drawingFiles.js';
import { decodeDrawing } from '../dsnCodec';
import { Dispatch } from 'redux';
import { ActionCreators } from 'redux-undo';
import { tclib } from '../../model/tclib';
import {
  actionEditLibrary,
  actionSetDocument,
  actionSetFileData,
} from '../../state/dispatcher/AppDispatcher';
import {
  CurrentFile,
  CurrentUser,
  UserConfig,
} from '../../state/stores/altStoreReducer';
import { googleFileFetch } from '../cloud/cloudSession';

export class GoogleUserManager {
  readonly workspace = new DriveWorkspace(() => this.accountId, () => this.loadConfig(), googleFileFetch);

  constructor(readonly account: CurrentUser) {}

  get accountId() {
    return this.account.id;
  }

  // Handle files launched from Google Drive or another TinyCAD tab.
  async loadFileOrNew(dispatch: Dispatch) {
    // Is there a file URL?
    const urlParams = new URLSearchParams(window.location.search);
    const library = urlParams.get('library');
    if (library) return openWorkspaceFile(dispatch, { id: library, name: library.split('/').pop() });
    if (urlParams.get('action') === 'new-library') {
      const library = this.newLibrary();
      dispatch(actionEditLibrary(library, library.name, null, null));
      return;
    }
    const stateParam = urlParams.get('state');
    if (stateParam) {
      const state = JSON.parse(stateParam);

      switch (state.action) {
        case 'open': {
          const id = state.ids[0];
          const meta = await this.loadFileMetadata(id);
          const workspacePath = await this.workspace.pathFor(id).catch((): undefined => undefined);
          if (workspacePath) return openWorkspaceFile(dispatch, { id: workspacePath, name: meta.title });
          if (/\.tclib$/i.test(meta.title)) {
            const library = await this.loadLibrary(id, meta.title, meta.modifiedTime);
            dispatch(actionEditLibrary(library, meta.title, id, null));
          } else {
            const [, bytes] = await this.loadFileArrayBuffer(id);
            dispatch(actionSetDocument(await decodeDrawing(bytes), meta.title, id, null));
            dispatch(rememberBrowserDrawing({ id, name: meta.title }) as any);
            dispatch(ActionCreators.clearHistory());
          }
          return;
        }
        case 'create':
          dispatch(actionSetFileData('tCad1.dsn', null, await this.workspace.pathFor(state.folderId).catch((): undefined => undefined) ?? null, 0));
          return;
        case 'newlib':
          const lib = this.newLibrary();
          dispatch(actionEditLibrary(lib, lib.name, null, null));
          return;
      }
    }

    // Create a new file
    dispatch(actionSetFileData('tCad1.dsn', null, null, 0));
  }

  async loadFileMetadata(fileId: string) {
    fileId = await this.workspace.driveId(fileId);
    return googleFileFetch(`https://www.googleapis.com/drive/v2/files/${fileId}`, {
    }).then((response) => response.json());
  }

  loadFileText(fileId: string) {
    if (!fileId) {
      return Promise.resolve(null);
    }
    return (
      // now load the file's actual contents
      googleFileFetch(`https://www.googleapis.com/drive/v2/files/${fileId}?alt=media`, {
      }).then((response) => response.text())
    );
  }

  async loadFileArrayBuffer(fileId: string) {
    fileId = await this.workspace.driveId(fileId);
    return Promise.all(
      // Load the metadata
      [
        googleFileFetch(`https://www.googleapis.com/drive/v2/files/${fileId}`, {
        }).then((response) => response.json()),

        // now load the file's actual contents
        googleFileFetch(`https://www.googleapis.com/drive/v2/files/${fileId}?alt=media`, {
        }).then((response) => response.arrayBuffer()),
      ],
    );
  }

  saveFile(xml: string | Uint8Array, file: CurrentFile): Promise<any> {
    const name = drawingFileName(file.name, isCompressedDrawing(xml));
    if (typeof file.id === 'string' && !file.id.startsWith('/'))
      return this.saveFileInternal(xml, { ...file, name }, drawingMimeType(xml));
    return saveWorkspaceFile(typeof xml === 'string' ? new TextEncoder().encode(xml) : xml, { ...file, name }, drawingMimeType(xml));
  }

  async exportFolders(drawingId?: string) {
    drawingId = await this.workspace.driveId(drawingId);
    const folders: { id: string; name: string }[] = [];
    const preferred = drawingId ? googleFileFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(drawingId)}?fields=parents`,
    ).then(async (response) => response.ok ? (await response.json()).parents?.[0] : undefined)
      .catch((): undefined => undefined) : Promise.resolve(undefined);
    let page: string | undefined;
    do {
      const params = new URLSearchParams({
        q: "mimeType = 'application/vnd.google-apps.folder' and trashed = false",
        fields: 'nextPageToken,files(id,name,capabilities(canAddChildren))',
        pageSize: '100',
        orderBy: 'name',
      });
      if (page) params.set('pageToken', page);
      const response = await googleFileFetch('https://www.googleapis.com/drive/v3/files?' + params);
      if (!response.ok) throw new Error(i18n.t('browserStorage.driveRequestFailed', { status: response.status }));
      const result: {
        files?: { id: string; name: string; capabilities?: { canAddChildren?: boolean } }[];
        nextPageToken?: string;
      } = await response.json();
      folders.push(...(result.files ?? []).filter(({ capabilities }) => capabilities?.canAddChildren));
      page = result.nextPageToken;
    } while (page);
    return { folders, preferred: await preferred };
  }

  async saveExport(text: string, destination: { id?: string; name: string; folderId?: string }, mime: string) {
    const result = await this.saveFileInternal(text, {
      name: destination.name,
      id: destination.id,
      folderId: destination.folderId,
    }, mime);
    if (typeof result.id !== 'string' || !result.id) throw new Error(i18n.t('browserStorage.driveInvalidResponse'));
    return { id: result.id as string, name: result.name as string, folderId: destination.folderId };
  }

  private saveFileInternal(
    xml: string | Uint8Array,
    file: CurrentFile,
    mimeType: string,
  ): Promise<any> {
    const boundary = 'tinycad-' + crypto.randomUUID();
    const metadata = {
      name: file.name,
      mimeType,
      ...(!file.id && file.folderId ? { parents: [file.folderId] } : {}),
    };
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
      `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
      typeof xml === 'string' ? xml : new Uint8Array(xml).buffer,
      `\r\n--${boundary}--\r\n`,
    ]);
    const suffix = file.id ? '/' + encodeURIComponent(String(file.id)) : '';
    return googleFileFetch(
      `https://www.googleapis.com/upload/drive/v3/files${suffix}?uploadType=multipart&fields=id,name,mimeType`,
      {
        method: file.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
        body,
      },
    ).then(async (response) => {
      if (!response.ok) throw new Error(i18n.t('browserStorage.driveRequestFailed', { status: response.status }));
      const result = await response.json();
      return { ...result, name: result.name || file.name, mimeType: result.mimeType || mimeType };
    });
  }

  saveFileArrayBuffer(data: ArrayBuffer, file: CurrentFile): Promise<any> {
    return this.saveFileInternal(new Uint8Array(data), file, 'application/octet-stream');
  }

  async renameFile(title: string, fileId: string): Promise<boolean> {
    fileId = await this.workspace.driveId(fileId);
    if (fileId) {
      const update = {
        name: title,
      };

      return googleFileFetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
        method: 'PATCH',
        headers: new Headers({
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify(update),
      }).then((response) => response.status === 200);
    } else {
      return Promise.resolve(true);
    }
  }

  loadLibrary(fileId: string, name: string, modified: string): Promise<tclib> {
    return this.loadFileArrayBuffer(fileId).then(async ([, data]) => {
      if (!data.byteLength) return { fileId, name, modified, names: [], symbols: [] };
      const { loadTcLibrary } = await import('../tclib');
      return loadTcLibrary(fileId, name, modified, data);
    });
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

  async saveLibrary(lib: tclib, file: CurrentFile): Promise<any> {
    const { saveTcLibrary } = await import('../tclib');
    const data = await saveTcLibrary(lib);
    if (typeof file.id === 'string' && !file.id.startsWith('/'))
      return this.saveFileArrayBuffer(data, file);
    return saveWorkspaceFile(new Uint8Array(data), file);
  }

  saveConfig(config: UserConfig): Promise<void> {
    return this.saveFileInternal(
      JSON.stringify(config),
      {
        name: 'config.json',
        folderId: 'appDataFolder',
        id: config.fileId,
      },
      'application/json',
    );
  }

  loadConfig(): Promise<UserConfig> {
    const query = new URLSearchParams();
    query.append(
      'q',
      "name = 'config.json' and mimeType = 'application/json' and trashed = false",
    );
    query.append('fields', 'files(id, kind, name, modifiedTime)');
    query.append('spaces', 'appDataFolder');

    return googleFileFetch(
      `https://www.googleapis.com/drive/v3/files?${query.toString()}`,
      {
        method: 'GET',
      },
    )
      .then((response) => (response.status === 200 ? response.json() : null))
      .then((json): Promise<UserConfig> | UserConfig => {
        if (json?.files.length > 0) {
          return this.loadFileText(json?.files[0].id).then((config) => {
            return normalizeUserConfig({ ...JSON.parse(config), fileId: json?.files[0].id });
          });
        } else {
          return normalizeUserConfig({ fileId: null, libraries: [], libraryFolders: [] });
        }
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
