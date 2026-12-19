import i18n from '../../i18n';
import {
  drawingFileName,
  drawingMimeType,
  isDrawingFile,
} from '../../../shared/drawingFiles';
import {
  encodeProjectSettings,
  isProjectFile,
  MAX_PROJECT_FILE_BYTES,
  MAX_PROJECT_SETTINGS_BYTES,
  normalizeProjectBrief,
  parseProjectSettings,
  PROJECT_FILE_NAME,
  validWorkspaceName,
  isWorkspaceProjectId,
} from '../../../shared/projectFiles';
import { DocItemTypes } from '../../model/dsnItem';
import { decodeDrawing } from '../dsnCodec';
import { normalizeUserConfig } from '../libraryConfig';
import type {
  HierarchyScan,
  ProjectItem,
  ProjectStorageRequest,
} from '../projectStorage';
import type { UserConfig } from '../../state/stores/altStoreReducer';
import {
  relativeWorkspacePath,
  workspaceParent,
} from '../workspace/workspacePaths';

const api = 'https://www.googleapis.com/drive/v3/files';
const upload = 'https://www.googleapis.com/upload/drive/v3/files';
export const folderMime = 'application/vnd.google-apps.folder';
const fields = 'id,name,mimeType,version,md5Checksum,size,parents,trashed';
const join = (folder: string, name: string) =>
  folder.replace(/\/$/, '') + '/' + name;
const nameOf = (id: string) => id.split('/').pop();
const quote = (value: string) =>
  "'" + value.replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "'";

export type DriveEntry = {
  id: string;
  name: string;
  mimeType: string;
  version: string;
  md5Checksum?: string;
  size?: string;
  parents?: string[];
  trashed?: boolean;
};
type SelectedRequest = ProjectStorageRequest & {
  selection?: string;
  expectedVersion?: string;
};

export class DriveWorkspace {
  private writes = Promise.resolve();

  constructor(
    private account: () => string,
    private config: () => Promise<UserConfig>,
    private transport: (url: string, options: RequestInit) => Promise<Response>,
    private storageName = 'My Drive',
  ) {}

  private async fetch(url: string, options: RequestInit = {}) {
    const response = await this.transport(url, options);
    if (!response.ok) {
      if (response.status === 412)
        throw new Error(i18n.t('browserStorage.fileChanged'));
      throw new Error(i18n.t('browserStorage.driveRequestFailed', { status: response.status }));
    }
    return response;
  }

  protected async metadata(id: string) {
    const response = await this.fetch(
      api + '/' + encodeURIComponent(id) + '?fields=' + fields,
    );
    const entry: DriveEntry = await response.json();
    if (entry.trashed) throw new Error(i18n.t('browserStorage.fileInTrash'));
    return { entry, etag: response.headers.get('ETag') };
  }

  protected async children(id: string, name?: string) {
    const query = new URLSearchParams({
      q:
        `${quote(id)} in parents and trashed = false` +
        (name === undefined ? '' : ` and name = ${quote(name)}`),
      fields: 'nextPageToken,files(' + fields + ')',
      pageSize: '1000',
    });
    const entries: DriveEntry[] = [];
    do {
      const result = await (await this.fetch(api + '?' + query)).json();
      entries.push(...result.files);
      if (!result.nextPageToken) break;
      query.set('pageToken', result.nextPageToken);
    } while (true);
    return entries;
  }

  protected async rootFolder(): Promise<DriveEntry> {
    // A drive.file session can list My Drive through the root alias without
    // being able to read metadata for the root folder itself.
    return { id: 'root', name: this.storageName, mimeType: folderMime, version: '' };
  }

  protected async isRootChild(entry: DriveEntry, root: string) {
    if (entry.parents?.[0] === root) return true;
    return (await this.children(root, entry.name)).some(({ id }) => id === entry.id);
  }

  private async item(id: string) {
    if (!id.startsWith('/')) return (await this.metadata(id)).entry;
    let entry = await this.rootFolder();
    for (const part of id === '/' ? [] : id.slice(1).split('/')) {
      if (!validWorkspaceName(part) || entry.mimeType !== folderMime)
        throw new Error(i18n.t('browserStorage.fileUnavailable'));
      const children = await this.children(entry.id, part);
      if (children.length !== 1)
        throw new Error(
          children.length
            ? i18n.t('browserStorage.renameDuplicates')
            : i18n.t('browserStorage.fileUnavailable'),
        );
      entry = children[0];
    }
    return entry;
  }

