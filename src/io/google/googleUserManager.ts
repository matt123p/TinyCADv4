import { rememberBrowserDrawing } from '../recentBrowserDrawings';
import { DriveWorkspace } from './driveWorkspace';
import { openWorkspaceFile, saveWorkspaceFile } from '../workspace/workspaceFiles';
import { actionSelectDialog } from '../../state/dispatcher/AppDispatcher';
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
  userLoginLoginError,
  userLoginOK,
} from '../../state/dispatcher/AppDispatcher';
import {
  CurrentFile,
  CurrentUser,
  UserConfig,
} from '../../state/stores/altStoreReducer';
import { logWebUser, UserManager } from '../files';

// The Browser API Key obtained from the Google API Console.
const getGoogleClientId = () => {
  const envId =
    process.env.NODE_ENV === 'development'
      ? process.env.GOOGLE_CLIENT_ID_DEV
      : process.env.GOOGLE_CLIENT_ID_PROD;

  if (!envId) {
    throw new Error(
      'Missing Google client ID. Set GOOGLE_CLIENT_ID_DEV/GOOGLE_CLIENT_ID_PROD in your secrets file.',
    );
  }

  return envId;
};

export class GoogleUserManager implements UserManager {
  readonly workspace = new DriveWorkspace(() => this.getToken(), () => this.getUser()?.id, () => this.loadConfig());

  // Scope to use to access user's Drive items.
  public scope = [
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/drive.install',
    'https://www.googleapis.com/auth/drive.appdata',
  ];

  public initialize(dispatch: Dispatch): Promise<void> {
    return this.signin(dispatch).then(
      () => {
        return this.loadFileOrNew(dispatch).catch((error) => {
          dispatch(actionSelectDialog('io_failure', { message: String(error) }));
        });
      },
      () => {
        dispatch(
          userLoginLoginError(
            'Cannot load Google API - Turn off any Ad Blockers',
          ),
        );
      },
    );
  }

  public login() {
    return Promise.resolve();
  }

  public fileOpen(dispatch: Dispatch, file?: CurrentFile, project?: string) {
    void openWorkspaceFile(dispatch, file, true, project).catch((error) =>
      dispatch(actionSelectDialog('io_failure', { message: String(error) })));
  }

  // Sign in the user to Google and make sure they are correctly
  // authorized.
  private signin(dispatch: Dispatch) {
    return new Promise<void>((resolve, reject) => {
      if (!window.gapi?.load) {
        // Failed to load Google API
        reject();
        return;
      }

      window.gapi.load('auth2', () => {
        gapi.auth2
          .init({
            client_id: getGoogleClientId(),
            scope: this.scope.join(' '),
          })
          .then(() => {
            const auth2 = gapi.auth2.getAuthInstance();
            return auth2.signIn();
          })
          .then(
            () => {
              const user = this.getUser();
              dispatch(userLoginOK(user));
              logWebUser({
                provider: 'google',
                email: user.email,
                displayName: user.name,
              });
              resolve();
            },
            (error: any) => {
              const user = this.getUser();
              if (user) {
                dispatch(userLoginOK(user));
                logWebUser({
                  provider: 'google',
                  email: user.email,
                  displayName: user.name,
                });
                resolve();
              } else {
                reject();
              }
            },
          );
      });
    });
  }

  private getUser() {
    const auth2 = gapi.auth2?.getAuthInstance();
    const profile = auth2?.currentUser?.get().getBasicProfile();
    if (profile) {
      return {
        id: profile.getId(),
        name: profile.getName(),
        imageUrl: profile.getImageUrl(),
        email: profile.getEmail(),
      } as CurrentUser;
    }

    return null;
  }

