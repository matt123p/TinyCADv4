import { editorHeaderDocument } from '../../io/boardWorkspaceEvents';
import { cloudActivityPending, subscribeCloudActivity } from '../../io/cloud/cloudActivity';
import { CloudAccountBadge } from '../cloud/CloudAccountBadge';
import { tinycadUrl } from '../../io/apiServer';
import {
  BookOpenRegular,
  FolderOpenRegular,
  PersonProhibitedRegular,
  PersonRegular,
} from '@fluentui/react-icons';
import React, {
  ChangeEvent,
  KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Dispatch } from 'redux';
import { renameFile } from '../../io/files';
import { CurrentFile, CurrentUser } from '../../state/stores/altStoreReducer';
import { openExternalUrl } from '../../util/navigation';
import { actionSelectDialog } from '../../state/dispatcher/AppDispatcher';

interface TopbarProps {
  user: CurrentUser;
  file: CurrentFile;
  projectRoot?: string;
  saveNeeded: boolean;
  canOpenExamples: boolean;
  hasExampleExplanation: boolean;
  exampleExplanationVisible: boolean;
  dispatch: Dispatch;
}

export const Topbar: React.FC<TopbarProps> = ({
  user,
  file,
  projectRoot,
  saveNeeded,
  canOpenExamples,
  hasExampleExplanation,
  exampleExplanationVisible,
  dispatch,
}) => {
  const { t } = useTranslation();
  const [edit, setEdit] = useState(false);
  const [filename, setFilename] = useState(file.name);
  const inputRef = useRef<HTMLInputElement>(null);
  const [editorDocument, setEditorDocument] = useState<{ name: string; dirty: boolean }>();

  useEffect(() => {
    const update = (event: WindowEventMap[typeof editorHeaderDocument]) => {
      setEditorDocument(event.detail);
      setEdit(false);
    };
    window.addEventListener(editorHeaderDocument, update);
    return () => window.removeEventListener(editorHeaderDocument, update);
  }, []);
  const cloudBusy = useSyncExternalStore(subscribeCloudActivity, cloudActivityPending);
  const [showCloudActivity, setShowCloudActivity] = useState(false);
  const cloudActivityVisible = cloudBusy && showCloudActivity;

  useEffect(() => {
    if (!cloudBusy) {
      setShowCloudActivity(false);
      return;
    }
    const timer = setTimeout(() => setShowCloudActivity(true), 250);
    return () => clearTimeout(timer);
  }, [cloudBusy]);

  useEffect(() => {
    setFilename(file.name);
  }, [file.name]);

  useEffect(() => {
    if (edit && inputRef.current) {
      inputRef.current.focus();
    }
  }, [edit]);

  const beforeUnloadListener = useCallback(
    (event: BeforeUnloadEvent) => {
      if (saveNeeded) {
        event.preventDefault();
        const msg = t('topbar.unsavedWarning');
        event.returnValue = msg;
        return msg;
      }
    },
    [saveNeeded, t],
  );

  useEffect(() => {
    addEventListener('beforeunload', beforeUnloadListener);
    return () => {
      removeEventListener('beforeunload', beforeUnloadListener);
    };
  }, [beforeUnloadListener]);

  const changeFilename = (e: ChangeEvent<HTMLInputElement>) => {
    setFilename(e.target.value);
  };

  const commitFilename = () => {
    if (!filename || filename.length === 0) {
      setFilename(file.name);
      setEdit(false);
    } else {
      dispatch(renameFile(filename) as any);
      setEdit(false);
    }
  };

  const handleKeyPress = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      commitFilename();
    }
  };

  let login;
  if (process.env.TARGET_SYSTEM === 'web') {
      login = (
        <div className="topbar-cloud-account">
          <CloudAccountBadge location={projectRoot ?? (typeof file.id === 'string' ? file.id : undefined)} />
        </div>
      );
  } else if (user?.name) {
    login = (
      <ul className="menu">
        <li>
          <a>
            <span className="topbar-user-icon">
              <PersonRegular />
            </span>
            {user.name}
          </a>
        </li>
      </ul>
    );
  } else if (user !== null) {
    login = null;
  } else {
    login = (
      <a>
        <span className="topbar-user-icon">
          <PersonProhibitedRegular />
        </span>
      </a>
    );
  }

  let displayName = '';
  if (user && file) {
    displayName = file.name;
  }
  if (editorDocument) displayName = editorDocument.name;
  if (displayName && (editorDocument?.dirty ?? saveNeeded)) displayName += '*';

  return (
    <div>
      <div className="top-bar" data-cloud-working={cloudActivityVisible || undefined}>
        {process.env.TARGET_SYSTEM === 'web' && (
          <span className="topbar-cloud-status" role="status">
            {cloudActivityVisible ? t('cloudStorage.working') : ''}
          </span>
        )}
        {cloudActivityVisible && (
          <span className="topbar-cloud-track" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((index) => (
              <span className="topbar-cloud-resistor" key={index} />
            ))}
          </span>
        )}
        <div className="top-bar-left ">
          <ul className="menu">
            <li>
              <a
                href={tinycadUrl('/')}
                className="top-bar-title"
                target="_blank"
                rel="noreferrer"
                onClick={(event) => {
                  event.preventDefault();
                  openExternalUrl('https://www.tinycad.net');
                }}
              >
                TinyCAD.net
              </a>
              {edit ? (
                <input
                  value={filename}
                  onChange={changeFilename}
                  onBlur={commitFilename}
                  ref={inputRef}
                  onKeyPress={handleKeyPress}
                />
              ) : (
                <span
                  onClick={() => {
                    if (!editorDocument && !projectRoot && (process.env.TARGET_SYSTEM === 'workspace' ||
                      process.env.TARGET_SYSTEM === 'web' && typeof file.id === 'string')) {
                      setEdit(true);
                    }
                  }}
                >
                  {displayName}
                </span>
              )}
            </li>
          </ul>
        </div>
        <div className="top-bar-right">
          {canOpenExamples && (
            <div className="topbar-actions">
              <button
                type="button"
                className="topbar-action"
                title={t('examples.openExample')}
                aria-label={t('examples.openExample')}
                onClick={() =>
                  dispatch(actionSelectDialog('open_example', null))
                }
              >
                <FolderOpenRegular />
                {t('examples.openExample')}
              </button>
              {hasExampleExplanation && (
                <button
                  type="button"
                  className="topbar-action"
                  title={t(
                    exampleExplanationVisible
                      ? 'examples.hideExplanation'
                      : 'examples.showExplanation',
                  )}
                  aria-label={t(
                    exampleExplanationVisible
                      ? 'examples.hideExplanation'
                      : 'examples.showExplanation',
                  )}
                  aria-pressed={exampleExplanationVisible}
                  onClick={() =>
                    dispatch({
                      type: 'example/explanation',
                      visible: !exampleExplanationVisible,
                    })
                  }
                >
                  <BookOpenRegular />
                  {t('examples.explanation')}
                </button>
              )}
            </div>
          )}
          {login}
        </div>
      </div>
    </div>
  );
};