  async driveId(id?: string) {
    return id?.startsWith('/') ? (await this.item(id)).id : id;
  }

  async pathFor(id: string) {
    const root = await this.driveId('/');
    const parts: string[] = [];
    const seen = new Set<string>();
    while (id && id !== root && !seen.has(id)) {
      seen.add(id);
      const { entry } = await this.metadata(id);
      if (!validWorkspaceName(entry.name)) return;
      parts.unshift(entry.name);
      if (await this.isRootChild(entry, root)) return '/' + parts.join('/');
      id = entry.parents?.[0];
    }
    if (id === root) return '/' + parts.join('/');
  }

  private async listing(folder: string, tree = false): Promise<ProjectItem[]> {
    const parent = await this.item(folder);
    if (parent.mimeType !== folderMime)
      throw new Error(i18n.t('browserStorage.chooseFolder'));
    const entries = await this.children(parent.id);
    const counts = new Map<string, number>();
    for (const { name } of entries)
      counts.set(name, (counts.get(name) ?? 0) + 1);
    return entries
      .filter(
        ({ name, mimeType }) =>
          validWorkspaceName(name) &&
          (tree || mimeType === folderMime || isProjectFile(name)),
      )
      .map(({ name, mimeType, id }) => ({
        id: counts.get(name) === 1 ? join(folder, name) : id,
        name,
        folder: mimeType === folderMime,
        unsupported:
          counts.get(name) !== 1 ||
          (mimeType !== folderMime &&
            mimeType.startsWith('application/vnd.google-apps.')),
      }));
  }

  private async read(entry: DriveEntry, limit = MAX_PROJECT_FILE_BYTES) {
    if (
      entry.mimeType.startsWith('application/vnd.google-apps.') ||
      Number(entry.size) > limit
    )
      throw new Error(i18n.t('browserStorage.unsupportedFile'));
    const data = await this.download(entry.id);
    if (data.length > limit)
      throw new Error(i18n.t('browserStorage.projectFileTooLarge'));
    const current = (await this.metadata(entry.id)).entry;
    if (current.version !== entry.version)
      throw new Error(i18n.t('browserStorage.fileChanged'));
    return { data, version: this.version(entry) };
  }

  protected async download(id: string) {
    const response = await this.fetch(api + '/' + encodeURIComponent(id) + '?alt=media');
    return new Uint8Array(await response.arrayBuffer());
  }

  private version(entry: DriveEntry) {
    return entry.id + ':' + (entry.md5Checksum ?? entry.version);
  }

  private async destination(folder: string, name: string, replacing?: string) {
    if (!validWorkspaceName(name))
      throw new Error(i18n.t('browserStorage.invalidProjectFileName'));
    const parent = await this.item(folder);
    if (parent.mimeType !== folderMime)
      throw new Error(i18n.t('browserStorage.chooseFolder'));
    if (
      (await this.children(parent.id, name)).some(({ id }) => id !== replacing)
    )
      throw new Error(i18n.t('browserStorage.nameTaken'));
    return parent.id;
  }

  private async edit(id: string | undefined, data: object, params = '') {
    return (
      await this.fetch(
        api +
          (id ? '/' + encodeURIComponent(id) : '') +
          '?fields=' +
          fields +
          params,
        {
          method: id ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        },
      )
    ).json() as Promise<DriveEntry>;
  }

  private async write(
    request: Extract<ProjectStorageRequest, { operation: 'write' }>,
  ) {
    const { id, folder, name, version, data } = request;
    if (!validWorkspaceName(name) || data.length > MAX_PROJECT_FILE_BYTES)
      throw new Error(i18n.t('browserStorage.unsupportedFile'));
    const current = id ? await this.item(id) : undefined;
    if (current?.mimeType.startsWith('application/vnd.google-apps.'))
      throw new Error(i18n.t('browserStorage.unsupportedFile'));
    const before = current ? await this.metadata(current.id) : undefined;
    if (before && this.version(before.entry) !== version)
      throw new Error(i18n.t('browserStorage.fileChanged'));
    const parent = current ? undefined : await this.destination(folder, name);
    const mimeType =
      request.mediaType ||
      (isDrawingFile(name)
        ? drawingMimeType(data)
        : isProjectFile(name)
        ? 'application/json'
        : 'application/octet-stream');
    const saved = await this.uploadFile({ id: current?.id, name: current?.name ?? name, parent, data, mimeType, etag: before?.etag });
    return { id: id ?? join(folder, saved.name), name: saved.name, version: this.version(saved) };
  }

