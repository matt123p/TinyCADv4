import i18n from '../../i18n';
import type { UserConfig } from '../../state/stores/altStoreReducer';
import { DriveWorkspace, folderMime, type DriveEntry } from '../google/driveWorkspace';
import { workspaceParent } from '../workspace/workspacePaths';
import { cloudFileFetch, providerName, type RemoteProvider } from './cloudSession';

type Upload = Parameters<RemoteWorkspace['upload']>[0];
const noGoogleTransport = () => Promise.reject(new Error(i18n.t('browserStorage.unsupportedDriveOperation')));
const emptyConfig = async (): Promise<UserConfig> => ({ fileId: null, libraries: [], libraryFolders: [] });

abstract class RemoteWorkspace extends DriveWorkspace {
  constructor(private provider: Exclude<RemoteProvider, 'google'>, private readonly accountId: string) {
    super(() => provider + ':' + accountId, emptyConfig, noGoogleTransport, providerName(provider));
  }

  protected async rootFolder() {
    return (await this.metadata('root')).entry;
  }

  protected async isRootChild(entry: DriveEntry, root: string) {
    return entry.parents?.[0] === root;
  }

  protected async requestFile(path: string, options?: RequestInit) {
    const response = await cloudFileFetch(this.provider, path, options, this.accountId);
    if (!response.ok) {
      if (response.status === 409 || response.status === 412)
        throw new Error(i18n.t('browserStorage.workspaceConflict'));
      if (response.status === 404) throw new Error(i18n.t('browserStorage.fileUnavailable'));
      if (response.status === 401) throw new Error(i18n.t('cloudStorage.sessionExpired'));
      throw new Error(i18n.t('cloudStorage.requestFailed', { provider: providerName(this.provider), status: response.status }));
    }
    return response;
  }

  protected async json<T>(path: string, method: string, data: object): Promise<T> {
    return (await this.requestFile(path, {
      method, body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' },
    })).json();
  }

  protected abstract upload(options: {
    id?: string; name: string; parent?: string; data: Uint8Array; mimeType: string; etag?: string;
  }): Promise<DriveEntry>;

  protected uploadFile(options: Upload) {
    return this.upload(options);
  }

  protected async duplicateFile(item: DriveEntry, parent: string, name: string) {
    await this.upload({ name, parent, data: await this.download(item.id), mimeType: item.mimeType });
  }
}

type GraphItem = {
  id: string;
  name: string;
  eTag?: string;
  cTag?: string;
  size?: number;
  folder?: object;
  file?: { mimeType?: string };
  parentReference?: { id?: string };
};

const graphPath = (id: string) => 'me/drive/' + (id === 'root' ? 'root' : 'items/' + encodeURIComponent(id));

function graphEntry(item: GraphItem): DriveEntry {
  return {
    id: item.id, name: item.name, version: item.eTag ?? item.cTag,
    mimeType: item.folder ? folderMime : item.file?.mimeType || 'application/octet-stream',
    size: item.size?.toString(), parents: item.parentReference?.id ? [item.parentReference.id] : [],
  };
}

export class OneDriveWorkspace extends RemoteWorkspace {
  constructor(account: string) { super('onedrive', account); }

  protected async metadata(id: string) {
    const { eTag, ...rest }: GraphItem = await (await this.requestFile(graphPath(id))).json();
    return { entry: graphEntry({ ...rest, eTag }), etag: eTag ?? null };
  }

  protected async children(id: string, name?: string) {
    const entries: DriveEntry[] = [];
    let path = graphPath(id) + '/children?$top=200';
    while (path) {
      const result: { value: GraphItem[]; '@odata.nextLink'?: string } = await (await this.requestFile(path)).json();
      entries.push(...result.value.filter((item) => name === undefined || item.name === name).map(graphEntry));
      const next = result['@odata.nextLink'];
      if (!next) break;
      const cursor = new URL(next);
      if (cursor.origin !== 'https://graph.microsoft.com' || !cursor.pathname.startsWith('/v1.0/'))
        throw new Error(i18n.t('browserStorage.driveInvalidResponse'));
      path = cursor.pathname.slice('/v1.0/'.length) + cursor.search;
    }
    return entries;
  }

  protected async download(id: string) {
    return new Uint8Array(await (await this.requestFile(graphPath(id) + '/content')).arrayBuffer());
  }

