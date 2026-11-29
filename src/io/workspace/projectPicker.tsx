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
import type { ProjectLocation } from '../projectStorage';
import { projectFilesChanged } from '../projectStorage';
import { projectRequest } from '../projects';
import { showWorkspaceDialog } from './browserWorkspace';

const useStyles = makeStyles({
  surface: {
    width: 'min(560px, calc(100vw - 32px))',
    height: 'min(490px, calc(100dvh - 32px))',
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
    overflow: 'hidden',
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
    minHeight: 0,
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

function ProjectPicker({
  activeProject,
  finish,
}: {
  activeProject?: string;
  finish(project?: ProjectLocation): void;
}) {
  const styles = useStyles();
  const formId = useId();
  const [folders, setFolders] = useState<ProjectLocation[]>([]);
  const [selected, setSelected] = useState<string>();
  const [mode, setMode] = useState<'create' | 'delete'>();
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [revision, refresh] = useState(0);
  const [error, setError] = useState('');
  const [identity, setIdentity] = useState<string>();
  const project = folders.find(({ id }) => id === selected);

  useEffect(() => {
    let current = true;
    setLoading(true);
    void projectRequest({ operation: 'list', folder: '/', tree: true })
      .then((items) => {
        if (current)
          setFolders(
            items
              .filter(
                (item) =>
                  item.folder &&
                  !item.unsupported &&
                  isWorkspaceProjectId(item.id),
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
  }, [revision]);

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
    finish(await projectRequest({ operation: 'open-project-folder', id }));
  }

  function create() {
    const trimmed = name.trim();
    if (!validWorkspaceName(trimmed) || busy) return;
    void run(async () => {
      const folder = await projectRequest({
        operation: 'mkdir',
        folder: '/',
        name: trimmed,
      });
      window.dispatchEvent(new Event(projectFilesChanged));
      refresh((n) => n + 1);
      await open(folder.id);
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
          <DialogTitle>Open Project</DialogTitle>
          <DialogContent className={styles.content}>
            <p className={styles.intro}>
              {process.env.TARGET_SYSTEM === 'web'
                ? 'Each project is a folder directly inside My Drive.'
                : 'Each project is a folder directly inside your workspace.'}{' '}
              Select a folder to open it, or create a new one to start a project.
            </p>
            <div className={styles.toolbar}>
              <h3 className={styles.heading}>
                {mode === 'create'
                  ? 'New project'
                  : mode === 'delete'
                  ? 'Delete project'
                  : 'Project folders'}
              </h3>
              {!mode && (
                <Button
                  icon={<AddRegular />}
                  disabled={busy || loading}
                  onClick={() => chooseMode('create')}
                >
                  New project
                </Button>
              )}
            </div>
            <div className={styles.panel}>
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
                      <strong>{project.name}</strong> and all files inside it
                      will be moved to Trash.
                    </p>
                  )}
                  <Field
                    label={
                      mode === 'create'
                        ? 'New project name'
                        : 'Type the project name to confirm'
                    }
                  >
                    <Input
                      autoFocus
                      value={name}
                      disabled={busy}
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
                      label="Loading projects…"
                    />
                  ) : folders.length ? (
                    <ul
                      className={`project-files ${styles.list}`}
                      aria-label="Project folders"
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
                                {name}
                                {current ? ' (open)' : ''}
                              </span>
                            </button>
                            <Button
                              className={styles.bin}
                              appearance="subtle"
                              size="small"
                              icon={<DeleteRegular />}
                              aria-label={`Delete project ${name}`}
                              title={
                                current
                                  ? 'Close this project before deleting it.'
                                  : `Delete project ${name}`
                              }
                              disabled={busy || current}
                              onClick={() => confirmDelete(folder)}
                            />
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    !error && (
                      <p className={styles.message}>
                        No projects yet. Choose New project to create a folder.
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
              onClick={() => (mode ? chooseMode() : finish())}
            >
              {mode ? 'Back' : 'Cancel'}
            </Button>
            {mode ? (
              <Button
                type="submit"
                form={formId}
                appearance="primary"
                disabled={
                  busy ||
                  (mode === 'create'
                    ? !validWorkspaceName(name.trim())
                    : !project || name !== project.name)
                }
              >
                {mode === 'create' ? 'Create and open' : 'Move to Trash'}
              </Button>
            ) : (
              <Button
                icon={<FolderOpenRegular />}
                appearance="primary"
                disabled={busy || loading || !project}
                onClick={() => {
                  void run(() => open(project.id));
                }}
              >
                Open project
              </Button>
            )}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

export function pickWorkspaceProject(activeProject?: string) {
  return showWorkspaceDialog<ProjectLocation>((finish) => (
    <ProjectPicker activeProject={activeProject} finish={finish} />
  ));
}
