import React from 'react';
import {
  Menu,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
} from '@fluentui/react-components';
import { useDispatch, useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import { RecentStorageIcon } from '../cloud/CloudProviderIcon';
import { openRecentDrawing } from '../../io/files';
import type { docDrawing } from '../../state/undo/undo';

export function RecentDrawingMenu() {
  const dispatch = useDispatch();
  const { t } = useTranslation();
  const files = useSelector((state: docDrawing) => state.altStore.recentFiles);
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <MenuItem>{t('toolbar.openRecent')}</MenuItem>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          {files.length ? (
            files.map((file, index) => (
              <MenuItem
                key={typeof file.id === 'string' ? file.id : index}
                icon={<RecentStorageIcon id={file.id} />}
                title={typeof file.id === 'string' ? file.id : file.name}
                onClick={() => dispatch(openRecentDrawing(file) as any)}
              >
                {file.name}
              </MenuItem>
            ))
          ) : (
            <MenuItem disabled>{t('toolbar.noRecentFiles')}</MenuItem>
          )}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}
