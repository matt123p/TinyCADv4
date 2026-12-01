import { useTranslation } from 'react-i18next';
import React, { useEffect, useId, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Spinner,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import {
  AddRegular,
  DeleteRegular,
  FolderOpenRegular,
  FolderRegular,
} from '@fluentui/react-icons';
import {
  isWorkspaceProjectId,
  validWorkspaceName,
} from '../../../shared/projectFiles';
import type { ProjectLocation, ProjectOpenLocation } from '../projectStorage';
import { projectFilesChanged } from '../projectStorage';
import { projectRequest } from '../projects';
import { connectStorage, restoreStorage, providerPath, type BrowserStorageProvider } from '../cloud/storageProvider';
import { GitHubInstallationLink, providerName, remoteProviders } from '../cloud/cloudSession';
import { lastCloudProvider } from '../cloud/cloudPreferences';
import { connectGoogleDrive, restoreGoogleDrive } from '../google/driveConnection';
import { CloudProviderIcon } from '../../components/cloud/CloudProviderIcon';
import { showWorkspaceDialog } from './browserWorkspace';

const useStyles = makeStyles({
  surface: {
    width: 'min(560px, calc(100vw - 32px))',
    height: 'min(620px, calc(100dvh - 32px))',
    maxWidth: '100%',
    overflow: 'hidden',
  },
  body: {
    height: '100%',
    minHeight: 0,
    gridTemplateRows: 'auto minmax(0, 1fr) auto',
  },
  content: {
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    overflowY: 'auto',
  },
  intro: { margin: 0, color: tokens.colorNeutralForeground2 },
  toolbar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    minHeight: '32px',
  },
  heading: { margin: 0, fontSize: tokens.fontSizeBase400 },
  panel: {
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    flex: '1 1 0',
    minHeight: '112px',
    overflowY: 'auto',
    overflowWrap: 'anywhere',
  },
  list: { padding: '4px 0' },
  item: {
    display: 'flex',
    alignItems: 'center',
    paddingRight: '4px',
    '& > .project-file-row': {
      flex: 1,
      minWidth: 0,
      backgroundColor: 'transparent',
    },
    '&:hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
    '&[data-selected]': { backgroundColor: tokens.colorBrandBackground2 },
    '&:hover > .fui-Button, &:focus-within > .fui-Button': { opacity: 1 },
  },
  bin: {
    flexShrink: 0,
    opacity: 0,
    '@media (hover: none)': { opacity: 1 },
  },
  message: { margin: '12px' },
  form: { display: 'grid', gap: '12px', padding: '12px' },
  warning: { margin: 0, color: tokens.colorPaletteRedForeground1 },
  footer: {
    display: 'flex',
    flexDirection: 'row',
    justifySelf: 'stretch',
    gridRowStart: 3,
    gridRowEnd: 4,
    justifyContent: 'flex-end',
    gap: '8px',
    '& > button': { whiteSpace: 'nowrap' },
  },
});

type ExampleDestination = {
  name: string;
  install(folder: ProjectLocation, provider?: BrowserStorageProvider): Promise<ProjectOpenLocation>;
};

