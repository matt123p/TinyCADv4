import React, { useEffect, useState } from 'react';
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
  Radio,
  RadioGroup,
  Spinner,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import {
  AddRegular,
  DeleteRegular,
  FolderOpenRegular,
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
  surface: { width: 'min(540px, calc(100vw - 32px))', maxWidth: '100%' },
  content: { display: 'grid', gap: '16px' },
  intro: { margin: 0, color: tokens.colorNeutralForeground2 },
  toolbar: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    marginBottom: '8px',
  },
  heading: { margin: 0, fontSize: tokens.fontSizeBase400 },
  list: {
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    maxHeight: '240px',
    overflowY: 'auto',
    padding: '4px 8px',
    overflowWrap: 'anywhere',
  },
  message: { margin: '8px' },
  form: {
    display: 'grid',
    gap: '10px',
    padding: '12px',
    backgroundColor: tokens.colorNeutralBackground2,
    borderRadius: tokens.borderRadiusMedium,
  },
  warning: {
    margin: 0,
    color: tokens.colorPaletteRedForeground1,
    overflowWrap: 'anywhere',
  },
  actions: { display: 'flex', flexWrap: 'wrap', gap: '8px' },
  footer: {
    display: 'flex',
    flexDirection: 'row',
    justifySelf: 'stretch',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: '8px',
    '& > button': { whiteSpace: 'nowrap' },
    '@media (max-width: 480px)': {
      '& > button': { flexBasis: '100%' },
    },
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

  function confirmDelete() {
    if (!project || project.id === activeProject || busy) return;
    void run(async () => {
      const value = await projectRequest({
        operation: 'folder-identity',
        id: project.id,
      });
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
        <DialogBody>
          <DialogTitle>Open Project</DialogTitle>
          <DialogContent className={styles.content}>
            <p className={styles.intro}>
              Each project is a folder directly inside your workspace. Select a
              folder to open it, or create a new one to start a project.
            </p>
            <div>
              <div className={styles.toolbar}>
                <h3 className={styles.heading}>Project folders</h3>
                <Button
                  icon={<AddRegular />}
                  disabled={busy || loading || !!mode}
                  onClick={() => chooseMode('create')}
                >
                  New project
                </Button>
              </div>
              <div className={styles.list}>
                {loading ? (
                  <Spinner size="small" label="Loading projects…" />
                ) : folders.length ? (
                  <RadioGroup
                    aria-label="Project folders"
                    value={selected ?? ''}
                    disabled={busy || !!mode}
                    onChange={(_, data) => {
                      setSelected(data.value);
                      setError('');
                    }}
                  >
                    {folders.map(({ id, name }) => (
                      <Radio
                        key={id}
                        value={id}
                        label={id === activeProject ? name + ' (open)' : name}
                      />
                    ))}
                  </RadioGroup>
                ) : (
                  <p className={styles.message}>
                    No projects yet. Choose New project to create a folder.
                  </p>
                )}
              </div>
            </div>
            {mode === 'create' && (
              <form
                className={styles.form}
                onSubmit={(event) => {
                  event.preventDefault();
                  create();
                }}
              >
                <Field label="New project name">
                  <Input
                    autoFocus
                    value={name}
                    disabled={busy}
                    onChange={(_, data) => setName(data.value)}
                  />
                </Field>
                <div className={styles.actions}>
                  <Button
                    type="submit"
                    appearance="primary"
                    disabled={busy || !validWorkspaceName(name.trim())}
                  >
                    Create and open
                  </Button>
                  <Button disabled={busy} onClick={() => chooseMode()}>
                    Back
                  </Button>
                </div>
              </form>
            )}
            {mode === 'delete' && project && (
              <form
                className={styles.form}
                onSubmit={(event) => {
                  event.preventDefault();
                  remove();
                }}
              >
                <p className={styles.warning}>
                  <strong>{project.name}</strong> and all files inside it will
                  be moved to Trash.
                </p>
                <Field label="Type the project name to confirm">
                  <Input
                    autoFocus
                    value={name}
                    disabled={busy}
                    onChange={(_, data) => setName(data.value)}
                  />
                </Field>
                <div className={styles.actions}>
                  <Button
                    type="submit"
                    icon={<DeleteRegular />}
                    disabled={busy || name !== project.name}
                  >
                    Move project to Trash
                  </Button>
                  <Button disabled={busy} onClick={() => chooseMode()}>
                    Back
                  </Button>
                </div>
              </form>
            )}
            {project && project.id === activeProject && !mode && (
              <p className={styles.intro}>
                Close this project before deleting its folder.
              </p>
            )}
            {error && (
              <p role="alert" className={styles.warning}>
                {error}
              </p>
            )}
          </DialogContent>
          <DialogActions fluid className={styles.footer}>
            <Button disabled={busy} onClick={() => finish()}>
              Cancel
            </Button>
            {!mode && (
              <>
                <Button
                  icon={<DeleteRegular />}
                  disabled={
                    busy || loading || !project || project.id === activeProject
                  }
                  title={
                    project && project.id === activeProject
                      ? 'Close this project before deleting it.'
                      : undefined
                  }
                  onClick={confirmDelete}
                >
                  Delete project
                </Button>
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
              </>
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
