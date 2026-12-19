import { withCloudActivity } from './cloud/cloudActivity';
import { relativeWorkspacePath, workspaceParent } from './workspace/workspacePaths';
import { userManager } from './files';
import { connectedStorage, connectStorage, providerOf, providerPath, requestProvider, storagePath, storagePaths, type BrowserStorageProvider } from './cloud/storageProvider';
import { readWorkspaceLibrary } from './workspace/workspaceFiles';
import { serverStorage } from './workspace/serverStorage';
import { browserProjectSelection, downloadWorkspaceFile } from './workspace/browserWorkspace';
import { connectGoogleDrive, connectedDrive } from './google/driveConnection';
import { openCurrentAppUrl } from '../util/navigation';
import { blank } from './ioXml';
import { decodeDrawing, decodeProjectDrawing } from './dsnCodec';
import { checkProjectOpen, hierarchySymbolEvent, projectFolderOpened } from './projectStorage';
import type {
  ProjectOpenLocation,
  ProjectStorageRequest,
  ProjectStorageResult,
} from './projectStorage';
import { actionSetDocument } from '../state/dispatcher/AppDispatcher';
import type { docDrawing } from '../state/undo/undo';
import { openSchematicTabs, schematicTabDirty } from '../state/schematicTabs';
import i18n from '../i18n';
import { updateSymbol } from '../manipulators/updateSymbol';
import { updateView } from '../manipulators/updateView';
import { DocItemTypes, type Coordinate, type DocItem, type dsnSymbol } from '../model/dsnItem';
import type { Dispatch } from 'redux';
import type { MenuEditor } from '../state/actions/menuActions';

export const browserProjectHost = process.env.TARGET_SYSTEM === 'workspace' || process.env.TARGET_SYSTEM === 'web';
export const supportsProjects = process.env.TARGET_SYSTEM === 'electron' || browserProjectHost;

async function installBrowserProjectExample(
  request: Extract<ProjectStorageRequest, { operation: 'install-project-example' }>,
) {
  const { exampleResources } = await import('./examples');
  const example = await exampleResources.entry(request.groupId, request.exampleId);
  if (!example.project) throw new Error(i18n.t('browserStorage.unknownExample'));
  const files = process.env.TARGET_SYSTEM === 'web' ? await Promise.all([example.path, ...example.project.files].map(async (resource) => ({
    name: resource.split('/').pop(),
    data: await exampleResources.read(resource),
  }))) : [];
  const { pickWorkspaceProject } = await import('./workspace/projectPicker');
  return pickWorkspaceProject(undefined, undefined, {
    name: example.project.folder,
    async install(folder, provider) {
      if (process.env.TARGET_SYSTEM === 'workspace') {
        const destination = { ...request, selection: folder.id };
        return serverStorage(destination);
      }

      if ((await projectRequest({ operation: 'list', folder: folder.id, tree: true }, provider)).length)
        throw new Error(i18n.t('examples.emptyProjectRequired'));
      const written: ProjectStorageResult['write'][] = [];
      try {
        for (const file of files)
          written.push(await projectRequest({ operation: 'write', folder: folder.id, ...file }, provider));
        const opened = await projectRequest({ operation: 'open-project-folder', id: folder.id }, provider);
        const { id, name } = written[0];
        return { ...opened, initialDrawing: { id, name } };
      } catch (error) {
        // Roll back only the files this install created and that still have the
        // version it wrote. Other clients may be using the new folder already.
        await Promise.allSettled(written.map(async ({ id, version }) => {
          const current = await projectRequest({ operation: 'fingerprint', id }, provider);
          if (current === version)
            await projectRequest({ operation: 'trash', id, directory: false }, provider);
        }));
        throw error;
      }
    },
  });
}

