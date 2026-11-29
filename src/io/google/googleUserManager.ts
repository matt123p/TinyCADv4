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
import { logWebUser } from '../files';
import { loadGoogleIdentity } from './googleIdentity';

// OAuth client ID for the browser deployment.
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

export class GoogleUserManager {
  private user?: CurrentUser;
  private token?: { value: string; expires: number };
  private identity?: Awaited<ReturnType<typeof loadGoogleIdentity>>;
  private clientId?: string;
  readonly workspace = new DriveWorkspace(() => this.getToken(), () => this.accountId, () => this.loadConfig());

  private readonly driveScopes = [
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/drive.install',
    'https://www.googleapis.com/auth/drive.appdata',
  ];

  get account() {
    return this.user;
  }

  get accountId() {
    return this.user?.id;
  }

  get authorized() {
    return !!this.token && Date.now() < this.token.expires;
  }

  async prepareSignIn() {
    this.clientId = getGoogleClientId();
    this.identity = await loadGoogleIdentity();
  }

  async signIn() {
    const token = await new Promise<{ value: string; expires: number }>((resolve, reject) => {
      const client = this.identity.initTokenClient({
        client_id: this.clientId,
        scope: [...this.driveScopes, 'openid', 'email', 'profile'].join(' '),
        callback: (response) => {
          const granted = new Set(response.scope?.split(' '));
          if (!response.access_token || this.driveScopes.some((scope) => !granted.has(scope))) {
            reject(new Error(response.error_description ?? 'Allow TinyCAD to access Google Drive to continue.'));
            return;
          }
          resolve({ value: response.access_token, expires: Date.now() + (response.expires_in - 30) * 1000 });
        },
        error_callback: ({ type }) => reject(new Error(
          type === 'popup_closed' ? 'Google sign-in was canceled.' : 'Google sign-in could not open.',
        )),
      });
      client.requestAccessToken({ prompt: this.user ? '' : 'select_account', login_hint: this.user?.email });
    });
    const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${token.value}` },
    });
    if (!response.ok) throw new Error('Unable to read the signed-in Google account.');
    const { sub, name, picture, email } = await response.json();
    if (!sub) throw new Error('Google did not return an account ID.');
    if (this.user && this.user.id !== sub) throw new Error('Reconnect with the same Google account to continue.');
    const firstSignIn = !this.user;
    this.user = { id: sub, name, imageUrl: picture, email };
    this.token = token;
    if (firstSignIn) logWebUser({ provider: 'google', email, displayName: name });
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

  private getToken() {
    if (!this.authorized) throw new Error('Reconnect to Google Drive to continue.');
    return this.token.value;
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