  protected async upload({ id, parent, name, data, etag }: Upload) {
    // Microsoft Graph's simple upload endpoint supports up to 250 MB.
    if (data.length > 250_000_000) throw new Error(i18n.t('browserStorage.projectFileTooLarge'));
    const path = id ? graphPath(id) + '/content'
      : graphPath(parent) + ':/' + encodeURIComponent(name) + ':/content?@microsoft.graph.conflictBehavior=fail';
    const headers = new Headers({ 'Content-Type': 'text/plain' });
    if (id && etag) headers.set('If-Match', etag);
    const result: GraphItem = await (await this.requestFile(path, {
      method: 'PUT', body: new Uint8Array(data).buffer, headers,
    })).json();
    return graphEntry(result);
  }

  protected async makeFolder(parent: string, name: string) {
    return graphEntry(await this.json<GraphItem>(graphPath(parent) + '/children', 'POST', {
      name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail',
    }));
  }

  protected async moveEntry(item: DriveEntry, parent: string, name: string) {
    return graphEntry(await this.json<GraphItem>(graphPath(item.id), 'PATCH', {
      name, ...(item.parents?.[0] !== parent ? { parentReference: { id: parent } } : {}),
    }));
  }

  protected async trashEntry(id: string) {
    await this.requestFile(graphPath(id), { method: 'DELETE' });
  }
}

type DropboxEntry = {
  '.tag': 'folder' | 'file';
  id: string;
  name: string;
  path_display: string;
  rev?: string;
  size?: number;
};

const dropboxPath = (id: string) => id === 'root' ? '' : id;
const dropboxJoin = (parent: string, name: string) => dropboxPath(parent) + '/' + name;

function dropboxEntry(item: DropboxEntry): DriveEntry {
  const parent = workspaceParent(item.path_display);
  return {
    id: item.path_display, name: item.name, version: item.rev ?? item.id,
    mimeType: item['.tag'] === 'folder' ? folderMime : 'application/octet-stream',
    size: item.size?.toString(), parents: [parent === '/' ? 'root' : parent],
  };
}

// Dropbox's binary endpoints require the argument header to be ASCII.
function dropboxArgs(args: object) {
  return JSON.stringify(args).replace(/[^\x20-\x7e]/g, (character) => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
}

export class DropboxWorkspace extends RemoteWorkspace {
  constructor(account: string) { super('dropbox', account); }

  protected async metadata(id: string) {
    if (id === 'root') return {
      entry: { id, name: 'Dropbox', mimeType: folderMime, version: 'root' }, etag: null,
    };
    const metadata = await this.json<DropboxEntry>('files/get_metadata', 'POST', { path: id });
    return { entry: dropboxEntry(metadata), etag: metadata.rev ?? null };
  }

  protected async children(id: string, name?: string) {
    type Page = { entries: DropboxEntry[]; cursor: string; has_more: boolean };
    const entries: DriveEntry[] = [];
    let page = await this.json<Page>('files/list_folder', 'POST', { path: dropboxPath(id) });
    while (true) {
      entries.push(...page.entries.filter((item) => name === undefined || item.name === name).map(dropboxEntry));
      if (!page.has_more) return entries;
      page = await this.json<Page>('files/list_folder/continue', 'POST', { cursor: page.cursor });
    }
  }

  protected async download(id: string) {
    const response = await this.requestFile('files/download', {
      method: 'POST', headers: { 'Dropbox-API-Arg': dropboxArgs({ path: id }) },
    });
    return new Uint8Array(await response.arrayBuffer());
  }

  protected async upload({ id, parent, name, data, etag }: Upload) {
    if (data.length > 150_000_000) throw new Error(i18n.t('browserStorage.projectFileTooLarge'));
    const response = await this.requestFile('files/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': dropboxArgs({
          path: id ?? dropboxJoin(parent, name),
          mode: id ? { '.tag': 'update', update: etag } : 'add',
          strict_conflict: true,
        }),
      },
      body: new Uint8Array(data).buffer,
    });
    return dropboxEntry(await response.json());
  }

  protected async makeFolder(parent: string, name: string) {
    const { metadata } = await this.json<{ metadata: DropboxEntry }>('files/create_folder_v2', 'POST', {
      path: dropboxJoin(parent, name),
    });
    return dropboxEntry(metadata);
  }

  protected async moveEntry(item: DriveEntry, parent: string, name: string) {
    const { metadata } = await this.json<{ metadata: DropboxEntry }>('files/move_v2', 'POST', {
      from_path: item.id, to_path: dropboxJoin(parent, name),
    });
    return dropboxEntry(metadata);
  }

  protected async trashEntry(id: string) {
    await this.json('files/delete_v2', 'POST', { path: id });
  }

  protected async duplicateFile(item: DriveEntry, parent: string, name: string) {
    await this.json('files/copy_v2', 'POST', { from_path: item.id, to_path: dropboxJoin(parent, name) });
  }
}