export function ProjectPicker({
  activeProject,
  provider: initialProvider,
  example,
  finish,
}: {
  activeProject?: string;
  provider?: BrowserStorageProvider;
  example?: ExampleDestination;
  finish(project?: ProjectOpenLocation): void;
}) {
  const styles = useStyles();
  const { t } = useTranslation();
  const formId = useId();
  const web = process.env.TARGET_SYSTEM === 'web';
  const [provider, setProvider] = useState<BrowserStorageProvider>(initialProvider ?? (web ? lastCloudProvider() : undefined) ?? 'google');
  const [connectedProvider, setConnectedProvider] = useState<BrowserStorageProvider>();
  const connected = !web || connectedProvider === provider;
  const github = web && provider === 'github';
  const [folders, setFolders] = useState<ProjectLocation[]>([]);
  const [selected, setSelected] = useState<string>();
  const [mode, setMode] = useState<'create' | 'delete'>(example && !github ? 'create' : undefined);
  const [name, setName] = useState(example?.name ?? '');
  const [loading, setLoading] = useState(!example);
  const [busy, setBusy] = useState(false);
  const [revision, refresh] = useState(0);
  const [error, setError] = useState('');
  const [identity, setIdentity] = useState<string>();
  const project = folders.find(({ id }) => id === selected);

  useEffect(() => {
    if (web && !connected || example && !github) return;
    let current = true;
    setLoading(true);
    void projectRequest({ operation: 'list', folder: '/', tree: true }, provider)
      .then((items) => {
        if (current)
          setFolders(
            items
              .filter(
                (item) =>
                  item.folder &&
                  !item.unsupported &&
                  isWorkspaceProjectId(providerPath(item.id)),
              )
              .sort((a, b) => a.name.localeCompare(b.name)),
          );
      })
      .catch((error) => {
        if (current) setError(String(error));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [example, provider, connected, revision, github]);

  useEffect(() => {
    if (!web) return;
    let current = true;
    setConnectedProvider(undefined);
    setFolders([]);
    setSelected(undefined);
    setError('');
    setLoading(true);
    const restore = provider === 'google' ? restoreGoogleDrive() : restoreStorage(provider);
    void restore.then(connection => {
      if (current) setConnectedProvider(connection ? provider : undefined);
    }).catch(error => { if (current) setError(String(error)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [provider, web]);

  async function connect() {
    await run(async () => {
      const connection = provider === 'google' ? await connectGoogleDrive() : await connectStorage(provider);
      if (connection) setConnectedProvider(provider);
    });
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  function chooseMode(next?: typeof mode) {
    setMode(next);
    setName('');
    setError('');
    setIdentity(undefined);
  }

  async function open(id: string) {
    if (example && github) {
      const installed = await example.install({ id, name: folders.find(folder => folder.id === id)?.name ?? name }, provider);
      finish(installed);
    } else finish(await projectRequest({ operation: 'open-project-folder', id }));
  }

  function create() {
    const trimmed = name.trim();
    if (!validWorkspaceName(trimmed) || busy) return;
    void run(async () => {
      const folder = await projectRequest({
        operation: 'mkdir',
        folder: '/',
        name: trimmed,
      }, provider);
      if (example) {
        const installed = await example.install(folder, web ? provider : undefined);
        window.dispatchEvent(new Event(projectFilesChanged));
        finish(installed);
      } else {
        window.dispatchEvent(new Event(projectFilesChanged));
        refresh((n) => n + 1);
        await open(folder.id);
      }
    });
  }

  function confirmDelete(project: ProjectLocation) {
    if (project.id === activeProject || busy) return;
    void run(async () => {
      const value = await projectRequest({
        operation: 'folder-identity',
        id: project.id,
      });
      setSelected(project.id);
      chooseMode('delete');
      setIdentity(value);
    });
  }

  function remove() {
    if (
      !project ||
      project.id === activeProject ||
      !identity ||
      name !== project.name ||
      busy
    )
      return;
    void run(async () => {
      await projectRequest({
        operation: 'delete-project-folder',
        id: project.id,
        name,
        identity,
      });
      setSelected(undefined);
      chooseMode();
      refresh((n) => n + 1);
      window.dispatchEvent(new Event(projectFilesChanged));
    });
  }

  return (
    <Dialog
      open
      onOpenChange={(_, { open }) => {
        if (!open && !busy) finish();
      }}
    >
      <DialogSurface className={styles.surface}>
        <DialogBody className={styles.body}>
          <DialogTitle>{t(example || mode === 'create' ? 'browserStorage.newProject' : 'browserStorage.openProject')}</DialogTitle>
          <DialogContent className={styles.content}>
            {web && <Field label={t('cloudStorage.storageProvider')}>
              <div role="group" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {remoteProviders.map(next => <Button key={next}
                  icon={<CloudProviderIcon provider={next} />}
                  title={t('cloudStorage.useProvider', { provider: providerName(next) })}
                  aria-pressed={provider === next}
                  appearance="secondary"
                  style={provider === next ? { borderColor: tokens.colorBrandStroke1, background: tokens.colorBrandBackground2 } : undefined}
                  disabled={busy}
                  onClick={() => { setProvider(next); if (next === 'github') setMode(undefined); else if (example) setMode('create'); }}>{providerName(next)}</Button>)}
              </div>
            </Field>}
            {web && !connected && <Button disabled={busy || loading}
              onClick={() => { void connect(); }}>
              {t('cloudStorage.connect', { provider: providerName(provider) })}
            </Button>}
            {busy && <Spinner size="tiny" label={t('cloudStorage.working')} />}
            <p className={styles.intro}>
              {example
                ? t('examples.projectDestination')
                : github ? t('githubStorage.projectIntro')
                : process.env.TARGET_SYSTEM === 'web'
                ? provider === 'google' || !provider
                  ? t('browserStorage.driveProjectsIntro')
                  : t('cloudStorage.projectLocation', { provider: providerName(provider) })
                : t('browserStorage.workspaceProjectsIntro')}
            </p>
            {github && <>
              <a href="https://github.com/new" target="_blank" rel="noopener noreferrer">{t('githubStorage.createRepository')}</a>
              <GitHubInstallationLink />
            </>}
            {!example && <div className={styles.toolbar}>
              <h3 className={styles.heading} aria-disabled={web && !connected || undefined}>
                {mode === 'create'
                  ? t('browserStorage.newProject')
                  : mode === 'delete'
                  ? t('browserStorage.deleteProject')
                  : t(github ? 'githubStorage.repositories' : 'browserStorage.projectFolders')}
              </h3>
              {github && <Button disabled={busy || loading || !connected} onClick={() => refresh(n => n + 1)}>{t('githubStorage.refreshRepositories')}</Button>}
              {!mode && !github && (
                <Button
                  icon={<AddRegular />}
                  disabled={busy || loading || (web && !connected)}
                  onClick={() => chooseMode('create')}
                >
{t('browserStorage.newProject')}
                </Button>
              )}
            </div>}
            <div className={styles.panel} aria-disabled={web && !connected || undefined}>
              {mode ? (
                <form
                  id={formId}
                  className={styles.form}
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (mode === 'create') create();
                    else remove();
                  }}
                >
                  {mode === 'delete' && project && (
                    <p className={styles.warning}>
                      {t('browserStorage.trashProject', { name: project.name })}
                    </p>
                  )}
                  <Field
                    label={
                      mode === 'create'
                        ? t('browserStorage.newProjectName')
                        : t('browserStorage.confirmProjectName')
                    }
                  >
                    <Input
                      autoFocus
                      value={name}
                      disabled={busy || (web && !connected)}
                      onChange={(_, data) => setName(data.value)}
                    />
                  </Field>
                  {error && (
                    <p role="alert" className={styles.warning}>
                      {error}
                    </p>
                  )}
                </form>
              ) : (
                <>
                  {loading ? (
                    <Spinner
                      className={styles.message}
                      size="small"
                      label={t('browserStorage.loadingProjects')}
                    />
                  ) : folders.length ? (
                    <ul
                      className={`project-files ${styles.list}`}
                      aria-label={t(github ? 'githubStorage.repositories' : 'browserStorage.projectFolders')}
                    >
                      {folders.map((folder) => {
                        const { id, name } = folder;
                        const current = id === activeProject;
                        return (
                          <li
                            key={id}
                            className={styles.item}
                            data-selected={id === selected || undefined}
                          >
                            <button
                              type="button"
                              className="project-file-row"
                              aria-current={id === selected || undefined}
                              title={name}
                              disabled={busy}
                              onClick={() => {
                                setSelected(id);
                                setError('');
                              }}
                              onDoubleClick={() => {
                                if (!busy) void run(() => open(id));
                              }}
                            >
                              {current ? (
                                <FolderOpenRegular aria-hidden />
                              ) : (
                                <FolderRegular aria-hidden />
                              )}
                              <span>
                                {current ? t('browserStorage.activeProject', { name }) : name}
                              </span>
                            </button>
                            {!github && <Button
                              className={styles.bin}
                              appearance="subtle"
                              size="small"
                              icon={<DeleteRegular />}
                              aria-label={t('browserStorage.deleteNamedProject', { name })}
                              title={
                                current
                                  ? t('browserStorage.closeBeforeDelete')
                                  : t('browserStorage.deleteNamedProject', { name })
                              }
                              disabled={busy || current}
                              onClick={() => confirmDelete(folder)}
                            />}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    !error && (
                      <p className={styles.message}>
{t(web && !connected ? 'cloudStorage.connectToUseProjects' : github ? 'githubStorage.noRepositories' : 'browserStorage.emptyProjects')}
                      </p>
                    )
                  )}
                  {error && (
                    <p role="alert" className={styles.message}>
                      {error}
                    </p>
                  )}
                </>
              )}
            </div>
          </DialogContent>
          <DialogActions fluid className={styles.footer}>
            <Button
              disabled={busy}
              onClick={() => (!example && mode ? chooseMode() : finish())}
            >
              {!example && mode ? t('browserStorage.back') : t('common.cancel')}
            </Button>
            {mode ? (
              <Button
                type="submit"
                form={formId}
                appearance="primary"
                disabled={
                  busy || (web && !connected) ||
                  (mode === 'create'
                    ? !validWorkspaceName(name.trim())
                    : !project || name !== project.name)
                }
              >
                {mode === 'create'
                  ? t(example && busy ? 'examples.opening' : 'browserStorage.createAndOpen')
                  : t('browserStorage.moveToTrash')}
              </Button>
            ) : (
              <Button
                icon={<FolderOpenRegular />}
                appearance="primary"
                disabled={busy || loading || !project || (web && !connected)}
                onClick={() => {
                  void run(() => open(project.id));
                }}
              >
{t('browserStorage.openProject')}
              </Button>
            )}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

export function pickWorkspaceProject(
  activeProject?: string,
  provider?: BrowserStorageProvider,
  example?: ExampleDestination,
) {
  return showWorkspaceDialog<ProjectOpenLocation>((finish) => (
    <ProjectPicker activeProject={activeProject} provider={provider} example={example} finish={finish} />
  ));
}