async function browserProjectRequest(request: ProjectStorageRequest, explicitProvider?: BrowserStorageProvider): Promise<unknown> {
  if (request.operation === 'watch-folders') return;
  if (request.operation === 'install-project-example') return installBrowserProjectExample(request);
  const web = process.env.TARGET_SYSTEM === 'web';
  const recent = request.operation === 'recent-project-folder' || request.operation === 'recent-project-folders';
  // These reads also run on window focus. Reuse a connection without prompting.
  const canSignIn = !recent && !['list', 'scan-project-hierarchy', 'read-hierarchical-drawing'].includes(request.operation);
  const pathProvider = web ? requestProvider(request) : undefined;
  const projectProvider = 'project' in request && request.project
    ? providerOf(request.project) ?? 'google'
    : undefined;
  const provider = web ? explicitProvider ?? projectProvider ?? pathProvider ?? 'google' : undefined;
  if (provider === 'google' && pathProvider)
    throw new Error(i18n.t('browserStorage.fileUnavailable'));
  const google = provider === 'google' ? connectedDrive() ?? (canSignIn ? await connectGoogleDrive() : undefined) : undefined;
  const extra = provider && provider !== 'google' ? provider : undefined;
  const other = extra ? connectedStorage(extra) ?? (canSignIn ? await connectStorage(extra) : undefined) : undefined;
  const drive = google?.workspace ?? other;
  if (web && !drive) {
    if (recent) return request.operation === 'recent-project-folders' ? [] : null;
    if (['choose', 'choose-project-folder'].includes(request.operation)) return null;
    throw new Error(i18n.t('cloudStorage.sessionExpired'));
  }
  if (request.operation === 'edit-library') {
    const parameters = new URLSearchParams({ library: request.id });
    openCurrentAppUrl(parameters);
    return;
  }
  if (request.operation === 'reveal') {
    if (!request.directory) await downloadWorkspaceFile(request.id);
    return;
  }
  if (request.operation === 'read-project-library') {
    const name = request.name ?? request.id.split('/').pop();
    return extra ? readWorkspaceLibrary(request.id, name, '')
      : (google ?? userManager).loadLibrary(request.id, name, '');
  }
  if (request.operation === 'choose-project-folder') {
    const { pickWorkspaceProject } = await import('./workspace/projectPicker');
    return pickWorkspaceProject(undefined, provider);
  }
  const selectionRequired = ['choose', 'choose-hierarchical-drawing', 'choose-hierarchical-save'].includes(request.operation)
    || (request.operation === 'choose-project-libraries' && !request.id);
  let input = request as ProjectStorageRequest & { selection?: string; expectedVersion?: string };
  if (selectionRequired) {
    const choice = await browserProjectSelection(request, provider);
    if (!choice) return request.operation === 'choose-project-libraries' ? [] : null;
    if (request.operation === 'choose') return choice;
    input = { ...request, selection: choice.id, expectedVersion: choice.version };
  }
  if (!drive && request.operation === 'read-hierarchical-drawing' && request.filename.startsWith('/')) {
    input = { ...request, filename: relativeWorkspacePath(request.owner ? workspaceParent(request.owner) : request.project, request.filename) };
  }
  if (!drive && request.operation === 'rebase-hierarchical-links') {
    input = { ...request, links: request.links.map(({ owner, filename }) => ({
      owner, filename: filename.startsWith('/')
        ? relativeWorkspacePath(owner ? workspaceParent(owner) : request.project, filename) : filename,
    })) };
  }
  if (!extra) return drive ? drive.request(input) : serverStorage(input);
  const native = storagePaths(input, (id) => {
    if (providerOf(id) && providerOf(id) !== extra) throw new Error(i18n.t('browserStorage.fileUnavailable'));
    return providerPath(id, extra);
  });
  const result = await drive.request(native);
  return storagePaths(result, (id) => storagePath(extra, id));

}

export function projectRequest<T extends ProjectStorageRequest>(request: T, provider?: BrowserStorageProvider): Promise<ProjectStorageResult[T['operation']]> {
  const task = () => browserProjectRequest(request, provider);
  const choosing = request.operation.startsWith('choose') || request.operation === 'install-project-example';
  const response = browserProjectHost ? (choosing ? task() : withCloudActivity(task)) : window.electronAPI.projectFiles(request);
  return response as Promise<ProjectStorageResult[T['operation']]>;
}

const workspaceListeners = new Set<() => void>();
let workspacePoll: ReturnType<typeof setInterval>;
let workspaceRevision: string | undefined;
let polling = false;

async function pollWorkspace() {
  if (polling || document.hidden) return;
  polling = true;
  try {
    const revision = await serverStorage({ operation: 'workspace-revision' });
    if (workspaceRevision && workspaceRevision !== revision)
      workspaceListeners.forEach((listener) => listener());
    workspaceRevision = revision;
  } catch {
    // The next poll retries transient connectivity failures.
  } finally {
    polling = false;
  }
}

export function onProjectFoldersChanged(listener: () => void) {
  if (process.env.TARGET_SYSTEM === 'electron') return window.electronAPI.onProjectFoldersChanged(listener);
  if (process.env.TARGET_SYSTEM !== 'workspace') return () => {};
  workspaceListeners.add(listener);
  if (!workspacePoll) {
    void pollWorkspace();
    workspacePoll = setInterval(pollWorkspace, 3000);
  }
  return () => {
    workspaceListeners.delete(listener);
    if (!workspaceListeners.size) {
      clearInterval(workspacePoll);
      workspacePoll = undefined;
    }
  };
}

export function isProjectSchematicPath(project: string, filename: string) {
  const separator = project.includes('\\') ? '\\' : '/';
  const prefix = project.replace(/[\\/]$/, '') + separator;
  return separator === '\\'
    ? filename.toLowerCase().startsWith(prefix.toLowerCase())
    : filename.startsWith(prefix);
}

export async function readCurrentHierarchy(state: docDrawing, includeOpenDrawings = false) {
  const { drawing } = state.docStore.present;
  const project = state.schematicTabs?.projectRoot;
  if (!project) return drawing;
  const owner = state.altStore.file.id;
  const openDrawings = includeOpenDrawings ? openHierarchyEdits(state) : undefined;
  const { resolveProjectHierarchy } = await import('./projectHierarchy');
  return resolveProjectHierarchy(drawing, project, typeof owner === 'string' ? owner : undefined, openDrawings);
}

