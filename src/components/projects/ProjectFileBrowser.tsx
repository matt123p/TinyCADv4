import { uiText } from "../../i18n/uiText";
import { useUiTextLanguage } from "../../i18n/useUiTextLanguage";
import { CloudAccountBadge } from '../cloud/CloudAccountBadge';
import { downloadWorkspaceFile } from '../../io/workspace/browserWorkspace';
import { onProjectFoldersChanged } from '../../io/projects';
import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Input,
  Link,
  Menu,
  MenuDivider,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
} from '@fluentui/react-components';
import {
  ChevronDownRegular,
  ChevronRightRegular,
  CodeRegular,
  DeveloperBoardRegular,
  DocumentOnePageRegular,
  ArrowSwapRegular,
  ArrowUpRegular,
  DocumentAddRegular,
  DocumentImageRegular,
  DocumentPdfRegular,
  DocumentRegular,
  DocumentTableRegular,
  FolderAddRegular,
  FolderOpenRegular,
  FolderRegular,
  LibraryRegular,
  MarkdownRegular,
  MoreHorizontalRegular,
  ArrowClockwiseRegular,
} from '@fluentui/react-icons';
import {
  MAX_PROJECT_FILE_BYTES,
  validProjectName,
} from '../../../shared/projectFiles';
import { isBoardFile, isDrawingFile } from '../../../shared/drawingFiles';
import { projectDocumentKind } from '../../io/projectDocumentKind';
import { browserProjectHost, projectRequest } from '../../io/projects';
import { projectFilesChanged } from '../../io/projectStorage';
import type { ProjectItem, ProjectLocation } from '../../io/projectStorage';
import { projectTreeLinks, scanProjectBoardLinks } from '../../io/projectBoardLinks';
import type { ProjectBoardLink, ProjectBoardLinkIndex, ProjectTreeEntry } from '../../io/projectBoardLinks';

export type BrowserFile = ProjectLocation & {
  folder: string;
  ancestors: string[];
};

type Entry = { item: ProjectItem; parent: string };
type Props = {
  root: ProjectLocation;
  active?: string;
  openBoardLinks: readonly ProjectBoardLink[];
  insertHierarchy?(id: string): Promise<void>;
  addLibrary(id: string): Promise<void>;
  edited(): void;
  gitFooter?: React.ReactNode;
  gitActions?: (id: string) => React.ReactNode;
  gitChanges?: ReadonlyMap<string, string>;
  open(file: BrowserFile, keepOpen?: boolean): Promise<void>;
  beforeChange(id: string, kind: 'relocate' | 'trash', newName?: string): void;
  relocated(previous: ProjectItem, next: ProjectItem, parent: string): void;
  removed(id: string): void;
  report(error: unknown): void;
};

const newFileTypes = [
  ['Schematic (.dsn)', '.dsn'],
  ['Compressed schematic (.dzn)', '.dzn'],
  ['PCB', '.dpn'],
  ['Symbol library (.tclib)', '.tclib'],
  ['Text file (.txt)', '.txt'],
  ['Markdown (.md)', '.md'],
  ['CSV (.csv)', '.csv'],
  ['JSON (.json)', '.json'],
  ['XML (.xml)', '.xml'],
  ['File with any extension', ''],
];
const sortItems = (first: ProjectItem, second: ProjectItem) =>
  Number(second.folder) - Number(first.folder) ||
  first.name.localeCompare(second.name, undefined, { numeric: true });
const isWithin = (path: string, directory: string) =>
  path === directory ||
  path.startsWith(
    directory.replace(/[\\/]$/, '') + (directory.includes('\\') ? '\\' : '/'),
  );
const rootReveal = /Mac/i.test(navigator.platform)
  ? 'Reveal in Finder'
  : /Win/i.test(navigator.platform)
  ? 'Reveal in File Explorer'
  : 'Reveal in File Manager';

