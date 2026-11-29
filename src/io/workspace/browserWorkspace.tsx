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
  webLightTheme,
} from '@fluentui/react-components';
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
          if (current) setError(error instanceof Error ? error.message : String(error));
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
        ? await projectRequest({ operation: 'fingerprint', id: existing.id })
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
      });
      setCreating(false);
      setNewFolder('');
      setFolder(created.id);
      refresh((value) => value + 1);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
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
            <div aria-label={t('browserStorage.currentFolder')}>
              {folder === '/' ? (
                process.env.TARGET_SYSTEM === 'web' ? t('browserStorage.myDrive') : t('browserStorage.workspace')
              ) : folder === initial.id ? initial.name : folder}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Button
                disabled={folder === boundary}
                onClick={() => setFolder(workspaceParent(folder))}
              >
{t('browserStorage.upFolder')}
              </Button>
              {options.mode !== 'open' && (
                <Button disabled={busy} onClick={() => setCreating(!creating)}>
                  {t('library.newFolderDefault')}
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
                <Field label={t('library.folderNamePrompt')}>
                  <Input
                    value={newFolder}
                    onChange={(_, data) => setNewFolder(data.value)}
                  />
                </Field>
                <Button
                  type="submit"
                  disabled={busy || !validWorkspaceName(newFolder.trim())}
                >
                  {t('library.createFolder')}
                </Button>
              </form>
            )}
            <div
              aria-label={t('browserStorage.filesAndFolders')}
              style={{
                maxHeight: 250,
                minHeight: 80,
                overflow: 'auto',
                display: 'grid',
              }}
            >
              {busy && <div role="status">{t('browserStorage.loadingFiles')}</div>}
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
              <Field label={t('browserStorage.fileName')}>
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
                ? t('toolbar.save')
                : options.mode === 'folder'
                ? t('browserStorage.chooseFolder')
                : t('toolbar.open')}
            </Button>
            <Button onClick={() => finish()}>{t('common.cancel')}</Button>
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
