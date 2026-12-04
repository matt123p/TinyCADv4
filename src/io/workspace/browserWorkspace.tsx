import i18n from '../../i18n';
import { useTranslation } from 'react-i18next';
import { isFileInProject } from './projectMembership';
import { workspaceParent } from './workspacePaths';
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  FluentProvider,
  Input,
  Spinner,
  makeStyles,
  tokens,
  webLightTheme,
} from '@fluentui/react-components';
import { ArrowUpRegular, ChevronRightRegular, DocumentRegular, FolderAddRegular, FolderRegular } from '@fluentui/react-icons';
import { saveAs } from 'file-saver';
import { isVhdlFile } from '../../../shared/designExports';
import { validWorkspaceName } from '../../../shared/projectFiles';
import { drawingFileName, isDrawingFile } from '../../../shared/drawingFiles';
import type {
  ProjectItem,
  ProjectLocation,
  ProjectStorageRequest,
} from '../projectStorage';
import { projectRequest } from '../projects';
import { connectedStorage, providerOf, type BrowserStorageProvider } from '../cloud/storageProvider';
import { lastCloudProvider } from '../cloud/cloudPreferences';
import { providerName } from '../cloud/cloudSession';
import { connectedDrive } from '../google/driveConnection';
import { CloudPickerHeader, CloudProviderPicker, useCloudPickerConnection } from '../../components/cloud/CloudProviderPicker';
import { LocalFileDropTarget } from '../filesystem/localFileDrop';

type PickerOptions = {
  title: string;
  provider?: BrowserStorageProvider;
  start?: string;
  boundary?: string;
  mode: 'folder' | 'open' | 'save';
  name?: string;
  accept?: (name: string) => boolean;
};
type Choice = ProjectLocation & {
  folder: string;
  existing?: ProjectItem;
  version?: string;
};

const usePickerStyles = makeStyles({
  surface: {
    width: 'min(560px, calc(100vw - 32px))',
    height: 'min(490px, calc(100dvh - 32px))',
    maxWidth: '100%',
  },
  body: {
    height: '100%',
    minHeight: 0,
    gridTemplateRows: 'auto minmax(0, 1fr) auto',
  },
  content: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    minHeight: 0,
  },
  toolbar: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  path: {
    display: 'flex',
    flex: 1,
    alignItems: 'center',
    gap: '4px',
    minWidth: 0,
    overflowX: 'auto',
    whiteSpace: 'nowrap',
    color: tokens.colorNeutralForeground2,
    '& > svg': { flexShrink: 0 },
    '& > button': { flexShrink: 0 },
  },
  current: { color: tokens.colorNeutralForeground1, fontWeight: tokens.fontWeightSemibold },
  panel: {
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    flex: '1 1 0',
    minHeight: 0,
    overflowY: 'auto',
    '&[aria-disabled="true"]': { backgroundColor: tokens.colorNeutralBackgroundDisabled },
  },
  list: { paddingBlock: '4px' },
  row: {
    '&:disabled': { color: tokens.colorNeutralForegroundDisabled },
  },
  form: { display: 'flex', gap: '8px', alignItems: 'end', '& > div': { flex: 1 } },
  message: { margin: '12px', color: tokens.colorNeutralForeground2 },
  error: { margin: 0, color: tokens.colorPaletteRedForeground1 },
  footer: { gap: '8px', '& > button': { whiteSpace: 'nowrap' } },
});

