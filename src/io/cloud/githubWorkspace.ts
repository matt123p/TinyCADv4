import i18n from '../../i18n';
import { DriveWorkspace, folderMime, type DriveEntry } from '../google/driveWorkspace';
import type { GitCommit, GitRequest, GitSnapshot } from '../projectGit';
import type { ProjectStorageRequest } from '../projectStorage';
import { cloudFileFetch } from './cloudSession';
import { githubDrafts, type GitHubDraftStore, type GitHubDraft, type GitHubEntry } from './githubDrafts';

type MessageKey = keyof (typeof import('../../i18n/locales/en/common'))['default']['githubStorage'];
const fail = (key: MessageKey) => new Error(i18n.t(`githubStorage.${key}`));
const join = (parent: string, name: string) => parent.replace(/\/$/, '') + '/' + name;
const equal = (a: Uint8Array | null, b: Uint8Array | null) =>
  a === b || !!a && !!b && a.length === b.length && a.every((n, i) => n === b[i]);
const base64 = (data: Uint8Array) => {
  let text = '';
  for (let n = 0; n < data.length; n += 16384) text += String.fromCharCode(...data.subarray(n, n + 16384));
  return btoa(text);
};
const bytes = (text: string) => Uint8Array.from(atob(text.replace(/\s/g, '')), c => c.charCodeAt(0));
export function githubRoot(owner: string, repository: string, branch: string) {
  return '/' + [owner, repository, branch].map(encodeURIComponent).join('~');
}
function location(id: string) {
  const [segment, ...parts] = id.replace(/^\//, '').split('/');
  const tokens = segment?.split('~');
  if (!id.startsWith('/') || tokens?.length !== 3 || parts.some(p => !p || p === '.' || p === '..' || /[\\\x00-\x1f]/.test(p))) throw fail('invalidPath');
  const [owner, repository, branch] = tokens.map(decodeURIComponent);
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repository) || !branch || /[~^:?*\[\\\x00-\x20]|\.\.|@\{/.test(branch)) throw fail('invalidPath');
  return { root: '/' + segment, owner, repository, branch, path: parts.join('/'), api: 'repos/' + owner + '/' + repository };
}
type Context = ReturnType<typeof location> & { draft: GitHubDraft };
type Repository = { name: string; full_name: string; default_branch: string; archived?: boolean; disabled?: boolean; owner: { login: string } };
type SelectedRequest = ProjectStorageRequest & { selection?: string; expectedVersion?: string };

/** GitHub-specific REST workspace. Tree metadata is lazy; blobs are fetched only when opened. */
export class GitHubWorkspace extends DriveWorkspace {
  private queue = Promise.resolve();
  private contexts = new Map<string, Promise<Context>>();
  private activeContexts = new Map<string, Context>();
  private trees = new Map<string, Promise<GitHubEntry[]>>();
  private repositories?: Repository[];
  constructor(private accountId: string, private githubTransport = (path: string, options?: RequestInit) => cloudFileFetch('github', path, options), private drafts: GitHubDraftStore = githubDrafts) {
    super(() => 'github:' + accountId, async () => ({ fileId: null, libraries: [], libraryFolders: [] }),
      () => Promise.reject(fail('unsupported')), 'GitHub');
  }
  private key(root: string) { return this.accountId + ':' + root; }
  private async api(path: string, method = 'GET', body?: unknown): Promise<any> {
    const response = await this.githubTransport(path, { method, ...(body === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }) });
    if (!response.ok) {
      if (response.status === 401) throw fail('reconnect');
      if (response.status === 403 || response.status === 429) throw fail('permissionOrLimit');
      if (response.status === 409 || response.status === 422) throw fail('remoteChanged');
      if (response.status === 404) throw fail('unavailable');
      throw new Error(i18n.t('githubStorage.requestFailed', { status: response.status }));
    }
    return response.status === 204 ? undefined : response.json();
  }
  private async pages(path: string, field?: string) {
    const entries: any[] = [];
    for (let page = 1; ; page++) {
      const result = await this.api(path + (path.includes('?') ? '&' : '?') + 'per_page=100&page=' + page);
      const batch = field ? result[field] : result;
      if (!Array.isArray(batch)) throw fail('unavailable');
      entries.push(...batch);
      if (batch.length < 100) return entries;
    }
  }
  private async repos() {
    const installations = await this.pages('user/installations', 'installations');
    const repositories: Repository[] = [];
    for (const installation of installations)
      repositories.push(...await this.pages('user/installations/' + installation.id + '/repositories', 'repositories'));
    this.repositories = repositories.filter(r => !r.disabled);
    return this.repositories;
  }
  private context(id: string): Promise<Context> {
    const loc = location(id);
    let pending = this.contexts.get(loc.root);
    if (!pending) {
      pending = (async () => {
        let draft = await this.drafts.read(this.key(loc.root));
        if (!draft) {
          const branches = await this.api(loc.api + '/branches?per_page=1');
          if (!branches.length) throw fail('initializeRepository');
          const ref = await this.api(loc.api + '/git/ref/heads/' + encodeURIComponent(loc.branch));
          const commit = await this.api(loc.api + '/git/commits/' + ref.object.sha);
          draft = { head: ref.object.sha, tree: commit.tree.sha, changes: {} };
          await this.drafts.write(this.key(loc.root), draft);
        }
        draft.changes = Object.assign(Object.create(null), draft.changes);
        draft.versions = Object.assign(Object.create(null), draft.versions);
        const context = { ...loc, branch: draft.branch ?? loc.branch, path: '', draft };
        this.activeContexts.set(loc.root, context);
        return context;
      })();
      this.contexts.set(loc.root, pending);
    }
    return pending;
  }
  private async tree(api: string, sha: string) {
    let pending = this.trees.get(sha);
    if (!pending) {
      pending = this.api(api + '/git/trees/' + sha).then(result => {
        if (result.truncated) throw fail('treeTooLarge');
        return result.tree as GitHubEntry[];
      }).catch(error => { this.trees.delete(sha); throw error; });
      this.trees.set(sha, pending);
    }
    return pending;
  }
  private async remote(context: Context, path: string): Promise<GitHubEntry | undefined> {
    let entry: GitHubEntry = { path: '', type: 'tree', mode: '040000', sha: context.draft.tree };
    for (const part of path ? path.split('/') : []) {
      if (entry?.type !== 'tree') return;
      entry = (await this.tree(context.api, entry.sha)).find(e => e.path === part);
      if (!entry) return;
    }
    return entry;
  }
  private entry(id: string, entry: GitHubEntry, version = entry.sha): DriveEntry {
    const loc = location(id), context = this.activeContexts.get(loc.root);
    const alias = context?.draft.versions?.[loc.path];
    if (alias?.sha === version) version = alias.token;
    version = (context?.branch ?? loc.branch) + ':' + version;
    return { id, name: id.split('/').pop(), mimeType: entry.type === 'tree' ? folderMime
      : ['120000','160000'].includes(entry.mode) ? 'application/vnd.google-apps.unsupported' : 'application/octet-stream',
      version, size: String(entry.size ?? 0), parents: [id.slice(0, id.lastIndexOf('/')) || '/'] };
  }
  protected async rootFolder() { return { id: '/', name: 'GitHub', mimeType: folderMime, version: '' }; }
  async driveId(id?: string) { return id; }
  async pathFor(id: string) { return id; }
  protected async metadata(id: string) {
    if (id === '/' || id === 'root') return { entry: await this.rootFolder(), etag: '' };
    const loc = location(id), context = await this.context(id), change = context.draft.changes[loc.path];
    let entry: DriveEntry;
    if (change) {
      if (change.data === null) throw fail('unavailable');
      entry = this.entry(id, { path: loc.path, sha: change.token, mode: change.base?.mode ?? '100644', type: 'blob', size: change.data.length });
    } else if (Object.keys(context.draft.changes).some(path => path.startsWith(loc.path + '/') && context.draft.changes[path].data !== null)) {
      entry = this.entry(id, { path: loc.path, sha: context.draft.head, mode: '040000', type: 'tree' });
    } else {
      const found = await this.remote(context, loc.path);
      if (!found) throw fail('unavailable');
      entry = this.entry(id, found, context.draft.versions?.[loc.path]?.sha === found.sha ? context.draft.versions[loc.path].token : found.sha);
    }
    return { entry, etag: entry.version };
  }
  protected async children(id: string, name?: string): Promise<DriveEntry[]> {
    if (id === '/' || id === 'root') return (this.repositories ?? await this.repos()).map(repo => {
      const root = githubRoot(repo.owner.login, repo.name, repo.default_branch || 'main');
      return { id: root, name: root.slice(1), mimeType: folderMime, version: '', parents: ['/'] };
    }).filter(e => name === undefined || e.name === name);
    const loc = location(id), context = await this.context(id), remote = await this.remote(context, loc.path);
    const entries = new Map<string, DriveEntry>();
    if (remote?.type === 'tree') for (const e of await this.tree(context.api, remote.sha)) entries.set(e.path, this.entry(join(id, e.path), e));
    const prefix = loc.path ? loc.path + '/' : '';
    for (const [path, change] of Object.entries(context.draft.changes)) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length), [part, ...nested] = rest.split('/');
      if (nested.length) {
        if (change.data !== null && !entries.has(part)) entries.set(part, this.entry(join(id, part), { path: part, sha: '', mode: '040000', type: 'tree' }));
      } else if (change.data === null) entries.delete(part);
      else entries.set(part, this.entry(join(id, part), { path: part, sha: change.token, type: 'blob', mode: change.base?.mode ?? '100644', size: change.data.length }));
    }
    return [...entries.values()].filter(e => name === undefined || e.name === name);
  }
  private async blob(context: Context, entry: GitHubEntry) {
    if (entry.type !== 'blob' || entry.mode === '120000' || (entry.size ?? 0) > 32 * 1024 * 1024) throw fail('unsupportedFile');
    const result = await this.api(context.api + '/git/blobs/' + entry.sha);
    if (result.encoding !== 'base64' || result.size > 32 * 1024 * 1024) throw fail('unsupportedFile');
    return bytes(result.content);
  }
  protected async download(id: string): Promise<Uint8Array<ArrayBuffer>> {
    const loc = location(id), context = await this.context(id), change = context.draft.changes[loc.path];
    if (change) { if (change.data === null) throw fail('unavailable'); return new Uint8Array(change.data); }
    const entry = await this.remote(context, loc.path);
    if (!entry) throw fail('unavailable');
    return new Uint8Array(await this.blob(context, entry));
  }
  private async put(id: string, data: Uint8Array | null, etag?: string) {
    const loc = location(id), context = await this.context(id);
    if (!loc.path || loc.path.startsWith('.git/') || loc.path === '.git' || loc.path === '.github/workflows' || loc.path.startsWith('.github/workflows/')) throw fail('invalidPath');
    const old = context.draft.changes[loc.path];
    const base = old ? old.base : await this.remote(context, loc.path);
    if (data && data.length > 32 * 1024 * 1024) throw fail('unsupportedFile');
    if (base && (base.type !== 'blob' || base.mode === '120000')) throw fail('unsupportedFile');
    if (etag && etag !== (await this.metadata(id)).etag) throw fail('localChanged');
    context.draft.changes[loc.path] = { base, data, ...(old && 'staged' in old ? { staged: old.staged, stagedId: old.stagedId } : {}), token: crypto.randomUUID() };
    if (!base && data === null && !('staged' in context.draft.changes[loc.path])) delete context.draft.changes[loc.path];
    await this.drafts.write(this.key(loc.root), context.draft);
    return data === null ? undefined : this.metadata(id);
  }
  protected async uploadFile({ id, name, parent, data, etag }: { id?: string; name: string; parent?: string; data: Uint8Array; mimeType: string; etag?: string }) {
    return (await this.put(id ?? join(parent, name), data.slice(), etag)).entry;
  }
  protected async makeFolder(parent: string, name: string) {
    if (parent === '/' || parent === 'root') throw fail('manageRepositories');
    const id = join(parent, name);
    await this.put(join(id, '.gitkeep'), new Uint8Array());
    return (await this.metadata(id)).entry;
  }
  protected async duplicateFile(item: DriveEntry, parent: string, name: string) {
    await this.put(join(parent, name), (await this.download(item.id)).slice());
  }
  private async files(id: string): Promise<string[]> {
    const entry = (await this.metadata(id)).entry;
    if (entry.mimeType !== folderMime) return [id];
    const files: string[] = [];
    for (const child of await this.children(id)) files.push(...await this.files(child.id));
    return files;
  }
  protected async trashEntry(id: string) {
    if (!location(id).path) throw fail('manageRepositories');
    for (const file of await this.files(id)) {
      try { await this.put(file, null); } catch (error) {
        // A deleted entry intentionally no longer has metadata.
        if ((await this.context(id)).draft.changes[location(file).path]?.data !== null) throw error;
      }
    }
  }
  protected async moveEntry(item: DriveEntry, parent: string, name: string) {
    if (location(item.id).root !== location(parent).root || !location(item.id).path) throw fail('invalidPath');
    const destination = join(parent, name);
    for (const file of await this.files(item.id)) {
      const data = await this.download(file);
      await this.put(destination + file.slice(item.id.length), data.slice());
    }
    await this.trashEntry(item.id);
    return (await this.metadata(destination)).entry;
  }
  private async stagedToken(context: Context) {
    const content = JSON.stringify([context.draft.head, context.branch, Object.entries(context.draft.changes)
      .filter(([, change]) => 'staged' in change).sort(([a], [b]) => a.localeCompare(b))
      .map(([path, change]) => [path, change.stagedId])]);
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
    return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
  }
  private async snapshot(context: Context): Promise<GitSnapshot> {
    const reference = await this.api(context.api + '/git/ref/heads/' + encodeURIComponent(context.branch));
    const moved = reference.object.sha !== context.draft.head;
    if (moved && !Object.keys(context.draft.changes).length) {
      const commit = await this.api(context.api + '/git/commits/' + reference.object.sha);
      context.draft.head = reference.object.sha;
      context.draft.tree = commit.tree.sha;
      await this.drafts.write(this.key(context.root), context.draft);
    }
    const branches = await this.pages(context.api + '/branches');
    return {
      root: context.root, scope: '', branch: context.branch, head: context.draft.head,
      ahead: 0, behind: moved && Object.keys(context.draft.changes).length ? 1 : 0,
      remotes: [], branches: branches.map(branch => ({ name: branch.name, id: branch.commit.sha })),
      stagedToken: await this.stagedToken(context),
      changes: Object.entries(context.draft.changes).map(([path, change]) => ({
        path, conflicted: false, outside: false,
        index: 'staged' in change ? change.staged === null ? 'D' : change.base ? 'M' : 'A' : '.',
        working: 'staged' in change && equal(change.data, change.staged) ? '.' : change.data === null ? 'D' : change.base ? 'M' : '?',
      })),
    };
  }
  private async commits(context: Context, branch = context.branch, path?: string): Promise<GitCommit[]> {
    const result = await this.api(context.api + '/commits?per_page=100&sha=' + encodeURIComponent(branch)
      + (path ? '&path=' + encodeURIComponent(path) : ''));
    return result.map((commit: any) => ({ id: commit.sha, short: commit.sha.slice(0, 7),
      parents: commit.parents.map((parent: any) => parent.sha), date: commit.commit.author?.date ?? '',
      subject: commit.commit.message.split('\n')[0] }));
  }
  private async git(folder: string, request: GitRequest): Promise<any> {
    const context = await this.context(folder), { draft } = context;
    const persist = () => this.drafts.write(this.key(context.root), draft);
    switch (request.command) {
      case 'status': return this.snapshot(context);
      case 'graph': case 'history': return this.commits(context, draft.head, 'path' in request ? request.path : undefined);
      case 'branch-graph': {
        const branches = await this.pages(context.api + '/branches');
        const all = new Map<string, GitCommit>();
        for (const branch of branches.slice(0, 12)) for (const commit of await this.commits(context, branch.name)) all.set(commit.id, commit);
        return [...all.values()].sort((a, b) => b.date.localeCompare(a.date));
      }
      case 'stage': case 'unstage': {
        for (const [path, change] of Object.entries(draft.changes)) {
          if (request.path !== undefined && request.path !== path) continue;
          if (request.command === 'stage') {
            if (!change.base && change.data === null) { delete draft.changes[path]; continue; }
            change.staged = change.data?.slice() ?? null;
            change.stagedId = crypto.randomUUID();
          } else { delete change.staged; delete change.stagedId; }
        }
        await persist();
        return this.snapshot(context);
      }
      case 'diff': {
        const change = draft.changes[request.path];
        if (!change) throw fail('localChanged');
        return { text: '', hunks: [], token: change.token };
      }
      case 'discard': {
        const change = draft.changes[request.path];
        if (!change || change.token !== request.token) throw fail('localChanged');
        if ('staged' in change) { change.data = change.staged?.slice() ?? null; change.token = crypto.randomUUID(); }
        else delete draft.changes[request.path];
        await persist();
        return this.snapshot(context);
      }
      case 'commit': {
        if (!request.message.trim() || request.token !== await this.stagedToken(context)) throw fail('localChanged');
        const staged = Object.entries(draft.changes).filter(([, change]) => 'staged' in change);
        if (!staged.length) throw fail('nothingStaged');
        const ref = await this.api(context.api + '/git/ref/heads/' + encodeURIComponent(context.branch));
        if (ref.object.sha !== draft.head) throw fail('remoteChanged');
        const tree: { path: string; mode: string; type: string; sha: string | null }[] = [];
        for (const [path, change] of staged) {
          const blob = change.staged === null ? null : await this.api(context.api + '/git/blobs', 'POST', { content: base64(change.staged), encoding: 'base64' });
          tree.push({ path, mode: change.base?.mode ?? '100644', type: 'blob', sha: blob?.sha ?? null });
        }
        const result = await this.api(context.api + '/git/trees', 'POST', { base_tree: draft.tree, tree });
        const commit = await this.api(context.api + '/git/commits', 'POST', { message: request.message, tree: result.sha, parents: [draft.head] });
        // Non-fast-forward updates are rejected by GitHub. Never force-push.
        await this.api(context.api + '/git/refs/heads/' + encodeURIComponent(context.branch), 'PATCH', { sha: commit.sha, force: false });
        for (const entry of tree) {
          const change = draft.changes[entry.path];
          if (equal(change.data, change.staged)) {
            if (entry.sha) (draft.versions ??= {})[entry.path] = { sha: entry.sha, token: change.token };
            delete draft.changes[entry.path];
          } else {
            change.base = entry.sha ? { ...entry, sha: entry.sha } : undefined;
            delete change.staged; delete change.stagedId;
          }
        }
        draft.head = commit.sha; draft.tree = result.sha;
        await persist();
        return this.snapshot(context);
      }
      case 'create-branch': {
        if (!request.branch.trim() || /[~^:?*\[\\\x00-\x20]|\.\.|@\{/.test(request.branch)) throw fail('invalidBranch');
        await this.api(context.api + '/git/refs', 'POST', { ref: 'refs/heads/' + request.branch, sha: draft.head });
        return this.snapshot(context);
      }
      case 'switch-branch': {
        const reference = await this.api(context.api + '/git/ref/heads/' + encodeURIComponent(request.branch));
        if (Object.keys(draft.changes).length && reference.object.sha !== draft.head) throw fail('pendingChanges');
        const commit = await this.api(context.api + '/git/commits/' + reference.object.sha);
        context.branch = draft.branch = request.branch;
        draft.head = reference.object.sha; draft.tree = commit.tree.sha;
        await persist();
        return this.snapshot(context);
      }
      case 'merge-branch': {
        if (request.into !== context.branch || Object.keys(draft.changes).length) throw fail('pendingChanges');
        await this.api(context.api + '/merges', 'POST', { base: context.branch, head: request.branch });
        return this.snapshot(context);
      }
      default: throw fail('unsupported');
    }
  }
  request(request: SelectedRequest): Promise<any> {
    const task = async () => {
      // Reload drafts under a cross-tab lock before every operation. No token or
      // remote file cache is written to browser storage.
      this.contexts.clear();
      this.activeContexts.clear();
      if (['git-clone', 'worktree-list', 'worktree-open', 'worktree-add', 'delete-project-folder'].includes(request.operation)) throw fail('unsupported');
      if (request.operation === 'root') return { id: '/', name: 'GitHub' };
      if (request.operation === 'list' && request.folder === '/') {
        return (await this.repos()).map(repo => ({ id: githubRoot(repo.owner.login, repo.name, repo.default_branch || 'main'), name: repo.full_name, folder: true }));
      }
      if (request.operation === 'git') return this.git(request.folder, request.request);
      const result = await super.request(request);
      if (['open-project-folder', 'open-recent-project-folder', 'choose-project-folder'].includes(request.operation) && result?.id) {
        const loc = location(result.id);
        return { ...result, name: loc.owner + '/' + loc.repository };
      }
      return result;
    };
    const run = () => typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request('tinycad-github:' + this.accountId, task) : task();
    const result = this.queue.then(run);
    this.queue = result.then(() => {}, () => {});
    return result;
  }
}