  // Load the file from Google
  private async loadFileOrNew(dispatch: Dispatch) {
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

      // Tidy up the URL
      // window.history.replaceState(null, '', window.location.href.split('?')[0]);

      // Determine the action
      // console.log(state);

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

  private getToken() {
    return gapi.auth2.getAuthInstance().currentUser.get().getAuthResponse(true)
      .access_token;
  }

  async loadFileMetadata(fileId: string) {
    fileId = await this.workspace.driveId(fileId);
    return fetch(`https://www.googleapis.com/drive/v2/files/${fileId}`, {
      headers: new Headers({
        Authorization: `Bearer ${this.getToken()}`,
      }),
    }).then((response) => response.json());
  }

  loadFileText(fileId: string) {
    if (!fileId) {
      return Promise.resolve(null);
    }
    return (
      // now load the file's actual contents
      fetch(`https://www.googleapis.com/drive/v2/files/${fileId}?alt=media`, {
        headers: new Headers({
          Authorization: `Bearer ${this.getToken()}`,
        }),
      }).then((response) => response.text())
    );
  }

  async loadFileArrayBuffer(fileId: string) {
    fileId = await this.workspace.driveId(fileId);
    return Promise.all(
      // Load the metadata
      [
        fetch(`https://www.googleapis.com/drive/v2/files/${fileId}`, {
          headers: new Headers({
            Authorization: `Bearer ${this.getToken()}`,
          }),
        }).then((response) => response.json()),

        // now load the file's actual contents
        fetch(`https://www.googleapis.com/drive/v2/files/${fileId}?alt=media`, {
          headers: new Headers({
            Authorization: `Bearer ${this.getToken()}`,
          }),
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
    const headers = { Authorization: `Bearer ${this.getToken()}` };
    const folders: { id: string; name: string }[] = [];
    const preferred = drawingId ? fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(drawingId)}?fields=parents`,
      { headers },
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
      const response = await fetch('https://www.googleapis.com/drive/v3/files?' + params, { headers });
      if (!response.ok) throw new Error(`Unable to list Drive folders (${response.status}).`);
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
    if (typeof result.id !== 'string' || !result.id) throw new Error('Drive did not return a saved file ID.');
    return { id: result.id as string, name: result.name as string, folderId: destination.folderId };
  }

  private saveFileInternal(
    xml: string | Uint8Array,
    file: CurrentFile,
    mimeType: string,
  ): Promise<any> {
    const headers = new Headers({
      Authorization: `Bearer ${this.getToken()}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': mimeType,
    });
    const metadata = { name: file.name, mimeType, ...(!file.id && file.folderId ? {parents:[file.folderId]} : {}) };
    const suffix = file.id ? `/${file.id}` : '';
    // Include name, MIME type and content in the same resumable upload,
    // including when a drawing changes between .dsn and .dzn.
    return fetch(`https://www.googleapis.com/upload/drive/v3/files${suffix}?uploadType=resumable&fields=id,name,mimeType`, {
      method: file.id ? 'PATCH' : 'POST', headers, body: JSON.stringify(metadata),
    }).then(async response => {
      if (!response.ok) throw new Error(`Unable to start Drive upload (${response.status}).`);
      const location = response.headers.get('Location');
      if (!location || !/^https:\/\/(?:www\.)?googleapis\.com\//.test(location)) throw new Error('Drive returned an invalid upload location.');
      const uploaded = await fetch(location, {method:'PUT',headers:{Authorization:`Bearer ${this.getToken()}`,'Content-Type':mimeType},body:typeof xml === 'string' ? xml : new Blob([new Uint8Array(xml).buffer])});
      if (!uploaded.ok) throw new Error(`Drive upload failed (${uploaded.status}).`);
      const result = await uploaded.json();
      return {...result,name:result.name || file.name,mimeType:result.mimeType || mimeType};
    });
  }

  saveFileArrayBuffer(data: ArrayBuffer, file: CurrentFile): Promise<any> {
    // Does this file already exist?
    if (!file?.id) {
      // Create a new file
      const title = file.name.split('.')[0];
      const headers = new Headers();
      headers.append('Authorization', `Bearer ${this.getToken()}`);
      headers.append('Content-Type', 'application/json');

      const meta = {
        title: title,
        name: file.name,
        mimeType: 'application/octet-stream',
        parents: file?.folderId ? [file?.folderId] : undefined,
      };

      return fetch(`https://www.googleapis.com/drive/v3/files`, {
        method: 'POST',
        headers,
        body: JSON.stringify(meta),
      })
        .then((r) => r.json())
        .then((response) => {
          if (response.id) {
            return this.saveFileArrayBuffer(data, {
              name: file.name,
              id: response.id,
              folderId: file.folderId,
            });
          } else {
            return null;
          }
        });
    }

    const headers = new Headers();
    headers.append('Authorization', `Bearer ${this.getToken()}`);
    headers.append('Content-Type', 'application/octet-stream');
    headers.append('Content-Length', data.byteLength.toString());

    return fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${file.id}?uploadType=media`,
      {
        method: 'PATCH',
        headers,
        body: data,
      },
    )
      .then((r) => r.json())
      .then((data) => {
        if (data.error) {
          throw new Error(data.error.message || 'Drawing upload failed.');
        }

        return data;
      });
  }

  async renameFile(title: string, fileId: string): Promise<boolean> {
    fileId = await this.workspace.driveId(fileId);
    if (fileId) {
      const update = {
        name: title,
      };

      return fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
        method: 'PATCH',
        headers: new Headers({
          Authorization: `Bearer ${this.getToken()}`,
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

    return fetch(
      `https://www.googleapis.com/drive/v3/files?${query.toString()}`,
      {
        method: 'GET',
        headers: new Headers({
          Authorization: `Bearer ${this.getToken()}`,
        }),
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