export function openHierarchyEdits(state: docDrawing) {
  return new Map(openSchematicTabs(state).flatMap(({ tab }) =>
    typeof tab.file.id === 'string' && schematicTabDirty(tab)
      ? [[tab.file.id, tab.history.present.drawing] as const] : [],
  ));
}

function linkedSchematicAt(state: docDrawing, point: Coordinate) {
  const { schematicTabs, docStore: { present } } = state;
  const { view, drawing, editLibrary, heterogeneous } = present;
  const sheet = drawing.sheets[view.selected_sheet];
  if (!schematicTabs?.projectRoot || editLibrary || view.add || !sheet ||
      sheet.hierarchicalSymbol || sheet.kind === 'simulation') return;

  const isLinked = (item: DocItem): item is dsnSymbol =>
    item?.NodeName === DocItemTypes.Symbol && item.hierarchicalFile !== undefined;
  const hit = new updateView().is_inside(view, sheet, point, 0, false, false, heterogeneous);
  if (hit) return isLinked(hit.item) ? hit.item : undefined;

  // A block can have an unfilled outline. Only use its bounds when no item was hit.
  return sheet.items.findLast((item) => {
    if (!isLinked(item) || view.hiddenItemIds?.includes(item._id)) return false;
    const { x1, y1, x2, y2 } = new updateSymbol(item).getBoundingRect();
    return point[0] >= x1 && point[0] <= x2 && point[1] >= y1 && point[1] <= y2;
  });
}

export function handleSchematicDoubleClick(action: MenuEditor) {
  return (dispatch: Dispatch, getState: () => docDrawing) => {
    const item = linkedSchematicAt(getState(), action.p);
    if (!item) {
      dispatch(action);
      return;
    }
    window.dispatchEvent(new CustomEvent(hierarchySymbolEvent, {
      detail: { command: 'open', symbolId: item._id },
    }));
  };
}

export function assertProjectCanOpen(state: docDrawing) {
  if (
    state.altStore.saveInProgress ||
    state.docStore.present.drawingVersion !== state.altStore.savedVersion ||
    openSchematicTabs(state).some(({ tab }) => schematicTabDirty(tab)) ||
    !window.dispatchEvent(new Event(checkProjectOpen, { cancelable: true }))
  ) throw new Error(i18n.t('examples.saveBeforeOpeningProject'));
}

// Electron's menu can select a folder while the project workspace is still loading.
let pendingProjectFolder: ProjectOpenLocation | undefined;

export function activateProjectFolder(root: ProjectOpenLocation) {
  pendingProjectFolder = root;
  window.dispatchEvent(new CustomEvent(projectFolderOpened, { detail: root }));
}

export function takePendingProjectFolder() {
  const root = pendingProjectFolder;
  pendingProjectFolder = undefined;
  return root;
}

export async function openProjectFolder(getState: () => docDrawing, recentId?: string) {
  assertProjectCanOpen(getState());
  let provider: BrowserStorageProvider | undefined;
  if (process.env.TARGET_SYSTEM === 'web' && recentId) {
    provider = providerOf(recentId) ?? 'google';
    const connection = provider === 'google' ? await connectGoogleDrive() : await connectStorage(provider);
    if (!connection) return false;
    assertProjectCanOpen(getState());
  }
  const root = recentId
    ? await projectRequest({ operation: 'open-recent-project-folder', id: recentId }, provider)
    : browserProjectHost
      ? await (await import('./workspace/projectPicker')).pickWorkspaceProject(getState().schematicTabs?.projectRoot, provider)
      : await projectRequest({ operation: 'choose-project-folder' });
  if (root) {
    assertProjectCanOpen(getState());
    activateProjectFolder(root);
  }
  return !!root;
}

export async function openLaunchedProject(getState: () => docDrawing) {
  assertProjectCanOpen(getState());
  const launch = await projectRequest({ operation: 'open-launch' });
  if (!launch) return;
  assertProjectCanOpen(getState());
  const root = await projectRequest({
    operation: 'activate-launch',
    ticket: launch.ticket,
  });
  assertProjectCanOpen(getState());
  activateProjectFolder(root);
}

export async function readProjectDrawing(file: {
  id: string;
  name: string;
  folder: string;
}, project?: string, snapshot?: { data: Uint8Array; version?: string }) {
  const { data, version } = snapshot ?? await projectRequest({
    operation: 'read',
    id: file.id,
  });
  let drawing = project && isProjectSchematicPath(project, file.id)
    ? await decodeProjectDrawing(data, file.id.slice(project.length).replace(/^[\\/]/, '').replaceAll('\\', '/'))
    : data.length ? await decodeDrawing(data) : blank();
  if (project) {
    const { resolveProjectHierarchy } = await import('./projectHierarchy');
    drawing = await resolveProjectHierarchy(drawing, project, file.id);
  }
  return actionSetDocument(drawing, file.name, file.id, file.folder, version);
}
