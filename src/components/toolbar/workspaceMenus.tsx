import React from 'react';
import {
  Menu,
  MenuDivider,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  ToolbarButton,
} from '@fluentui/react-components';
import {
  ArrowDownloadRegular,
  ArrowUploadRegular,
  DocumentRegular,
  FolderOpenRegular,
  SettingsRegular,
} from '@fluentui/react-icons';
import { useSelector, useStore } from 'react-redux';
import { isProjectFile, validProjectName } from '../../../shared/projectFiles';
import { actionSelectDialog } from '../../state/dispatcher/AppDispatcher';
import type { docDrawing } from '../../state/undo/undo';
import {
  fileNew,
  fileOpen,
  fileSaveAs,
  librarySaveAs,
  print,
} from '../../io/files';
import {
  closeProjectMode,
  saveProjectTabs,
  setWorkspaceStartupMode,
} from '../../io/projectMode';
import {
  activateProjectFolder,
  assertProjectCanOpen,
  openProjectFolder,
  projectRequest,
} from '../../io/projects';
import {
  downloadWorkspaceFile,
  pickWorkspace,
  uploadWorkspaceFiles,
} from '../../io/workspace/browserWorkspace';

export function WorkspaceFileItems({
  documentActions = true,
}: {
  documentActions?: boolean;
}) {
  const store = useStore<docDrawing>();
  const project = useSelector(
    (state: docDrawing) => state.schematicTabs?.projectRoot,
  );
  const file = useSelector((state: docDrawing) => state.altStore.file);
  const editLibrary = useSelector(
    (state: docDrawing) => state.docStore.present.editLibrary,
  );
  const { dispatch, getState } = store;
  const run = (task: () => Promise<unknown>) => {
    void Promise.resolve()
      .then(task)
      .catch((error) =>
        dispatch(actionSelectDialog('io_failure', { message: String(error) })),
      );
  };

  async function prepareProject(folderId: string, name: string) {
    const markers = (
      await projectRequest({ operation: 'list', folder: folderId, tree: true })
    ).filter((item) => !item.folder && isProjectFile(item.name));
    if (markers.length > 1 || markers[0]?.unsupported)
      throw new Error('Keep one root settings file in the project folder.');
    if (!markers.length) {
      const filename = name + '.tcproject';
      await projectRequest({
        operation: 'write',
        folder: folderId,
        name: validProjectName(filename) ? filename : 'Project.tcproject',
        data: new TextEncoder().encode(
          '<?xml version="1.0" encoding="UTF-8"?>\n<TinyCADProject/>\n',
        ),
      });
    }
    assertProjectCanOpen(getState());
    const root = await projectRequest({
      operation: 'open-project-folder',
      id: folderId,
    });
    assertProjectCanOpen(getState());
    activateProjectFolder(root);
  }

  async function createProject() {
    assertProjectCanOpen(getState());
    const chosen = await pickWorkspace({
      mode: 'folder',
      title: 'Choose a folder for the project',
    });
    if (chosen) await prepareProject(chosen.id, chosen.name);
  }

  async function upload(files: File[], directory: boolean) {
    if (!files.length) return;
    if (directory) assertProjectCanOpen(getState());
    const folder = await pickWorkspace({
      mode: 'folder',
      start: project,
      title: directory
        ? 'Choose where to import the project'
        : 'Choose upload folder',
    });
    if (!folder) return;
    if (!directory) return uploadWorkspaceFiles(files, folder.id);
    const name = files[0].webkitRelativePath.split('/')[0];
    const imported = await projectRequest({
      operation: 'mkdir',
      folder: folder.id,
      name,
    });
    try {
      await uploadWorkspaceFiles(files, imported.id, true);
      await prepareProject(imported.id, imported.name);
    } catch (error) {
      await projectRequest({
        operation: 'trash',
        id: imported.id,
        directory: true,
      }).catch(() => {});
      throw error;
    }
  }

  // Keep the file inputs outside the menu popover by creating them in the action.
  function chooseUpload(directory: boolean) {
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.multiple = true;
    if (directory) picker.setAttribute('webkitdirectory', '');
    picker.onchange = () => {
      const files = Array.from(picker.files);
      run(() => upload(files, directory));
    };
    picker.click();
  }

  return (
    <>
      <MenuItem
        icon={<FolderOpenRegular />}
        onClick={() => dispatch(fileOpen() as any)}
      >
        Open file…
      </MenuItem>
      {documentActions && (
        <MenuItem
          onClick={() =>
            dispatch((editLibrary ? librarySaveAs : fileSaveAs) as any)
          }
        >
          Save as…
        </MenuItem>
      )}
      {documentActions && typeof file.id === 'string' && (
        <MenuItem
          icon={<ArrowDownloadRegular />}
          onClick={() =>
            run(() => downloadWorkspaceFile(file.id as string, file.name))
          }
        >
          Download saved file
        </MenuItem>
      )}
      {documentActions && !editLibrary && (
        <MenuItem onClick={() => dispatch(print as any)}>Print…</MenuItem>
      )}
      <MenuDivider />
      <MenuItem onClick={() => run(createProject)}>Create project…</MenuItem>
      <MenuItem onClick={() => run(() => openProjectFolder(getState))}>
        Open project folder…
      </MenuItem>
      <MenuItem onClick={openRecent}>Open recent project</MenuItem>
      <MenuItem onClick={() => chooseUpload(true)}>
        Import project folder…
      </MenuItem>
      <MenuItem
        icon={<ArrowUploadRegular />}
        onClick={() => chooseUpload(false)}
      >
        Upload files…
      </MenuItem>
      {project && (
        <>
          {!documentActions && (
            <MenuItem onClick={() => dispatch(fileNew() as any)}>
              New design
            </MenuItem>
          )}
          <MenuItem
            onClick={() => window.dispatchEvent(new Event(saveProjectTabs))}
          >
            Save all
          </MenuItem>
          <MenuItem
            onClick={() => window.dispatchEvent(new Event(closeProjectMode))}
          >
            Close project
          </MenuItem>
        </>
      )}
      <MenuDivider />
    </>
  );

  function openRecent() {
    run(async () => {
      assertProjectCanOpen(getState());
      const recent = await projectRequest({
        operation: 'recent-project-folder',
      });
      if (!recent) throw new Error('There is no recent project folder.');
      assertProjectCanOpen(getState());
      activateProjectFolder(recent);
    });
  }
}

export function WorkspaceSettingsItems() {
  const store = useStore<docDrawing>();
  function setMode(mode: 'project' | 'single') {
    void setWorkspaceStartupMode(mode).catch((error) =>
      store.dispatch(
        actionSelectDialog('io_failure', { message: String(error) }),
      ),
    );
  }
  return (
    <>
      <MenuDivider />
      <MenuItem onClick={() => setMode('project')}>
        At startup, reopen the recent project
      </MenuItem>
      <MenuItem onClick={() => setMode('single')}>
        At startup, open a blank design
      </MenuItem>
    </>
  );
}

export function WorkspaceDocumentMenus() {
  return (
    <>
      <Menu>
        <MenuTrigger disableButtonEnhancement>
          <ToolbarButton icon={<DocumentRegular />} aria-label="File" />
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            <WorkspaceFileItems documentActions={false} />
          </MenuList>
        </MenuPopover>
      </Menu>
      <Menu>
        <MenuTrigger disableButtonEnhancement>
          <ToolbarButton icon={<SettingsRegular />} aria-label="Settings" />
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            <WorkspaceSettingsItems />
          </MenuList>
        </MenuPopover>
      </Menu>
    </>
  );
}