  protected async uploadFile({ id, name, parent, data, mimeType, etag }: {
    id?: string; name: string; parent?: string; data: Uint8Array; mimeType: string; etag?: string;
  }): Promise<DriveEntry> {
    const boundary = 'tinycad-' + crypto.randomUUID();
    const metadata = {
      name,
      mimeType,
      ...(parent ? { parents: [parent] } : {}),
    };
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
        metadata,
      )}\r\n`,
      `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
      new Uint8Array(data).buffer,
      `\r\n--${boundary}--\r\n`,
    ]);
    const headers: Record<string, string> = {
      'Content-Type': 'multipart/related; boundary=' + boundary,
    };
    if (etag) headers['If-Match'] = etag;
    const response = await this.fetch(
      upload +
        (id ? '/' + encodeURIComponent(id) : '') +
        '?uploadType=multipart&fields=' +
        fields,
      { method: id ? 'PATCH' : 'POST', body, headers },
    );
    return response.json();
  }

  protected makeFolder(parent: string, name: string) {
    return this.edit(undefined, { name, mimeType: folderMime, parents: [parent] });
  }

  protected async moveEntry(item: DriveEntry, parent: string, name: string) {
    const previous = item.parents?.[0];
    const sameParent = previous === parent ||
      (parent === 'root' && await this.isRootChild(item, parent));
    const query = previous && !sameParent
      ? '&addParents=' + encodeURIComponent(parent) + '&removeParents=' + encodeURIComponent(previous)
      : '';
    return this.edit(item.id, { name }, query);
  }

  protected async trashEntry(id: string) {
    await this.edit(id, { trashed: true });
  }

  protected async duplicateFile(item: DriveEntry, parent: string, name: string) {
    await this.fetch(api + '/' + encodeURIComponent(item.id) + '/copy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, parents: [parent] }),
    });
  }

  private recentKey() {
    return 'tinycad.drive-project.' + this.account();
  }

  private recentIds(): string[] {
    try {
      const saved = localStorage.getItem(this.recentKey());
      const ids = saved?.startsWith('[') ? JSON.parse(saved) : [saved];
      return Array.isArray(ids)
        ? ids.filter(isWorkspaceProjectId).slice(0, 10)
        : [];
    } catch {
      return [];
    }
  }

  private updateRecents(ids: string[]) {
    try {
      localStorage.setItem(this.recentKey(), JSON.stringify(ids.slice(0, 10)));
    } catch {
      // Opening a project still works without browser storage.
    }
  }

  private async projectFolder(id: string) {
    if (!isWorkspaceProjectId(id))
      throw new Error(i18n.t('browserStorage.chooseTopLevelProject'));
    const entry = await this.item(id);
    if (entry.mimeType !== folderMime)
      throw new Error(i18n.t('browserStorage.chooseFolder'));
    return entry;
  }

  private async openFolder(id: string) {
    const entry = await this.projectFolder(id);
    this.updateRecents([
      id,
      ...this.recentIds().filter((recent) => recent !== id),
    ]);
    return { id, name: entry.name };
  }

  private async recentProjects() {
    const recent = await Promise.all(
      this.recentIds().map(async (id) => {
        try {
          return { id, name: (await this.projectFolder(id)).name };
        } catch {
          return null;
        }
      }),
    );
    return recent.filter(Boolean);
  }

  private link(project: string, owner: string | undefined, filename: string) {
    const prefix = project.replace(/\/$/, '') + '/';
    if (owner && !owner.startsWith(prefix))
      throw new Error(i18n.t('browserStorage.schematicOutsideProject'));
    const base = owner ? workspaceParent(owner) : project;
    const normalized = filename.replaceAll('\\', '/');
    if (!isDrawingFile(normalized))
      throw new Error(i18n.t('browserStorage.chooseSchematic'));
    const parts = normalized.startsWith('/')
      ? []
      : base.split('/').filter(Boolean);
    for (const part of normalized.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') parts.pop();
      else {
        if (!validWorkspaceName(part))
          throw new Error(i18n.t('browserStorage.fileUnavailable'));
        parts.push(part);
      }
    }
    const id = '/' + parts.join('/');
    if (!id.startsWith(prefix))
      throw new Error(i18n.t('browserStorage.schematicOutsideProject'));
    return {
      id,
      folder: workspaceParent(id),
      relative: relativeWorkspacePath(base, id),
    };
  }

  private async scan(project: string) {
    const result: HierarchyScan = {
      drawings: [],
      limited: false,
      unreadable: 0,
      cacheUnavailable: false,
    };
    const pending = [project];
    let visited = 0;
    let bytes = 0;
    while (pending.length && visited < 1000 && bytes < 96 * 1024 * 1024) {
      for (const item of await this.listing(pending.shift(), true)) {
        if (item.unsupported) continue;
        if (item.folder) {
          pending.push(item.id);
          continue;
        }
        if (!isDrawingFile(item.name)) continue;
        if (visited++ >= 1000 || bytes >= 96 * 1024 * 1024) {
          result.limited = true;
          break;
        }
        const path = relativeWorkspacePath(project, item.id);
        try {
          const entry = await this.item(item.id);
          const { data } = await this.read(entry, 16 * 1024 * 1024);
          bytes += data.length;
          const drawing = data.length ? await decodeDrawing(data) : undefined;
          const sheets = drawing?.sheets ?? [];
          result.drawings.push({
            path,
            hasSymbol: !!sheets[0]?.hierarchicalSymbol,
            hasSymbolSheet: sheets.some((sheet) => sheet.hierarchicalSymbol),
            links: sheets
              .filter((sheet) => !sheet.hierarchicalSymbol)
              .flatMap((sheet) =>
                sheet.items.flatMap((item) =>
                  item.NodeName === DocItemTypes.Symbol &&
                  item.hierarchicalFile !== undefined
                    ? [
                        {
                          filename: item.hierarchicalFile,
                          reference:
                            item.text.find(
                              ({ description }) => description === 'Ref',
                            )?.value ?? '',
                        },
                      ]
                    : [],
                ),
              ),
          });
        } catch {
          result.unreadable++;
          result.drawings.push({
            path,
            unreadable: true,
            hasSymbol: false,
            links: [],
          });
        }
      }
      if (pending.length > 1000) break;
    }
    result.limited ||= !!pending.length;
    return result;
  }

  private async projectSettings(project: string) {
    const items = (await this.listing(project, true)).filter(
      (item) => !item.folder && isProjectFile(item.name),
    );
    if (items.length > 1 || items[0]?.unsupported)
      throw new Error(i18n.t('browserStorage.oneProjectSettingsFile'));
    const marker = items[0];
    const entry = marker ? await this.item(marker.id) : undefined;
    const snapshot = entry
      ? await this.read(entry, MAX_PROJECT_SETTINGS_BYTES)
      : undefined;
    return {
      marker,
      name: PROJECT_FILE_NAME,
      snapshot,
      settings: snapshot ? parseProjectSettings(snapshot.data) : {},
    };
  }

  private async projectLibraryConfig(project: string) {
    const { settings } = await this.projectSettings(project);
    const saved = settings.libraries;
    if (saved === undefined)
      return { saved: false, config: await this.config() };
    if (
      saved?.version !== 1 ||
      !Array.isArray(saved.libraries) ||
      !Array.isArray(saved.libraryFolders)
    )
      throw new Error(i18n.t('browserStorage.invalidLibrarySettings'));
    return {
      saved: true,
      config: normalizeUserConfig({
        libraryFolders: saved.libraryFolders,
        libraries: saved.libraries.flatMap(
          (library: {
            id?: string;
            driveId?: string;
            name?: string;
            folderId?: string;
          }) => {
            if (
              typeof library?.id !== 'string' ||
              !/\.tclib$/i.test(library.id)
            )
              return [];
            if (typeof library.driveId === 'string' && library.driveId)
              return [{ ...library, id: library.driveId }];
            const parts = library.id.split('/');
            if (parts.some((part) => !validWorkspaceName(part))) return [];
            return [{ ...library, id: join(project, library.id) }];
          },
        ),
      }),
    };
  }

  private async saveLibraryConfig(
    project: string,
    config: UserConfig,
    initialOnly: boolean,
  ) {
    const { marker, name, snapshot, settings } =
      await this.projectSettings(project);
    const saved = settings.libraries;
    if (initialOnly && saved !== undefined) return;
    const normalized = normalizeUserConfig(config);
    const prefix = project.replace(/\/$/, '') + '/';
    const libraries = await Promise.all(
      normalized.libraries.map(async (library) =>
        library.id.startsWith(prefix)
          ? { ...library, id: library.id.slice(prefix.length) }
          : {
              ...library,
              driveId: await this.driveId(library.id),
              id: library.name,
            },
      ),
    );
    const next = {
      version: 1,
      libraries,
      libraryFolders: normalized.libraryFolders,
    };
    if (JSON.stringify(saved) === JSON.stringify(next)) return;
    const data = encodeProjectSettings({ ...settings, libraries: next });
    if (data.length > MAX_PROJECT_SETTINGS_BYTES)
      throw new Error(i18n.t('browserStorage.projectFileTooLarge'));
    await this.write({
      operation: 'write',
      id: marker?.id,
      folder: project,
      name,
      version: snapshot?.version,
      data,
    });
  }

  request(request: SelectedRequest): Promise<any> {
    if (
      ![
        'write',
        'mkdir',
        'create-entry',
        'copy',
        'move',
        'rename',
        'trash',
        'save-project-library-config',
        'chat-project-brief',
        'chat-clear-memories',
        'delete-project-folder',
      ].includes(request.operation)
    )
      return this.handle(request);
    const result = this.writes.then(() => this.handle(request));
    this.writes = result.catch(() => {});
    return result;
  }

  private async handle(request: SelectedRequest): Promise<any> {
    if ('project' in request && !isWorkspaceProjectId(request.project))
      throw new Error(i18n.t('browserStorage.chooseTopLevelProject'));
    switch (request.operation) {
      case 'root':
        return { id: '/', name: this.storageName };
      case 'list':
        return this.listing(request.folder, request.tree);
      case 'read':
        return this.read(await this.item(request.id));
      case 'fingerprint':
        return this.version(await this.item(request.id));
      case 'folder-identity':
        return (await this.item(request.id)).id;
      case 'write':
        return this.write(request);
      case 'choose-project-folder':
        return this.openFolder(request.selection);
      case 'open-project-folder':
      case 'open-recent-project-folder':
        return this.openFolder(request.id);
      case 'recent-project-folders':
        return this.recentProjects();
      case 'recent-project-folder': {
        const [first] = await this.recentProjects();
        return first ? this.openFolder(first.id) : null;
      }
      case 'delete-project-folder': {
        const project = await this.projectFolder(request.id);
        if (request.name !== project.name)
          throw new Error(i18n.t('browserStorage.confirmExactName'));
        if (request.identity !== project.id)
          throw new Error(i18n.t('browserStorage.folderChanged'));
        await this.trashEntry(project.id);
        this.updateRecents(this.recentIds().filter((id) => id !== request.id));
        return;
      }
      case 'choose-hierarchical-drawing':
        return { id: request.selection, name: nameOf(request.selection) };
      case 'choose-hierarchical-save':
        return {
          id: request.selection,
          name: drawingFileName(nameOf(request.selection), request.compressed),
          folder: workspaceParent(request.selection),
          version: request.expectedVersion,
        };
      case 'read-hierarchical-drawing': {
        const target = this.link(
          request.project,
          request.owner,
          request.filename,
        );
        return {
          ...target,
          ...(await this.read(await this.item(target.id), 32 * 1024 * 1024)),
        };
      }
      case 'rebase-hierarchical-links':
        return request.links.map(({ owner, filename }) =>
          relativeWorkspacePath(
            workspaceParent(request.owner),
            this.link(request.project, owner, filename).id,
          ),
        );
      case 'scan-project-hierarchy':
        return this.scan(request.project);
      case 'chat-project-brief':
      case 'chat-clear-memories': {
        const { marker, name, snapshot, settings } = await this.projectSettings(request.project);
        const current = normalizeProjectBrief(settings.projectBrief);
        const clear = request.operation === 'chat-clear-memories';
        if (!clear && request.brief === undefined) return { brief: current };
        const next = clear ? undefined : normalizeProjectBrief(request.brief);
        if (!clear && !next) throw new Error('Invalid project brief.');
        if (!clear && request.previousBrief !== undefined && request.previousBrief !== current)
          return { brief: current };
        if (settings.projectBrief !== next) {
          settings.projectBrief = next;
          const data = encodeProjectSettings(settings);
          if (data.length > MAX_PROJECT_SETTINGS_BYTES)
            throw new Error(i18n.t('browserStorage.projectFileTooLarge'));
          await this.write({
            operation: 'write', id: marker?.id, folder: request.project, name, version: snapshot?.version, data,
          });
        }
        return clear ? { removed: 0 } : { brief: next };
      }
      case 'project-library-config':
        return this.projectLibraryConfig(request.project);
      case 'save-project-library-config':
        return this.saveLibraryConfig(
          request.project,
          request.config,
          request.initialOnly,
        );
      case 'choose-project-libraries': {
        const id = request.id ?? request.selection;
        const entry = await this.item(id);
        if (!/\.tclib$/i.test(entry.name))
          throw new Error(i18n.t('browserStorage.chooseLibrary'));
        return [{ id, name: entry.name }];
      }
      case 'mkdir': {
        const parent = await this.destination(request.folder, request.name);
        await this.makeFolder(parent, request.name);
        return { id: join(request.folder, request.name), name: request.name };
      }
      case 'create-entry': {
        if (request.directory && request.data !== undefined)
          throw new Error(i18n.t('browserStorage.unsupportedFile'));
        const entries = await this.listing(request.folder, true);
        const names = new Set(entries.map(({ name }) => name));
        const suffix = request.extension ?? '';
        const stem = request.directory ? 'New Folder' : 'New File';
        let name = stem + suffix;
        for (let n = 2; names.has(name); n++) name = stem + ' ' + n + suffix;
        return request.directory
          ? this.handle({ operation: 'mkdir', folder: request.folder, name })
          : this.write({
              operation: 'write',
              folder: request.folder,
              name,
              data: request.data ?? new Uint8Array(),
            });
      }
      case 'rename':
      case 'move': {
        const item = await this.item(request.id);
        if (request.version && this.version(item) !== request.version)
          throw new Error(i18n.t('browserStorage.fileChanged'));
        const parent = await this.destination(
          request.folder,
          request.name,
          item.id,
        );
        const renamed = await this.moveEntry(item, parent, request.name);
        return {
          id: join(request.folder, request.name),
          name: request.name,
          version: this.version(renamed),
        };
      }
      case 'trash': {
        if (request.id === '/')
          throw new Error(i18n.t('browserStorage.chooseDriveItem'));
        const item = await this.item(request.id);
        if (
          item.mimeType === folderMime &&
          await this.isRootChild(item, await this.driveId('/'))
        )
          throw new Error(
            i18n.t('browserStorage.trashProjectFromPicker'),
          );
        await this.trashEntry(item.id);
        return true;
      }
      case 'copy': {
        if (
          request.folder === request.id ||
          request.folder.startsWith(request.id + '/')
        )
          throw new Error(i18n.t('browserStorage.copyIntoItself'));
        const parent = await this.destination(request.folder, request.name);
        const item = await this.item(request.id);
        const target = {
          id: join(request.folder, request.name),
          name: request.name,
        };
        if (!request.directory) {
          await this.duplicateFile(item, parent, request.name);
          return target;
        }
        const created = await this.makeFolder(parent, request.name);
        try {
          for (const child of await this.listing(request.id, true)) {
            if (!child.unsupported)
              await this.handle({
                operation: 'copy',
                id: child.id,
                folder: target.id,
                name: child.name,
                directory: child.folder,
              });
          }
        } catch (error) {
          await this.trashEntry(created.id).catch(() => {});
          throw error;
        }
        return target;
      }
      default:
        throw new Error(i18n.t('browserStorage.unsupportedDriveOperation'));
    }
  }
}