function projectFileIcon(name: string) {
  if (isBoardFile(name)) return DeveloperBoardRegular;
  if (isDrawingFile(name)) return DocumentOnePageRegular;
  if (/\.tclib$/i.test(name)) return LibraryRegular;
  const document = projectDocumentKind(name);
  if (document.kind === 'image') return DocumentImageRegular;
  if (document.kind === 'pdf') return DocumentPdfRegular;
  if (document.kind === 'text') {
    if (document.preview === 'markdown') return MarkdownRegular;
    if (document.preview === 'table') return DocumentTableRegular;
    if (
      /^(xml|html|json|yaml|yml|js|javascript|ts|typescript|css|scss|py|sh|bash|sql|toml|ini|c|cpp|h|rs|go)$/i.test(
        document.language ?? '',
      )
    )
      return CodeRegular;
  }
  return DocumentRegular;
}

function InlineName({
  item,
  busy,
  error,
  commit,
  cancel,
}: {
  item: ProjectItem;
  busy: boolean;
  error?: string;
  commit(name: string): Promise<void>;
  cancel(): void;
}) {
  useUiTextLanguage();
  const [name, setName] = useState(item.name);
  const input = useRef<HTMLInputElement>();
  useEffect(() => {
    input.current.focus();
    const dot = item.folder ? -1 : item.name.lastIndexOf('.');
    input.current.setSelectionRange(0, dot > 0 ? dot : item.name.length);
  }, [item]);
  const valid = validProjectName(name);
  return (
    <form
      className="project-inline-name"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && !busy) void commit(name);
      }}
    >
      <Input
        ref={input}
        size="small"
        value={name}
        readOnly={busy}
        aria-label={uiText("Rename {{value0}}", { value0: (item.name) })}
        aria-invalid={!valid || !!error}
        onChange={(_, { value }) => setName(value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !busy) {
            event.stopPropagation();
            cancel();
          }
        }}
      />
      {(!valid || error) && (
        <small role="alert">{!valid ? uiText("Enter a valid file or folder name.") : error}</small>
      )}
    </form>
  );
}

export type ProjectFileBrowserHandle = {
  createFile(extension: string): void;
};

