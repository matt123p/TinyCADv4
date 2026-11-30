import { useTranslation } from 'react-i18next';
import { RecentStorageIcon } from '../cloud/CloudProviderIcon';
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
import { fileProviderName, fileProviders } from '../../io/browserFileLocation';
import { connectGoogleDrive, disconnectGoogleDrive } from '../../io/google/driveConnection';
import { disconnectStorage } from '../../io/cloud/storageProvider';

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
  const showOpen = !project || process.env.TARGET_SYSTEM === 'electron';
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
      {showOpen && (process.env.TARGET_SYSTEM === 'web' ? (
        <Menu>
          <MenuTrigger disableButtonEnhancement>
            <MenuItem icon={<FolderOpenRegular />}>{t('toolbar.open')}</MenuItem>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItem onClick={() => dispatch(fileOpen(undefined, 'local') as any)}>{t('browserStorage.localFile')}</MenuItem>
              {fileProviders.map((provider) => (
                <MenuItem key={provider} onClick={() => dispatch(fileOpen(undefined, provider) as any)}>
                  {fileProviderName(provider)}
                </MenuItem>
              ))}
            </MenuList>
          </MenuPopover>
        </Menu>
      ) : (
        <MenuItem icon={<FolderOpenRegular />} onClick={() => dispatch(fileOpen() as any)}>
          {t('examples.openFile')}
        </MenuItem>
      ))}
      <MenuItem onClick={() => run(() => openProjectFolder(getState))}>
{t('browserStorage.openProjectMenu')}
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
                  icon={<RecentStorageIcon id={id} project />}
                  onClick={() => run(() => openProjectFolder(getState, id))}
                >
                  {name}
                </MenuItem>
              ))
            ) : (
              <MenuItem disabled>{t('browserStorage.noRecentProjects')}</MenuItem>
            )}
          </MenuList>
        </MenuPopover>
      </Menu>
      {process.env.TARGET_SYSTEM === 'web' && (
        <Menu>
          <MenuTrigger disableButtonEnhancement>
            <MenuItem>{t('cloudStorage.connections')}</MenuItem>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItem onClick={() => run(() => connectGoogleDrive(true))}>{t('cloudStorage.installDrive')}</MenuItem>
              {(['drive', 'onedrive', 'dropbox'] as const).map((provider) => (
                <MenuItem key={provider} onClick={() => run(() => provider === 'drive'
                  ? disconnectGoogleDrive() : disconnectStorage(provider))}>
                  {t('cloudStorage.disconnect', { provider: fileProviderName(provider) })}
                </MenuItem>
              ))}
            </MenuList>
          </MenuPopover>
        </Menu>
      )}
      {project && showNewDesign && (
        <MenuItem onClick={() => dispatch(fileNew() as any)}>
          {t('toolbar.newDesign')}
        </MenuItem>
      )}
    </>
  );
}

export function WorkspaceSettingsItems() {
  const store = useStore<docDrawing>();
  const { t } = useTranslation();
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
{t('browserStorage.reopenAtStartup')}
      </MenuItem>
      <MenuItem onClick={() => setMode('single')}>
{t('browserStorage.blankAtStartup')}
      </MenuItem>
    </>
  );
}

export function WorkspaceDocumentMenus() {
  const { t } = useTranslation();
  return (
    <>
      <Menu>
        <MenuTrigger disableButtonEnhancement>
          <ToolbarButton icon={<DocumentRegular />} aria-label={t('toolbar.file')} />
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
            <ToolbarButton icon={<SettingsRegular />} aria-label={t('toolbar.settings')} />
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