function PickerDialog({ title, finish, children, localDrop }: {
  title: string;
  localDrop?: boolean;
  finish(): void;
  children: React.ReactNode;
}) {
  const styles = usePickerStyles();
  const preventDrop = localDrop ? (event: React.DragEvent) => event.preventDefault() : undefined;
  return (
    <Dialog open onOpenChange={(_, data) => { if (!data.open) finish(); }}>
      <DialogSurface className={styles.surface} onDragOver={preventDrop} onDrop={preventDrop}>
        <DialogBody className={styles.body}>
          <DialogTitle>{title}</DialogTitle>
          {children}
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

function WorkspacePicker({
  options,
  initial,
  sources,
  loadingSource = false,
  finish,
}: {
  options: PickerOptions;
  initial?: ProjectLocation;
  sources?: React.ReactNode;
  loadingSource?: boolean;
  finish(value?: Choice): void;
}) {
  const { t } = useTranslation();
  const styles = usePickerStyles();
  const boundary = options.boundary ?? initial?.id;
  const [folder, setFolder] = useState(initial ? options.start ?? initial.id : '/');
  const [name, setName] = useState(options.name ?? '');
  const [selected, setSelected] = useState<ProjectItem>();
  const [items, setItems] = useState<ProjectItem[]>([]);
  const [revision, refresh] = useState(0);
  const [newFolder, setNewFolder] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(Boolean(initial));
  const disabled = !initial;

  useEffect(() => {
    if (disabled) return;
    let current = true;
    setBusy(true);
    setError('');
    setItems([]);
    setSelected(undefined);
    void projectRequest({ operation: 'list', folder, tree: true }, options.provider)
      .then(
        (entries) => {
          if (current)
            setItems(
              entries.sort(
                (a, b) =>
                  Number(b.folder) - Number(a.folder) ||
                  a.name.localeCompare(b.name),
              ),
            );
        },
        (error) => {
          if (current) setError(error instanceof Error ? error.message : String(error));
        },
      )
      .finally(() => {
        if (current) setBusy(false);
      });
    return () => {
      current = false;
    };
  }, [disabled, folder, options.provider, revision]);

  async function submit() {
    if (!initial || busy || creating) return;
    if (options.mode === 'open') {
      if (selected && !selected.folder)
        finish({ ...selected, folder, existing: selected });
      return;
    }
    if (options.mode === 'folder') {
      finish({
        id: folder,
        folder,
        name: folder === initial.id ? initial.name : folder.split('/').pop(),
      });
      return;
    }
    const filename = name.trim();
    if (
      !validWorkspaceName(filename) ||
      (options.accept && !options.accept(filename))
    ) {
      setError(t('browserStorage.invalidFileName'));
      return;
    }
    const existing = items.find((item) => item.name === filename);
    if (existing?.folder || existing?.unsupported) {
      setError(t('browserStorage.differentFileName'));
      return;
    }
    setBusy(true);
    try {
      const version = existing
        ? await projectRequest({ operation: 'fingerprint', id: existing.id }, options.provider)
        : undefined;
      if (existing && !window.confirm(t('browserStorage.replaceFile', { name: filename }))) return;
      finish({
        id: folder.replace(/\/$/, '') + '/' + filename,
        folder,
        name: filename,
        existing,
        version,
      });
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function makeFolder() {
    setBusy(true);
    setError('');
    try {
      const created = await projectRequest({
        operation: 'mkdir',
        folder,
        name: newFolder.trim(),
      }, options.provider);
      setCreating(false);
      setNewFolder('');
      setFolder(created.id);
      refresh((value) => value + 1);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  }

  const location = (id: string) => {
    if (!initial) return providerName(options.provider ?? 'google');
    if (id !== initial.id) return id.split('/').pop() || id;
    if (id !== '/') return initial.name;
    return process.env.TARGET_SYSTEM === 'web' ? t('browserStorage.myDrive') : t('browserStorage.workspace');
  };
  const path = [folder];
  while (path[0] !== boundary && path[0] !== initial?.id) {
    const parent = workspaceParent(path[0]);
    if (parent === path[0]) break;
    path.unshift(parent);
  }
  const visible = items.filter((item) =>
    item.folder || (options.mode !== 'folder' && (!options.accept || options.accept(item.name))),
  );
  const navigate = (id: string) => {
    setCreating(false);
    setNewFolder('');
    setFolder(id);
  };
  return (
    <>
      <DialogContent className={styles.content}>
        {sources}
        <div className={styles.toolbar}>
          <Button
            appearance="subtle"
            icon={<ArrowUpRegular />}
            aria-label={t('browserStorage.upFolder')}
            title={t('browserStorage.upFolder')}
            disabled={disabled || folder === boundary}
            onClick={() => navigate(workspaceParent(folder))}
          />
          <nav className={styles.path} aria-label={t('browserStorage.currentFolder')}
            aria-disabled={disabled || undefined}>
            {path.map((id, index) => (
              <React.Fragment key={id}>
                {index > 0 && <ChevronRightRegular aria-hidden="true" />}
                {id === folder ? (
                  <span className={styles.current} aria-current="location">{location(id)}</span>
                ) : (
                  <Button appearance="subtle" size="small" onClick={() => navigate(id)}>
                    {location(id)}
                  </Button>
                )}
              </React.Fragment>
            ))}
          </nav>
          {options.mode !== 'open' && (
            <Button icon={<FolderAddRegular />} disabled={busy} aria-expanded={creating}
              onClick={() => setCreating(!creating)}>
              {t('library.newFolderDefault')}
            </Button>
          )}
        </div>
        {creating && (
          <form className={styles.form} onSubmit={(event) => {
            event.preventDefault();
            if (!busy && validWorkspaceName(newFolder.trim())) void makeFolder();
          }}>
            <Field label={t('library.folderNamePrompt')}>
              <Input autoFocus value={newFolder} onChange={(_, data) => setNewFolder(data.value)} />
            </Field>
            <Button type="submit" disabled={busy || !validWorkspaceName(newFolder.trim())}>
              {t('library.createFolder')}
            </Button>
          </form>
        )}
        <div className={styles.panel} role="group" aria-label={t('browserStorage.filesAndFolders')}
          aria-disabled={disabled || undefined} aria-busy={busy || loadingSource}>
          {busy || loadingSource ? (
            <Spinner className={styles.message} size="small" label={t('browserStorage.loadingFiles')} />
          ) : visible.length ? (
            <ul className={`project-files ${styles.list}`} aria-label={t('browserStorage.filesAndFolders')}>
              {visible.map((item) => {
                const Icon = item.folder ? FolderRegular : DocumentRegular;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      className={`project-file-row ${styles.row}`}
                      aria-current={selected?.id === item.id || undefined}
                      disabled={item.unsupported}
                      title={item.name}
                      onClick={() => {
                        setError('');
                        if (item.folder) navigate(item.id);
                        else {
                          setSelected(item);
                          if (options.mode === 'save') setName(item.name);
                        }
                      }}
                      onDoubleClick={() => {
                        if (!item.folder && !item.unsupported && options.mode === 'open')
                          finish({ ...item, folder, existing: item });
                      }}
                    >
                      <Icon aria-hidden="true" />
                      <span>{item.name}</span>
                      {item.folder && <ChevronRightRegular aria-hidden="true" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : initial && !error && (
            <p className={styles.message}>{t('browserStorage.emptyFileList')}</p>
          )}
        </div>
        {options.mode === 'save' && (
          <Field label={t('browserStorage.fileName')}>
            <Input value={name} onChange={(_, data) => {
              setName(data.value);
              setError('');
            }} onKeyDown={(event) => { if (event.key === 'Enter') void submit(); }} />
          </Field>
        )}
        {error && <p className={styles.error} role="alert">{error}</p>}
      </DialogContent>
      <DialogActions className={styles.footer}>
        <Button onClick={() => finish()}>{t('common.cancel')}</Button>
        <Button appearance="primary"
          disabled={disabled || busy || creating || (options.mode === 'open' && !selected)}
          onClick={submit}>
          {options.mode === 'save' ? t('toolbar.save')
            : options.mode === 'folder' ? t('browserStorage.chooseFolder')
            : t('toolbar.open')}
        </Button>
      </DialogActions>
    </>
  );
}

export function showWorkspaceDialog<T>(
  render: (finish: (value?: T) => void) => React.ReactNode,
) {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  return new Promise<T | undefined>((resolve) => {
    const finish = (value?: T) => {
      root.unmount();
      container.remove();
      resolve(value);
    };
    root.render(
      <FluentProvider theme={webLightTheme}>{render(finish)}</FluentProvider>,
    );
  });
}

export async function pickWorkspace(options: PickerOptions) {
  const initial = await projectRequest({ operation: 'root' }, options.provider ?? providerOf(options.start));
  return showWorkspaceDialog<Choice>((finish) => (
    <PickerDialog title={options.title} finish={finish}>
      <WorkspacePicker options={options} initial={initial} finish={finish} />
    </PickerDialog>
  ));
}

type WebFileChoice = Choice | { localFile: File };
type WebFileSource = BrowserStorageProvider | 'local';

function WebCloudFileSource({ provider, project, title, connection, onProviderChange, selectLocal, finish }: {
  provider: BrowserStorageProvider;
  project?: string;
  title: string;
  connection: ReturnType<typeof useCloudPickerConnection>;
  onProviderChange(provider: BrowserStorageProvider): void;
  selectLocal?(): void;
  finish(value?: WebFileChoice): void;
}) {
  const { t } = useTranslation();
  const styles = usePickerStyles();
  const [root, setRoot] = useState<ProjectLocation>();
  const [rootError, setRootError] = useState('');

  useEffect(() => {
    if (!connection.connected) return;
    let current = true;
    void projectRequest({ operation: 'root' }, provider).then((location) => {
      if (current) setRoot(location);
    }).catch(() => {
      if (current) setRootError(t('cloudStorage.connectionFailed', { provider: providerName(provider) }));
    });
    return () => { current = false; };
  }, [connection.connected, provider, t]);

  return (
    <WorkspacePicker
      key={root?.id}
      options={{
        title,
        mode: 'open',
        provider,
        start: provider === (providerOf(project) ?? 'google') ? project : undefined,
        accept: (name) => isDrawingFile(name) || /\.tclib$/i.test(name),
      }}
      initial={root}
      loadingSource={connection.restoring || (connection.connected && !root && !rootError)}
      sources={
        <>
          <CloudPickerHeader provider={provider} connection={connection} onChange={onProviderChange}
            selectLocal={selectLocal} />
          {rootError && <p role="alert" className={styles.error}>{rootError}</p>}
        </>
      }
      finish={finish}
    />
  );
}

function WebFilePicker({ project, allowLocal, finish }: {
  project?: string;
  allowLocal: boolean;
  finish(value?: WebFileChoice): void;
}) {
  const { t } = useTranslation();
  const styles = usePickerStyles();
  const [source, setSource] = useState<WebFileSource>(() => {
    if (connectedDrive()) return 'google';
    if (connectedStorage('onedrive')) return 'onedrive';
    if (connectedStorage('dropbox')) return 'dropbox';
    return lastCloudProvider() ?? providerOf(project) ?? (allowLocal ? 'local' : 'google');
  });
  const local = source === 'local';
  const connection = useCloudPickerConnection(local ? 'google' : source, !local);
  const title = t(allowLocal ? 'browserStorage.openFile' : 'browserStorage.openCloudFile');
  const selectLocal = allowLocal ? () => setSource('local') : undefined;

  // The sign-in dialog uses a separate React root. Only one modal can manage focus at a time.
  if (connection.connecting) return null;

  return (
    <PickerDialog title={title} finish={finish} localDrop={local}>
      {local ? (
        <>
          <DialogContent className={styles.content}>
            <CloudProviderPicker onChange={setSource} selectLocal={selectLocal} />
            <LocalFileDropTarget openFile={(localFile) => finish({ localFile })} fill />
          </DialogContent>
          <DialogActions className={styles.footer}>
            <Button onClick={() => finish()}>{t('common.cancel')}</Button>
          </DialogActions>
        </>
      ) : (
        <WebCloudFileSource key={source} provider={source} project={project} title={title}
          connection={connection} onProviderChange={setSource} selectLocal={selectLocal} finish={finish} />
      )}
    </PickerDialog>
  );
}

export function pickWebFile(project: string | undefined, allowLocal: boolean) {
  return showWorkspaceDialog<WebFileChoice>((finish) => (
    <WebFilePicker project={project} allowLocal={allowLocal} finish={finish} />
  ));
}

export async function browserProjectSelection(request: ProjectStorageRequest, provider?: BrowserStorageProvider) {
  switch (request.operation) {
    case 'choose':
      return pickWorkspace({ provider, title: i18n.t('browserStorage.chooseFolder'), mode: 'folder' });
    case 'choose-project-libraries':
      if (!request.id)
        return pickWorkspace({
          provider,
          title: i18n.t('library.addExistingLibrary'),
          accept: (name) => /\.tclib$/i.test(name),
          mode: 'open',
        });
      break;
    case 'choose-hierarchical-drawing':
      return pickWorkspace({
          provider,
        title: i18n.t('browserStorage.chooseLinkedDrawing'),
        start: request.project,
        boundary: request.project,
        accept: isDrawingFile,
        mode: 'open',
      });
    case 'choose-vhdl-save':
      return pickWorkspace({
        provider,
        title: i18n.t('toolbar.createVhdlFile'),
        start: request.owner && isFileInProject(request.project, request.owner)
          ? workspaceParent(request.owner)
          : request.project,
        boundary: request.project,
        name: request.name,
        accept: isVhdlFile,
        mode: 'save',
      });
    case 'choose-hierarchical-save': {
      const name = drawingFileName(request.name, request.compressed);
      return pickWorkspace({
          provider,
        title: i18n.t('browserStorage.saveLinkedDrawing'),
        start: request.owner?.startsWith(
          request.project.replace(/\/$/, '') + '/',
        )
          ? workspaceParent(request.owner)
          : request.project,
        boundary: request.project,
        name,
        accept: (value) =>
          value.toLowerCase().endsWith(request.compressed ? '.dzn' : '.dsn'),
        mode: 'save',
      });
    }
  }
}

export async function downloadWorkspaceFile(
  id: string,
  name = id.split('/').pop(),
) {
  const { data } = await projectRequest({ operation: 'read', id });
  saveAs(new Blob([new Uint8Array(data).buffer]), name);
}