export default forwardRef<ProjectFileBrowserHandle, Props>(function ProjectFileBrowser({
  root,
  active,
  openBoardLinks,
  gitFooter,
  gitActions,
  gitChanges,
  open,
  insertHierarchy,
  addLibrary,
  edited,
  beforeChange,
  relocated,
  removed,
  report,
}, ref) {
  const { t } = useTranslation();
  const expansionKey = 'tinycad.projectFolders.' + root.id;
  const browserPreferences = process.env.TARGET_SYSTEM === 'web';
  const cleanExpanded = (saved: unknown) => Array.isArray(saved)
    ? saved.filter((id): id is string => typeof id === 'string' && id !== root.id && isWithin(id, root.id))
    : [];
  const [expanded, setExpanded] = useState<string[]>(() => {
    try {
      return cleanExpanded(JSON.parse(localStorage.getItem(expansionKey)));
    } catch {
      // Folder expansion is optional.
    }
    return [];
  });
  const [loadedExpansion, setLoadedExpansion] = useState(browserPreferences);
  const [folders, setFolders] = useState<Record<string, ProjectItem[]>>({});
  const [selected, setSelected] = useState<Entry>();
  const [clipboard, setClipboard] = useState<Entry & { move: boolean }>();
  const [dragged, setDragged] = useState<Entry>();
  const [dropTarget, setDropTarget] = useState<string>();
  const [renaming, setRenaming] = useState<Entry>();
  const [deleteEntry, setDeleteEntry] = useState<Entry>();
  const [renameError, setRenameError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const linkIndex = useRef<ProjectBoardLinkIndex>();
  const [boardLinks, setBoardLinks] = useState<ProjectBoardLinkIndex>();
  const linked = projectTreeLinks(root.id, boardLinks, openBoardLinks);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const treeRef = useRef<HTMLDivElement>();
  const invalidate = () => setRefresh((current) => current + 1);

  useEffect(() => {
    if (browserPreferences) return;
    let mounted = true;
    void projectRequest({ operation: 'project-local-preference', project: root.id, key: 'expanded-folders' })
      .then((saved) => {
        if (mounted && Array.isArray(saved)) setExpanded(cleanExpanded(saved));
      }).catch(() => {}).finally(() => {
        if (mounted) setLoadedExpansion(true);
      });
    return () => { mounted = false; };
  }, [root.id]);

  useEffect(() => {
    if (!loadedExpansion) return;
    if (browserPreferences) {
      try { localStorage.setItem(expansionKey, JSON.stringify(expanded)); } catch { /* Optional. */ }
      return;
    }
    void projectRequest({
      operation: 'project-local-preference', project: root.id, key: 'expanded-folders', value: expanded,
    }).then(() => {
      try { localStorage.removeItem(expansionKey); } catch { /* Migration can be repeated. */ }
    }).catch(() => { /* Folder expansion is optional. */ });
  }, [root.id, expanded, loadedExpansion]);

  useEffect(() => {
    void projectRequest({
      operation: 'watch-folders',
      folders: [root.id, ...expanded],
    }).catch(report);
    return () => {
      void projectRequest({ operation: 'watch-folders', folders: [] }).catch(
        report,
      );
    };
  }, [root.id, expanded]);

  useEffect(() => {
    const unsubscribe = onProjectFoldersChanged(invalidate);
    window.addEventListener(projectFilesChanged, invalidate);
    if (process.env.TARGET_SYSTEM === 'web')
      window.addEventListener('focus', invalidate);
    return () => {
      unsubscribe();
      window.removeEventListener(projectFilesChanged, invalidate);
      window.removeEventListener('focus', invalidate);
    };
  }, []);

  useEffect(() => {
    let listening = true;
    void Promise.all(
      [root.id, ...expanded].map(async (folder) => {
        try {
          const items = await projectRequest({
            operation: 'list',
            folder,
            tree: true,
          });
          return [
            folder,
            items.filter(({ name }) => name !== '.git').sort(sortItems),
          ] as const;
        } catch (error) {
          if (listening && folder === root.id) report(error);
          return [folder, []] as const;
        }
      }),
    ).then((results) => {
      if (listening) setFolders(Object.fromEntries(results));
    });
    return () => {
      listening = false;
    };
  }, [root.id, expanded, refresh]);

  useEffect(() => {
    let current = true;
    void scanProjectBoardLinks(root.id, linkIndex.current).then((index) => {
      if (!current) return;
      linkIndex.current = index;
      setBoardLinks(index);
    });
    return () => { current = false; };
  }, [root.id, refresh]);

  async function change(operation: () => Promise<void | false>, onError = report) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      if (await operation() === false) return;
      edited();
      window.dispatchEvent(new Event(projectFilesChanged));
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  const destination = (entry?: Entry) =>
    entry?.item.folder ? entry.item.id : entry?.parent ?? root.id;
  const focusRow = (id: string) =>
    requestAnimationFrame(() => {
      Array.from(
        treeRef.current?.querySelectorAll<HTMLButtonElement>(
          'button[data-project-entry]',
        ) ?? [],
      )
        .find((row) => row.dataset.projectEntry === id)
        ?.focus();
    });
  const ensureExpanded = (id: string) => {
    if (id !== root.id)
      setExpanded((previous) =>
        previous.includes(id) ? previous : [...previous, id],
      );
  };
  const putItem = (entry: Entry, old?: Entry) =>
    setFolders((current) => {
      const next = { ...current };
      if (old)
        next[old.parent] = (next[old.parent] ?? []).filter(
          ({ id }) => id !== old.item.id,
        );
      next[entry.parent] = [
        ...(next[entry.parent] ?? []).filter(({ id }) => id !== entry.item.id),
        entry.item,
      ].sort(sortItems);
      return next;
    });

  const createdBoard = useRef<string>();
  function startRename(entry: Entry, created = false) {
    createdBoard.current = created && isBoardFile(entry.item.name) ? entry.item.id : undefined;
    if (entry.item.unsupported) return;
    setSelected(entry);
    setRenameError('');
    setRenaming(entry);
  }

  function create(folder: string, directory: boolean, extension = '') {
    void change(async () => {
      const data = isBoardFile(extension)
        ? await (await import('../../io/boardWorkspace')).newBoardFile()
        : undefined;
      const location = await projectRequest({
        operation: 'create-entry',
        folder,
        directory,
        extension,
        data,
      });
      const entry = {
        item: { ...location, folder: directory },
        parent: folder,
      };
      ensureExpanded(folder);
      putItem(entry);
      startRename(entry, true);
    });
  }

  useImperativeHandle(ref, () => ({
    createFile: (extension) => create(destination(selected), false, extension),
  }));

  async function relocate(entry: Entry, folder: string, name: string) {
    beforeChange(entry.item.id, 'relocate', name);
    if (folder === entry.parent && name === entry.item.name) return entry;
    const location = await projectRequest({
      operation: folder === entry.parent ? 'rename' : 'move',
      id: entry.item.id,
      from: entry.parent,
      folder,
      name,
      directory: entry.item.folder,
    });
    const next = { item: { ...entry.item, ...location }, parent: folder };
    if (entry.item.folder) {
      setExpanded((previous) =>
        previous.map((id) =>
          isWithin(id, entry.item.id)
            ? location.id + id.slice(entry.item.id.length)
            : id,
        ),
      );
    }
    relocated(entry.item, next.item, folder);
    putItem(next, entry);
    ensureExpanded(folder);
    setSelected(next);
    setClipboard((current) =>
      current?.item.id === entry.item.id ? undefined : current,
    );
    return next;
  }

  function finishRename(name: string) {
    return change(
      async () => {
        const unchanged = name === renaming.item.name;
        const next = await relocate(renaming, renaming.parent, name);
        setRenaming(undefined);
        if (createdBoard.current === renaming.item.id && isBoardFile(next.item.name)) {
          createdBoard.current = undefined;
          await open({ ...next.item, folder: next.parent, ancestors: [] }, true).catch(report);
        } else focusRow(next.item.id);
        if (unchanged) return false;
      },
      (error) =>
        setRenameError(error instanceof Error ? error.message : String(error)),
    );
  }

  function remove(entry: Entry) {
    void change(async () => {
      beforeChange(entry.item.id, 'trash');
      if (
        !(await projectRequest({
          operation: 'trash',
          id: entry.item.id,
          directory: entry.item.folder,
        }))
      )
        return false;
      removed(entry.item.id);
      setExpanded((previous) =>
        previous.filter((id) => !isWithin(id, entry.item.id)),
      );
      setFolders((current) => ({
        ...current,
        [entry.parent]:
          current[entry.parent]?.filter(({ id }) => id !== entry.item.id) ?? [],
      }));
      setSelected((current) =>
        current?.item.id === entry.item.id ? undefined : current,
      );
      setClipboard((current) =>
        current?.item.id === entry.item.id ? undefined : current,
      );
    });
  }

  function cancelDelete() {
    setDeleteEntry(undefined);
    focusRow(deleteEntry.item.id);
  }

  function reveal(entry?: Entry) {
    if (browserProjectHost && entry) {
      void downloadWorkspaceFile(entry.item.id, entry.item.name).catch(report);
      return;
    }
    void projectRequest({
      operation: 'reveal',
      id: entry?.item.id ?? root.id,
      directory: entry?.item.folder ?? true,
      openFolder: !entry,
    }).catch(report);
  }

  function paste(folder: string) {
    if (!clipboard) return;
    void change(async () => {
      const { item, move } = clipboard;
      if (move) {
        await relocate(clipboard, folder, item.name);
        setClipboard(undefined);
        return;
      }
      const siblings = await projectRequest({
        operation: 'list',
        folder,
        tree: true,
      });
      const names = new Set(siblings.map(({ name }) => name.toLowerCase()));
      const dot = item.folder ? -1 : item.name.lastIndexOf('.');
      const ext = dot > 0 ? item.name.slice(dot) : '';
      const stem = ext ? item.name.slice(0, -ext.length) : item.name;
      let name = item.name;
      for (let number = 1; names.has(name.toLowerCase()); number++)
        name = stem + (number === 1 ? uiText(" copy") : ` copy ${number}`) + ext;
      const location = await projectRequest({
        operation: 'copy',
        id: item.id,
        folder,
        name,
        directory: item.folder,
      });
      const entry = { item: { ...item, ...location }, parent: folder };
      putItem(entry);
      ensureExpanded(folder);
      setSelected(entry);
      focusRow(entry.item.id);
    });
  }

  function newFileMenu(folder: string, toolbar: boolean) {
    return (
      <Menu positioning={toolbar ? 'below-end' : 'after-top'}>
        <MenuTrigger disableButtonEnhancement={!toolbar}>{toolbar ? (
            <Button
              size="small"
              appearance="subtle"
              icon={<DocumentAddRegular />}
              aria-label={uiText("New File")}
              title={uiText("New File")}
              disabled={busy}
            />
          ) : (
            <MenuItem icon={<DocumentAddRegular />} disabled={busy}>{uiText("New File")}</MenuItem>
          )}</MenuTrigger>
        <MenuPopover>
          <MenuList>{newFileTypes.map(([label, extension]) => (
              <MenuItem
                key={label}
                onClick={() => create(folder, false, extension)}
              >{isBoardFile(extension) ? `${t('toolbar.newPcb')} (${extension})` : uiText(label)}</MenuItem>
            ))}</MenuList>
        </MenuPopover>
      </Menu>
    );
  }

  function actions(entry?: Entry) {
    const restricted = !entry || entry.item.unsupported;
    const showLocationAction = !browserProjectHost || (entry && !entry.item.folder);
    return (
      <MenuList>
        {entry && !entry.item.folder && gitActions?.(entry.item.id)}
        {newFileMenu(destination(entry), false)}
        <MenuItem
          disabled={busy}
          onClick={() => create(destination(entry), true)}
        >{uiText("New Folder")}</MenuItem>
        <MenuDivider />
        {entry && (
          <>
            <MenuItem
              disabled={busy || restricted}
              onClick={() => startRename(entry)}
            >{uiText("Rename")}</MenuItem>
            <MenuItem
              disabled={busy || restricted}
              onClick={() => setClipboard({ ...entry, move: true })}
            >{uiText("Cut")}</MenuItem>
            <MenuItem
              disabled={busy || restricted}
              onClick={() => setClipboard({ ...entry, move: false })}
            >{uiText("Copy")}</MenuItem>
          </>
        )}
        <MenuItem
          disabled={busy || !clipboard}
          onClick={() => paste(destination(entry))}
        >{uiText("Paste")}</MenuItem>
        {showLocationAction && <MenuDivider />}
        {showLocationAction && (
          <MenuItem
            disabled={!!entry?.item.unsupported}
            onClick={() => reveal(entry)}
          >{browserProjectHost ? t('browserStorage.download') : uiText(entry ? rootReveal : rootReveal.replace("Reveal in", "Open in"))}</MenuItem>
        )}
        {entry && !entry.item.folder && isDrawingFile(entry.item.name) && insertHierarchy && (
          <MenuItem disabled={busy || restricted} onClick={() => void insertHierarchy(entry.item.id).catch(report)}>{uiText("Insert as Hierarchical Symbol")}</MenuItem>
        )}
        {entry && !entry.item.folder && /\.tclib$/i.test(entry.item.name) && (
          <MenuItem disabled={busy || restricted} icon={<LibraryRegular />}
            onClick={() => void addLibrary(entry.item.id).catch(report)}>
            {t('library.addToCustom')}
          </MenuItem>
        )}
        {entry && (
          <>
            <MenuDivider />
            <MenuItem
              disabled={busy || restricted}
              onClick={() => setDeleteEntry(entry)}
            >
              {t('common.delete')}
            </MenuItem>
          </>
        )}
      </MenuList>
    );
  }

  function toggle(id: string) {
    setExpanded((previous) =>
      previous.includes(id)
        ? previous.filter((item) => item !== id)
        : [...previous, id],
    );
  }

  function dropFolder(target: EventTarget) {
    const row =
      target instanceof Element
        ? target.closest<HTMLElement>('[data-project-drop-folder]')
        : undefined;
    return row ? row.dataset.projectDropFolder : root.id;
  }

  function canDrop(folder: string | undefined, external: boolean) {
    return (
      !!folder &&
      !lock.current &&
      (external || (!!dragged && !isWithin(folder, dragged.item.id)))
    );
  }

  function dragOver(event: React.DragEvent) {
    const external = event.dataTransfer.types.includes('Files');
    if (!external && !dragged) return;
    event.preventDefault();
    event.stopPropagation();
    const folder = dropFolder(event.target);
    const allowed = canDrop(folder, external);
    event.dataTransfer.dropEffect = !allowed ? 'none' : external ? 'copy' : 'move';
    setDropTarget(allowed ? folder : undefined);
  }

  async function copyDroppedFiles(files: File[], folder: string) {
    const failures: string[] = [];
    let copied = 0;
    for (const file of files) {
      try {
        if (!validProjectName(file.name))
          throw new Error(t('browserStorage.invalidProjectFileName'));
        if (file.size > MAX_PROJECT_FILE_BYTES)
          throw new Error(t('browserStorage.projectFileTooLarge'));
        await projectRequest({
          operation: 'write',
          folder,
          name: file.name,
          data: new Uint8Array(await file.arrayBuffer()),
        });
        copied++;
      } catch (error) {
        failures.push(
          `${file.name}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (failures.length) report(new Error(failures.join(' · ')));
    if (!copied) return false as const;
    ensureExpanded(folder);
  }

  function drop(event: React.DragEvent) {
    const { types, files, items } = event.dataTransfer;
    const external = files.length > 0 || types.includes('Files');
    if (!external && !dragged) return;
    event.preventDefault();
    event.stopPropagation();
    setDropTarget(undefined);
    const folder = dropFolder(event.target);
    if (!canDrop(folder, external)) return;

    if (external) {
      if (Array.from(items).some((item) => item.webkitGetAsEntry?.()?.isDirectory)) {
        report(new Error(t('browserStorage.dropFolderFiles')));
        return;
      }
      const droppedFiles = Array.from(files);
      if (droppedFiles.length)
        void change(() => copyDroppedFiles(droppedFiles, folder));
      return;
    }

    const source = dragged;
    setDragged(undefined);
    void change(async () => {
      const next = await relocate(source, folder, source.item.name);
      focusRow(next.item.id);
    });
  }

  function tree(folder: string, ancestors: string[]) {
    return <ul className="project-files">
      {(folders[folder] ?? []).filter(({ id }) => !linked.nested.has(id)).map((item) =>
        fileRow({ item, parent: folder, ancestors }))}
    </ul>;
  }

  function fileRow(entry: ProjectTreeEntry, direction?: 'both' | 'to-board') {
    const { item, parent: folder, ancestors } = entry;
    const directionLabel = direction === 'both' ? 'Bidirectional schematic link' : 'Netlist updates PCB';
    const DirectionIcon = direction === 'both' ? ArrowSwapRegular : ArrowUpRegular;
    const children = linked.children.get(item.id);
    const isExpanded = expanded.includes(item.id);
    const gitStatus = gitChanges?.get(item.id);
    const Icon = item.folder
      ? isExpanded
        ? FolderOpenRegular
        : FolderRegular
      : projectFileIcon(item.name);
    return (
      <li key={item.id}>
        {renaming?.item.id === item.id ? (
          <InlineName
            item={renaming.item}
            error={renameError}
            busy={busy}
            commit={finishRename}
            cancel={() => {
              setRenaming(undefined);
              focusRow(item.id);
            }}
          />
        ) : (
          <Menu
            openOnContext
            surfaceMotion={{
              children: (Motion, props) =>
                deleteEntry?.item.id === item.id &&
                !props.visible ? null : (
                  <Motion {...props} />
                ),
            }}
          >
            <MenuTrigger disableButtonEnhancement>
              <button
                type="button"
                className="project-file-row"
                title={item.name}
                data-project-file-kind={isBoardFile(item.name) ? 'pcb' : isDrawingFile(item.name) ? 'schematic' : undefined}
                aria-label={item.name}
                data-project-entry={item.id}
                data-project-drop-folder={
                  item.unsupported ? '' : destination(entry)
                }
                data-cut={
                  (clipboard?.move && clipboard.item.id === item.id) ||
                  undefined
                }
                data-drop-target={dropTarget === item.id || undefined}
                aria-expanded={item.folder ? isExpanded : undefined}
                aria-current={
                  (selected?.item.id ?? active) === item.id
                    ? 'true'
                    : undefined
                }
                draggable={!busy && !item.unsupported}
                onDragStart={(event) => {
                  setDragged(entry);
                  event.dataTransfer.setData('text/plain', item.name);
                  event.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => {
                  setDragged(undefined);
                  setDropTarget(undefined);
                }}
                onFocus={() => setSelected(entry)}
                onClick={() => {
                  setSelected(entry);
                  if (item.folder) toggle(item.id);
                  else if (!item.unsupported)
                    void open({ ...item, folder, ancestors }).catch(
                      report,
                    );
                }}
                onDoubleClick={() => {
                  if (!item.folder && !item.unsupported)
                    void open({ ...item, folder, ancestors }, true).catch(report);
                }}
              >
                {item.folder ? (
                  isExpanded ? (
                    <ChevronDownRegular />
                  ) : (
                    <ChevronRightRegular />
                  )
                ) : (
                  <span className="project-tree-spacer" />
                )}
                <Icon aria-hidden="true" />
                <span>{item.name}</span>
                {direction && <DirectionIcon title={directionLabel} aria-label={directionLabel}
                  data-circuit-link-direction={direction} />}
                {gitStatus && (
                  <small
                    className="project-tree-git-status"
                    data-change={gitStatus}
                    aria-hidden="true"
                  >
                    {gitStatus === '?' ? 'U' : gitStatus}
                  </small>
                )}
              </button>
            </MenuTrigger>
            <MenuPopover>{actions(entry)}</MenuPopover>
          </Menu>
        )}
        {item.folder &&
          isExpanded &&
          tree(item.id, [...ancestors, item.id])}
        {!!children?.length && <ul className="project-files">
          {children.map(({ entry, direction }) => fileRow(entry, direction))}
        </ul>}
      </li>
    );
  }

  return (
    <section
      className="project-browser"
      aria-label={t('browserStorage.projectFiles')}
      onDragOver={dragOver}
      onDrop={drop}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)))
          setDropTarget(undefined);
      }}
    >
      <div className="project-explorer-header side-panel-header">
        <button
          type="button"
          className="project-root-name"
          title={root.id}
          aria-pressed={!selected}
          onClick={() => setSelected(undefined)}
        >
          <FolderOpenRegular aria-hidden="true" />
          <span>{root.name}</span>
        </button>
        {newFileMenu(destination(selected), true)}
        <Button
          size="small"
          appearance="subtle"
          icon={<FolderAddRegular />}
          aria-label={uiText("New Folder")}
          title={uiText("New Folder")}
          disabled={busy}
          onClick={() => create(destination(selected), true)}
        />
        <Button
          size="small"
          appearance="subtle"
          icon={<ArrowClockwiseRegular />}
          aria-label={uiText("Refresh files")}
          title={uiText("Refresh files")}
          onClick={invalidate}
        />
        <Menu>
          <MenuTrigger>
            <Button
              size="small"
              appearance="subtle"
              icon={<MoreHorizontalRegular />}
              aria-label={uiText("Project file actions")}
            />
          </MenuTrigger>
          <MenuPopover>{actions()}</MenuPopover>
        </Menu>
      </div>
      {process.env.TARGET_SYSTEM === 'web' && (
        <div className="project-cloud-account">
          <CloudAccountBadge location={root.id} />
        </div>
      )}
      <div
        ref={treeRef}
        className="project-tree-body"
        data-drop-target={dropTarget === root.id || undefined}
        onKeyDown={(event) => {
          if (
            event.defaultPrevented ||
            busy ||
            renaming ||
            (event.target as HTMLElement).closest("input, [role=\"menu\"]")
          )
            return;
          const command = event.ctrlKey || event.metaKey;
          const key = event.key.toLowerCase();
          if (command && key === 'v' && clipboard) paste(destination(selected));
          else if (!selected || selected.item.unsupported) return;
          else if (command && (key === 'x' || key === 'c')) {
            setClipboard({ ...selected, move: key === 'x' });
          } else if (key === 'f2') startRename(selected);
          else if (key === 'delete') setDeleteEntry(selected);
          else if (
            key === 'arrowright' &&
            selected.item.folder &&
            !expanded.includes(selected.item.id)
          )
            toggle(selected.item.id);
          else if (
            key === 'arrowleft' &&
            selected.item.folder &&
            expanded.includes(selected.item.id)
          )
            toggle(selected.item.id);
          else if (key === 'arrowup' || key === 'arrowdown') {
            const rows = Array.from(
              treeRef.current.querySelectorAll<HTMLButtonElement>(
                'button[data-project-entry]',
              ),
            );
            const row =
              rows[
                rows.indexOf(document.activeElement as HTMLButtonElement) +
                  (key === 'arrowup' ? -1 : 1)
              ];
            row?.focus();
          } else return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        {tree(root.id, [root.id])}
        <Menu openOnContext>
          <MenuTrigger disableButtonEnhancement>
            <div className="project-tree-background">
              {folders[root.id]?.length === 0 && (
                <p className="project-tree-drop-hint">
                  {t('browserStorage.dropProjectFiles')}
                  <br />
                  <Link as="button" type="button" disabled={busy} onClick={() => create(root.id, false, '.dsn')}>
                    {t('browserStorage.createProjectFileHere')}
                  </Link>
                </p>
              )}
            </div>
          </MenuTrigger>
          <MenuPopover>{actions()}</MenuPopover>
        </Menu>
      </div>
      {gitFooter}
      {deleteEntry && (
        <Dialog
          open
          onOpenChange={(_, data) => {
            if (!data.open) cancelDelete();
          }}
        >
          <DialogSurface>
            <DialogBody>
              <DialogTitle>{t('common.delete')}</DialogTitle>
              <DialogContent>
                 {uiText("Move “")}{deleteEntry.item.name}{uiText("” to the")}{' '}
                {/Win/i.test(navigator.platform) ? uiText("Recycle Bin") : uiText("Trash")}?
              </DialogContent>
              <DialogActions>
                <Button onClick={cancelDelete}>{t('common.cancel')}</Button>
                <Button
                  appearance="primary"
                  onClick={() => {
                    setDeleteEntry(undefined);
                    remove(deleteEntry);
                  }}
                >
                  {t('common.delete')}
                </Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      )}
    </section>
  );
});
