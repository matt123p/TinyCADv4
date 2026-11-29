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
  webLightTheme,
} from '@fluentui/react-components';
import { saveAs } from 'file-saver';
import {
  reservedWorkspaceName,
  validWorkspaceName,
  MAX_PROJECT_FILE_BYTES,
} from '../../../shared/projectFiles';
import { drawingFileName, isDrawingFile } from '../../../shared/drawingFiles';
import type {
  ProjectItem,
  ProjectLocation,
  ProjectStorageRequest,
} from '../projectStorage';
import { projectFilesChanged } from '../projectStorage';
import { projectRequest } from '../projects';

type PickerOptions = {
  title: string;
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

function WorkspacePicker({
  options,
  initial,
  finish,
}: {
  options: PickerOptions;
  initial: ProjectLocation;
  finish(value?: Choice): void;
}) {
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
    void projectRequest({ operation: 'list', folder, tree: true })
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
          if (current) setError(String(error));
        },
      )
      .finally(() => {
        if (current) setBusy(false);
      });
    return () => {
      current = false;
    };
  }, [folder, revision]);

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
      setError('Enter a valid file name with the required extension.');
      return;
    }
    const existing = items.find((item) => item.name === filename);
    if (existing?.folder || existing?.unsupported) {
      setError('Choose a different file name.');
      return;
    }
    setBusy(true);
    try {
      const version = existing
        ? await projectRequest({ operation: 'fingerprint', id: existing.id })
        : undefined;
      if (existing && !window.confirm(`Replace "${filename}"?`)) return;
      finish({
        id: folder.replace(/\/$/, '') + '/' + filename,
        folder,
        name: filename,
        existing,
        version,
      });
    } catch (error) {
      setError(String(error));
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
      });
      setCreating(false);
      setNewFolder('');
      setFolder(created.id);
      refresh((value) => value + 1);
    } catch (error) {
      setError(String(error));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(_, data) => {
        if (!data.open) finish();
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{options.title}</DialogTitle>
          <DialogContent style={{ display: 'grid', gap: 8 }}>
            <div aria-label="Current folder">
              {folder === initial.id ? initial.name : folder}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Button
                disabled={folder === boundary}
                onClick={() => setFolder(workspaceParent(folder))}
              >
                Up
              </Button>
              {options.mode !== 'open' && (
                <Button disabled={busy} onClick={() => setCreating(!creating)}>
                  New folder
                </Button>
              )}
            </div>
            {creating && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void makeFolder();
                }}
              >
                <Field label="Folder name">
                  <Input
                    value={newFolder}
                    onChange={(_, data) => setNewFolder(data.value)}
                  />
                </Field>
                <Button
                  type="submit"
                  disabled={busy || !validWorkspaceName(newFolder.trim())}
                >
                  Create folder
                </Button>
              </form>
            )}
            <div
              aria-label="Files and folders"
              style={{
                maxHeight: 250,
                minHeight: 80,
                overflow: 'auto',
                display: 'grid',
              }}
            >
              {busy && <div role="status">Loading…</div>}
              {items
                .filter(
                  (item) =>
                    item.folder ||
                    (options.mode !== 'folder' &&
                      (!options.accept || options.accept(item.name))),
                )
                .map((item) => (
                  <Button
                    key={item.id}
                    appearance={selected?.id === item.id ? 'primary' : 'subtle'}
                    disabled={item.unsupported}
                    style={{ justifyContent: 'start' }}
                    onClick={() => {
                      setError('');
                      if (item.folder) setFolder(item.id);
                      else {
                        setSelected(item);
                        if (options.mode === 'save') setName(item.name);
                      }
                    }}
                    onDoubleClick={() => {
                      if (!item.folder && options.mode === 'open')
                        finish({ ...item, folder, existing: item });
                    }}
                  >
                    {item.name}
                    {item.folder ? '/' : ''}
                  </Button>
                ))}
            </div>
            {options.mode === 'save' && (
              <Field label="File name">
                <Input
                  value={name}
                  onChange={(_, data) => {
                    setName(data.value);
                    setError('');
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') submit();
                  }}
                />
              </Field>
            )}
            {error && <div role="alert">{error}</div>}
          </DialogContent>
          <DialogActions>
            <Button
              appearance="primary"
              disabled={
                busy || creating || (options.mode === 'open' && !selected)
              }
              onClick={submit}
            >
              {options.mode === 'save'
                ? 'Save'
                : options.mode === 'folder'
                ? 'Choose folder'
                : 'Open'}
            </Button>
            <Button onClick={() => finish()}>Cancel</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

export async function pickWorkspace(options: PickerOptions) {
  const initial = await projectRequest({ operation: 'root' });
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  return new Promise<Choice | undefined>((resolve) => {
    root.render(
      <FluentProvider theme={webLightTheme}>
        <WorkspacePicker
          options={options}
          initial={initial}
          finish={(value) => {
            root.unmount();
            container.remove();
            resolve(value);
          }}
        />
      </FluentProvider>,
    );
  });
}

export async function browserProjectSelection(request: ProjectStorageRequest) {
  switch (request.operation) {
    case 'choose':
    case 'choose-project-folder':
    case 'install-project-example':
      return pickWorkspace({
        title:
          request.operation === 'install-project-example'
            ? 'Choose where to install the example'
            : 'Choose project folder',
        mode: 'folder',
      });
    case 'choose-project-libraries':
      if (!request.id)
        return pickWorkspace({
          title: 'Add a project library',
          accept: (name) => /\.tclib$/i.test(name),
          mode: 'open',
        });
      break;
    case 'choose-hierarchical-drawing':
      return pickWorkspace({
        title: 'Choose a linked schematic',
        start: request.project,
        boundary: request.project,
        accept: isDrawingFile,
        mode: 'open',
      });
    case 'choose-hierarchical-save': {
      const name = drawingFileName(request.name, request.compressed);
      return pickWorkspace({
        title: 'Save linked schematic',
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

export async function uploadWorkspaceFiles(
  files: File[],
  parent: string,
  omitTopFolder = false,
) {
  if (files.some((file) => file.size > MAX_PROJECT_FILE_BYTES))
    throw new Error('An upload exceeds the workspace file size limit.');
  const directories = new Map<string, string>();
  try {
    for (const file of files) {
      let folder = parent;
      const parts = (file.webkitRelativePath || file.name).split('/');
      if (omitTopFolder) {
        parts.shift();
        if (parts.some(reservedWorkspaceName)) continue;
      }
      const name = parts.pop();
      for (const part of parts) {
        const key = folder + '/' + part;
        let next = directories.get(key);
        if (!next) {
          const existing = (
            await projectRequest({ operation: 'list', folder, tree: true })
          ).find((item) => item.name === part && item.folder);
          next = (
            existing ??
            (await projectRequest({ operation: 'mkdir', folder, name: part }))
          ).id;
          directories.set(key, next);
        }
        folder = next;
      }
      await projectRequest({
        operation: 'write',
        folder,
        name,
        data: new Uint8Array(await file.arrayBuffer()),
      });
    }
  } finally {
    window.dispatchEvent(new Event(projectFilesChanged));
  }
}
