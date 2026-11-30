import i18n from '../../i18n';
import { useTranslation } from 'react-i18next';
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
import { validWorkspaceName } from '../../../shared/projectFiles';
import { drawingFileName, isDrawingFile } from '../../../shared/drawingFiles';
import type {
  ProjectItem,
  ProjectLocation,
  ProjectStorageRequest,
} from '../projectStorage';
import { projectRequest } from '../projects';
import { providerOf, type BrowserStorageProvider } from '../cloud/storageProvider';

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

function WorkspacePicker({
  options,
  initial,
  finish,
}: {
  options: PickerOptions;
  initial: ProjectLocation;
  finish(value?: Choice): void;
}) {
  const { t } = useTranslation();
  const styles = usePickerStyles();
  const start = options.start ?? initial.id;
  const boundary = options.boundary ?? initial.id;
  const [folder, setFolder] = useState(start);
  const [name, setName] = useState(options.name ?? '');
  const [selected, setSelected] = useState<ProjectItem>();
  const [items, setItems] = useState<ProjectItem[]>([]);
  const [revision, refresh] = useState(0);
  const [newFolder, setNewFolder] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  useEffect(() => {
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
  }, [folder, options.provider, revision]);

  async function submit() {
    if (busy || creating) return;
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
    if (id !== initial.id) return id.split('/').pop() || id;
    if (id !== '/') return initial.name;
    return process.env.TARGET_SYSTEM === 'web' ? t('browserStorage.myDrive') : t('browserStorage.workspace');
  };
  const path = [folder];
  while (path[0] !== boundary && path[0] !== initial.id) {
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
    <Dialog open onOpenChange={(_, data) => { if (!data.open) finish(); }}>
      <DialogSurface className={styles.surface}>
        <DialogBody className={styles.body}>
          <DialogTitle>{options.title}</DialogTitle>
          <DialogContent className={styles.content}>
            <div className={styles.toolbar}>
              <Button
                appearance="subtle"
                icon={<ArrowUpRegular />}
                aria-label={t('browserStorage.upFolder')}
                title={t('browserStorage.upFolder')}
                disabled={folder === boundary}
                onClick={() => navigate(workspaceParent(folder))}
              />
              <nav className={styles.path} aria-label={t('browserStorage.currentFolder')}>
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
            <div className={styles.panel} aria-busy={busy}>
              {busy ? (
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
              ) : !error && (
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
              disabled={busy || creating || (options.mode === 'open' && !selected)}
              onClick={submit}>
              {options.mode === 'save' ? t('toolbar.save')
                : options.mode === 'folder' ? t('browserStorage.chooseFolder')
                : t('toolbar.open')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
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
    <WorkspacePicker options={options} initial={initial} finish={finish} />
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
