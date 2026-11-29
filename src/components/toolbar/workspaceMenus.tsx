import { useTranslation } from 'react-i18next';
import { RecentDrawingMenu } from './recentDrawingMenu';
import { useRecentProjects } from '../../io/useRecentProjects';
import React from 'react';
import {
  Menu,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  ToolbarButton,
} from '@fluentui/react-components';
import {
  DocumentRegular,
  FolderOpenRegular,
  SettingsRegular,
} from '@fluentui/react-icons';
import { useSelector, useStore } from 'react-redux';
import { actionSelectDialog } from '../../state/dispatcher/AppDispatcher';
import type { docDrawing } from '../../state/undo/undo';
import { fileNew, fileOpen } from '../../io/files';
import { setWorkspaceStartupMode } from '../../io/projectMode';
import { openProjectFolder } from '../../io/projects';

export function WorkspaceFileItems({
  showNewDesign = false,
}: {
  showNewDesign?: boolean;
}) {
  const store = useStore<docDrawing>();
  const project = useSelector(
    (state: docDrawing) => state.schematicTabs?.projectRoot,
  );
  const { dispatch, getState } = store;
  const recentProjects = useRecentProjects();
  const { t } = useTranslation();
  const run = (task: () => Promise<unknown>) => {
    void Promise.resolve()
      .then(task)
      .catch((error) =>
        dispatch(actionSelectDialog('io_failure', { message: String(error) })),
      );
  };

  return (
    <>
      {process.env.TARGET_SYSTEM === 'web' ? (
        <Menu>
          <MenuTrigger disableButtonEnhancement>
            <MenuItem icon={<FolderOpenRegular />}>{t('toolbar.open')}</MenuItem>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItem onClick={() => dispatch(fileOpen(undefined, 'local') as any)}>Local File</MenuItem>
              <MenuItem onClick={() => dispatch(fileOpen(undefined, 'drive') as any)}>Google Drive</MenuItem>
            </MenuList>
          </MenuPopover>
        </Menu>
      ) : (
        <MenuItem icon={<FolderOpenRegular />} onClick={() => dispatch(fileOpen() as any)}>
          Open file…
        </MenuItem>
      )}
      <MenuItem onClick={() => run(() => openProjectFolder(getState))}>
        Open project…
      </MenuItem>
      <Menu>
        <MenuTrigger disableButtonEnhancement>
          <MenuItem>{t('toolbar.recentProjects')}</MenuItem>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            {recentProjects.length ? (
              recentProjects.map(({ id, name }) => (
                <MenuItem
                  key={id}
                  onClick={() => run(() => openProjectFolder(getState, id))}
                >
                  {name}
                </MenuItem>
              ))
            ) : (
              <MenuItem disabled>No recent projects</MenuItem>
            )}
          </MenuList>
        </MenuPopover>
      </Menu>
      {project && showNewDesign && (
        <MenuItem onClick={() => dispatch(fileNew() as any)}>
          New design
        </MenuItem>
      )}
    </>
  );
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
            <WorkspaceFileItems showNewDesign />
            <RecentDrawingMenu />
          </MenuList>
        </MenuPopover>
      </Menu>
      {process.env.TARGET_SYSTEM === 'workspace' && (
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
      )}
    </>
  );
}
