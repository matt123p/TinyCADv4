import { uiText } from '../../i18n/uiText';
import { useUiTextLanguage } from '../../i18n/useUiTextLanguage';
import { onProjectFoldersChanged } from '../../io/projects';
import React, { useEffect, useRef, useState } from 'react';
import {
  Button,
  Menu,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Textarea,
  Input,
} from '@fluentui/react-components';
import {
  AddRegular,
  ArrowClockwiseRegular,
  ArrowUndoRegular,
  DocumentRegular,
  DocumentTextRegular,
  CheckmarkRegular,
  ChevronDownRegular,
  MoreHorizontalRegular,
  SubtractRegular,
} from '@fluentui/react-icons';
import ProjectGitMaintenance from './ProjectGitMaintenance';
import { createPortal } from 'react-dom';
import type { GitRequest } from '../../io/projectGit';
import { GitTools, Review } from './gitTools';
import GitReview from './GitReview';
import ProjectGitGraph from './ProjectGitGraph';
import ProjectGitBranches from './ProjectGitBranches';
import { cloneProject, projectGit } from '../../io/projectGit';
import { useStore } from 'react-redux';
import type { docDrawing } from '../../state/undo/undo';
import type { GitChange, GitCommit, GitSnapshot } from '../../io/projectGit';
import { projectFilesChanged } from '../../io/projectStorage';
import type { ProjectLocation } from '../../io/projectStorage';

type Props = {
  root?: ProjectLocation;
  openFolder(): void;
  view?: Review;
  target?: HTMLElement;
  menuRef: React.Ref<(id: string) => React.ReactNode>;
  openReview(view: Review): void;
  closeReview(): void;
  isDirty(path: string): boolean;
  setCount(count: number): void;
  onSnapshot(snapshot: GitSnapshot | null): void;
  schematicDirty(): boolean;
  supportingFilesDirty(): boolean;
  saveOpenFiles(): Promise<void>;
  refreshOpenFiles(repository: string): Promise<void>;
};

const changed = (code: string) =>
  ({
    '?': 'Untracked',
    A: 'Added',
    M: 'Modified',
    D: 'Deleted',
    R: 'Renamed',
    C: 'Copied',
    T: uiText('Type changed'),
    U: 'Conflicted',
  }[code] ?? code);
const description = ({ path, original }: GitChange) =>
  original ? original + ' → ' + path : path;

export default function ProjectSourceControl({
  root,
  openFolder,
  view,
  target,
  menuRef,
  openReview,
  closeReview,
  isDirty,
  setCount,
  onSnapshot,
  schematicDirty,
  supportingFilesDirty,
  saveOpenFiles,
  refreshOpenFiles,
}: Props) {
  useUiTextLanguage();
  const { getState } = useStore<docDrawing>();
  const [snapshot, setSnapshot] = useState<GitSnapshot | null>();
  const [busy, setBusy] = useState(false);

  const [graph, setGraph] = useState<GitCommit[]>([]);
  const drafts = useRef(new Map<string, string>());
  const lock = useRef(false);
  const refreshing = useRef(false);
  const refreshQueued = useRef(false);
  const revision = useRef(0);
  const active = useRef(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [clone, setClone] = useState<{ source: string; name: string }>();
  const id = root?.id;

  function apply(next: GitSnapshot | null) {
    if (!active.current) return;
    setSnapshot(next);
    onSnapshot(next);
    setCount(next?.changes.filter(({ outside }) => !outside).length ?? 0);
  }

  async function run(
    operation: () => Promise<void>,
    label = 'Updating repository',
  ) {
    if (!active.current || lock.current) return;
    lock.current = true;
    revision.current++;
    if (refreshing.current) refreshQueued.current = true;
    setActivity(label);
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch (error) {
      refreshQueued.current = true;
      if (active.current)
        setError(error instanceof Error ? error.message : String(error));
    } finally {
      lock.current = false;
      if (active.current) {
        setBusy(false);
        if (refreshQueued.current) refresh();
      }
    }
  }

  function refresh() {
    if (!id || !active.current) return;
    if (lock.current || refreshing.current) {
      refreshQueued.current = true;
      return;
    }
    refreshing.current = true;
    refreshQueued.current = false;
    const startedAt = revision.current;
    void projectGit(id, { command: 'status' })
      .then((next) => {
        if (revision.current === startedAt) apply(next);
      })
      .catch((error) => {
        if (active.current && revision.current === startedAt)
          setError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        refreshing.current = false;
        if (refreshQueued.current) refresh();
      });
  }

  useEffect(() => {
    active.current = true;
    refresh();
    const unwatch = onProjectFoldersChanged(refresh);
    window.addEventListener(projectFilesChanged, refresh);
    window.addEventListener('focus', refresh);
    return () => {
      unwatch();
      window.removeEventListener('focus', refresh);
      active.current = false;
      window.removeEventListener(projectFilesChanged, refresh);
    };
  }, [id]);

  useEffect(() => {
    if (!id || !snapshot) return;
    let current = true;
    void projectGit(id, { command: 'graph' })
      .then((commits) => {
        if (current) setGraph(commits);
      })
      .catch((error) => {
        if (current)
          setError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      current = false;
    };
  }, [
    id,
    snapshot?.head,
    snapshot?.branch,
    snapshot?.upstream,
    snapshot?.behind,
    snapshot?.ahead,
  ]);

  const [prompt, ask] = useState<{
    title: string;
    detail: string;
    button: string;
    action: () => void;
  }>();
  const [notice, notify] = useState(''),
    [activity, setActivity] = useState(''),
    [lastFetch, fetched] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [amending, setAmend] = useState(false);
  const [auto, autoFetch] = useState(0);
  const [historyHeight, height] = useState(
    () => Number(localStorage.getItem('git.historyHeight')) || 170,
  );
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => notify(''), 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const update = () =>
      autoFetch(Number(localStorage.getItem('git.fetch:' + id)) || 0);
    update();
    window.addEventListener('git-fetch-setting', update);
    return () => window.removeEventListener('git-fetch-setting', update);
  }, [id]);
  function confirm(
    title: string,
    detail: string,
    button: string,
    action: () => void,
  ) {
    ask({ title, detail, button, action });
  }
  const dirty = () => schematicDirty() || supportingFilesDirty();
  const working =
    snapshot?.changes.filter((f) => f.working !== '.' && !f.conflicted) || [];
  const staged =
    snapshot?.changes.filter((f) => f.index !== '.' && !f.conflicted) || [];
  const conflicts = snapshot?.changes.filter((f) => f.conflicted) || [];
  const hasCommits = snapshot && snapshot.head !== '(initial)';
  function execute(
    request: GitRequest,
    success = '',
    done?: (s: GitSnapshot) => void,
    checked = false,
  ) {
    const cmd = request.command;
    const file = 'path' in request ? request.path : undefined;
    const changing =
      [
        'pull',
        'sync',
        'switch-branch',
        'merge-branch',
        'track-branch',
        'restore-file',
        'discard',
        'resolve-conflict',
        'abort-merge',
        'revert',
      ].includes(cmd) ||
      (request.command === 'create-branch' && request.checkout);
    if (
      !checked &&
      (['stage', 'stage-lines', 'stage-hunk'].includes(cmd) || changing) &&
      (file ? isDirty(file) : dirty())
    ) {
      const stage = cmd.startsWith('stage');
      confirm(
        stage ? 'Stage with unsaved edits?' : 'Save edits first?',
        stage
          ? 'You have unsaved edits. Only the saved version will be staged.'
          : 'This operation may replace files on disk. Save your open project files first.',
        stage ? 'Stage Saved Changes' : 'Save and review',
        () => {
          if (stage) execute(request, success, done, true);
          else
            run(async () => {
              await saveOpenFiles();
              apply(await projectGit(id, { command: 'status' }));
              notify('Files saved. Review changes before continuing.');
            });
        },
      );
      return;
    }
    run(async () => {
      const next = (await projectGit(id, request)) as GitSnapshot;
      apply(next);
      if (changing || cmd === 'ignore') {
        await refreshOpenFiles(next.root);
        window.dispatchEvent(new Event(projectFilesChanged));
      }
      if (cmd === 'fetch' || cmd === 'pull' || cmd === 'sync')
        fetched(new Date().toLocaleTimeString());
      if (next.changes.some((c) => c.conflicted))
        notify('Resolve the conflicts to continue.');
      else if (success) notify(success);
      done?.(next);
    }, cmd.replaceAll('-', ' '));
  }
  useEffect(() => {
    if (auto < 1 || !snapshot?.remotes.length) return;
    const timer = setInterval(() => {
      if (!lock.current) execute({ command: 'fetch' });
    }, auto * 60000);
    return () => clearInterval(timer);
  }, [auto, id, snapshot?.remotes.length]);
  function changeStaging(deposit: boolean, path?: string) {
    execute({ command: deposit ? 'stage' : 'unstage', path });
  }
  function discard(file: GitChange) {
    if (isDirty(file.path)) {
      setError('Save or close this file before discarding its changes.');
      return;
    }
    run(async () => {
      const { token } = await projectGit(id, {
        command: 'diff',
        path: file.path,
        staged: false,
      });
      confirm(
        'Discard working changes?',
        file.path +
          ' will be restored to the staged version. This cannot be undone.',
        'Discard',
        () =>
          execute(
            { command: 'discard', path: file.path, token },
            'Changes discarded',
          ),
      );
    });
  }
  function commit(after?: 'push' | 'sync' | 'all') {
    if (!message.trim() || busy || conflicts.length) return;
    const submit = () =>
      run(async () => {
        let next = snapshot;
        if (after === 'all') {
          next = await projectGit(id, {
            command: 'stage',
            token: snapshot.stagedToken,
          });
          apply(next);
        }
        const committed = await projectGit(id, {
          command: amending ? 'amend' : 'commit',
          token: next.stagedToken,
          message,
        });
        apply(committed);
        setMessage('');
        setAmend(false);
        notify('Committed ' + committed.head.slice(0, 8));
        if (after === 'push' || after === 'sync') {
          const result = await projectGit(id, { command: after });
          apply(result);
          notify(
            after === 'push'
              ? 'Committed and pushed'
              : 'Committed and synchronised',
          );
          if (after === 'sync') {
            await refreshOpenFiles(result.root);
            window.dispatchEvent(new Event(projectFilesChanged));
          }
        }
      }, 'commit');
    const warnings = [
      amending &&
        'This replaces the latest commit. Avoid amending shared history.',
      dirty() && 'Unsaved edits are excluded.',
      after === 'all' && 'All saved changes in this project will be staged.',
      ...staged
        .filter((f) => f.outside)
        .map((f) => 'Outside project · ' + f.path),
      after === 'sync' && 'Pull, then push to ' + snapshot.upstream,
    ].filter(Boolean);
    if (warnings.length)
      confirm(
        'Commit staged changes',
        warnings.join('\n') +
          '\n\n' +
          message +
          '\n' +
          staged.map((f) => f.path).join('\n'),
        amending ? 'Amend' : 'Commit',
        submit,
      );
    else submit();
  }
  const show = (v: Review) => {
    setError('');
    openReview(v);
  };
  const tools: GitTools = {
    drafts: drafts.current,
    folder: id,
    snapshot,
    busy,
    show,
    run,
    execute,
    confirm,
    notify,
  };
  const explorer = (fileId: string) => {
    if (!snapshot) return null;
    const path = fileId
      .slice(snapshot.root.replace(/[\\/]$/, '').length + 1)
      .replaceAll('\\', '/');
    const file = snapshot.changes.find((f) => f.path === path && !f.outside);
    return (
      <Menu>
        <MenuTrigger disableButtonEnhancement>
          <MenuItem>Git</MenuItem>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            {file && (
              <MenuItem
                onClick={() =>
                  show({
                    mode: file.conflicted ? 'conflict' : 'diff',
                    path,
                    staged: file.working === '.',
                  })
                }
              >
                View changes
              </MenuItem>
            )}
            <MenuItem onClick={() => show({ mode: 'history', path })}>
              File history and restore
            </MenuItem>
            {file && !file.conflicted && file.working !== '.' && (
              <MenuItem onClick={() => changeStaging(true, path)}>
                Stage
              </MenuItem>
            )}
            {file && !file.conflicted && file.index !== '.' && (
              <MenuItem onClick={() => changeStaging(false, path)}>
                Unstage
              </MenuItem>
            )}
            {file &&
              !file.conflicted &&
              file.working !== '.' &&
              (file.working === '?' ? (
                <MenuItem
                  onClick={() =>
                    execute({ command: 'ignore', path }, 'Added to .gitignore')
                  }
                >
                  Add to .gitignore
                </MenuItem>
              ) : (
                <MenuItem onClick={() => discard(file)}>
                  Discard changes
                </MenuItem>
              ))}
          </MenuList>
        </MenuPopover>
      </Menu>
    );
  };
  React.useImperativeHandle(menuRef, () => explorer);
  function changeGroup(
    files: GitChange[],
    kind: 'working' | 'index' | 'conflict',
  ) {
    const label =
      kind === 'working'
        ? 'Changes'
        : kind === 'index'
        ? uiText('Staged Changes')
        : uiText('Merge Changes');
    const stageLabel = kind === 'index' ? 'Unstage' : 'Stage';
    const stageIcon = kind === 'index' ? <SubtractRegular /> : <AddRegular />;
    return (
      <details
        className="project-git-group"
        open={localStorage.getItem('git.section.' + kind) !== 'false'}
        onToggle={(e) =>
          localStorage.setItem(
            'git.section.' + kind,
            String(e.currentTarget.open),
          )
        }
      >
        <summary>
          <span>{label}</span>
          <span className="project-git-count">{files.length}</span>
          {kind !== 'conflict' && (
            <Button
              aria-label={
                kind === 'index'
                  ? uiText('Unstage project files')
                  : uiText('Stage project files')
              }
              title={
                kind === 'index'
                  ? uiText('Unstage project files')
                  : uiText('Stage project files')
              }
              disabled={busy || !files.some(({ outside }) => !outside)}
              size="small"
              appearance="subtle"
              icon={stageIcon}
              onClick={(event: React.MouseEvent) => {
                event.preventDefault();
                changeStaging(kind !== 'index');
              }}
            />
          )}
        </summary>
        <ul aria-label={label}>
          {files.map((file) => {
            const code = kind === 'conflict' ? 'U' : file[kind];
            const lastSlash = file.path.lastIndexOf('/');
            return (
              <li key={file.path} className="project-git-file">
                <button
                  disabled={file.outside}
                  onClick={() =>
                    show({
                      mode: file.conflicted ? 'conflict' : 'diff',
                      path: file.path,
                      staged: kind === 'index',
                    })
                  }
                  className="project-git-file-name"
                  title={description(file)}
                >
                  {/\.(dsn|dzn)$/i.test(file.path) ? (
                    <DocumentRegular />
                  ) : (
                    <DocumentTextRegular />
                  )}
                  <span>{file.path.slice(lastSlash + 1)}</span>
                  {lastSlash !== -1 && (
                    <small>{file.path.slice(0, lastSlash)}</small>
                  )}
                </button>
                <span
                  className="project-git-file-code"
                  title={
                    file.outside ? uiText('Outside project') : changed(code)
                  }
                  data-change={code}
                >
                  {file.outside
                    ? 'Outside'
                    : file.conflicted
                    ? 'Resolve'
                    : code === '?'
                    ? 'U'
                    : code}
                </span>
                {!file.outside && kind !== 'conflict' && (
                  <div className="project-git-file-actions">
                    <Button
                      size="small"
                      appearance="subtle"
                      disabled={busy}
                      aria-label={stageLabel}
                      title={String(stageLabel) + ' ' + String(file.path)}
                      icon={stageIcon}
                      onClick={() => changeStaging(kind !== 'index', file.path)}
                    />
                    {kind === 'working' && file.working !== '?' && (
                      <Button
                        size="small"
                        appearance="subtle"
                        disabled={busy}
                        aria-label={uiText('Discard Changes')}
                        title={uiText('Discard changes to {{value0}}', {
                          value0: file.path,
                        })}
                        icon={<ArrowUndoRegular />}
                        onClick={() => discard(file)}
                      />
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </details>
    );
  }

  const hasUpstream = !!snapshot?.upstream,
    diverged = !!(snapshot?.ahead && snapshot?.behind);
  const canCommit =
    !busy &&
    !conflicts.length &&
    !!message.trim() &&
    (staged.length > 0 || amending || !!snapshot?.merging);
  const close = () => closeReview();
  const remoteAction = () => {
    if (!snapshot.remotes.length) return show({ mode: 'settings' });
    if (!hasUpstream) return show({ mode: 'publish' });
    if (diverged)
      return show({
        mode: 'compare',
        base: 'refs/remotes/' + snapshot.upstream,
        id: 'HEAD',
      });
    if (snapshot.behind) return execute({ command: 'pull' }, 'Pulled changes');
    if (snapshot.ahead) return execute({ command: 'push' }, 'Pushed changes');
    execute({ command: 'fetch' }, 'Fetched remote changes');
  };
  const remoteLabel =
    snapshot &&
    (!snapshot.remotes.length
      ? 'Add remote'
      : !hasUpstream
      ? 'Publish branch'
      : diverged
      ? 'Review divergence'
      : snapshot.behind
      ? 'Pull ' + snapshot.behind
      : snapshot.ahead
      ? 'Push ' + snapshot.ahead
      : 'Fetch');
  const errorBox = error && (
    <div className="git-error" role="alert">
      {/fast.forward|diverg/i.test(error)
        ? 'Branches have diverged. Compare them before merging.'
        : /auth|permission denied/i.test(error)
        ? 'Check your Git credentials and repository access.'
        : error.split('\n')[0]}
      <details>
        <summary>Details</summary>
        {error}
      </details>
      <button className="git-link" onClick={() => setError('')}>
        Dismiss
      </button>
    </div>
  );
  const progress = busy && (
    <div role="status" className="git-progress">
      {activity}…
    </div>
  );
  return (
    <section
      className="project-source-control"
      aria-label={uiText('Source Control')}
    >
      <header className="project-source-control-header side-panel-header">
        <strong>{uiText('Source Control')}</strong>
        <Button
          size="small"
          appearance="subtle"
          icon={<ArrowClockwiseRegular />}
          disabled={busy}
          aria-label="Refresh source control"
          title="Refresh source control"
          onClick={refresh}
        />
        <Menu>
          <MenuTrigger>
            <Button
              size="small"
              appearance="subtle"
              icon={<MoreHorizontalRegular />}
              aria-label="Repository actions"
              disabled={busy}
            />
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItem onClick={() => setClone({ source: '', name: '' })}>
                {uiText('Clone Repository…')}
              </MenuItem>
              {snapshot && (
                <>
                  <MenuItem onClick={() => show({ mode: 'settings' })}>
                    Remotes, tags and settings
                  </MenuItem>
                  <MenuItem
                    disabled={!hasCommits}
                    onClick={() => show({ mode: 'history' })}
                  >
                    {uiText('Commit History')}
                  </MenuItem>
                  <MenuItem
                    disabled={!hasCommits}
                    onClick={() => show({ mode: 'compare' })}
                  >
                    Compare revisions…
                  </MenuItem>
                  <MenuItem
                    disabled={!hasCommits || !!snapshot.scope}
                    onClick={() => show({ mode: 'stash' })}
                  >
                    {uiText('Stashes…')}
                  </MenuItem>
                  <MenuItem
                    disabled={!hasCommits}
                    onClick={() => show({ mode: 'worktrees' })}
                  >
                    {uiText('Worktrees…')}
                  </MenuItem>
                </>
              )}
            </MenuList>
          </MenuPopover>
        </Menu>
      </header>
      {progress}
      {errorBox}
      {!root ? (
        <Button onClick={openFolder}>{uiText('Open Project Folder…')}</Button>
      ) : snapshot === null ? (
        <>
          <p>This project is not yet tracked by Git.</p>
          <Button
            disabled={busy}
            onClick={() =>
              execute({ command: 'init' }, 'Repository initialised')
            }
          >
            {uiText('Initialize Repository')}
          </Button>
        </>
      ) : snapshot ? (
        <>
          <div className="git-tools git-branch-row">
            <ProjectGitBranches {...tools} />
            {hasUpstream && (
              <>
                <button
                  title={'Incoming from ' + snapshot.upstream}
                  onClick={() => show({ mode: 'incoming' })}
                >
                  ↓ {snapshot.behind}
                </button>
                <button
                  title={'Outgoing to ' + snapshot.upstream}
                  onClick={() => show({ mode: 'outgoing' })}
                >
                  ↑ {snapshot.ahead}
                </button>
              </>
            )}
          </div>
          {hasCommits && (
            <div className="git-tools git-remote">
              <Button size="small" disabled={busy} onClick={remoteAction}>
                {remoteLabel}
              </Button>
              <small
                title={
                  lastFetch ? 'Fetched ' + lastFetch : 'Local tracking status'
                }
              >
                {snapshot.upstream || 'Local only'}
                {lastFetch ? ' · ' + lastFetch : ''}
              </small>
              <Menu>
                <MenuTrigger>
                  <Button
                    disabled={busy}
                    size="small"
                    appearance="subtle"
                    icon={<ChevronDownRegular />}
                    aria-label="Synchronize repository"
                  />
                </MenuTrigger>
                <MenuPopover>
                  <MenuList>
                    <MenuItem
                      disabled={!snapshot.remotes.length}
                      onClick={() =>
                        execute({ command: 'fetch' }, 'Fetched remote changes')
                      }
                    >
                      Fetch
                    </MenuItem>
                    <MenuItem
                      disabled={!hasUpstream}
                      onClick={() =>
                        execute({ command: 'pull' }, 'Pulled changes')
                      }
                    >
                      Pull
                    </MenuItem>
                    <MenuItem
                      disabled={!hasUpstream}
                      onClick={() =>
                        execute({ command: 'push' }, 'Pushed changes')
                      }
                    >
                      Push
                    </MenuItem>
                    <MenuItem
                      disabled={!hasUpstream}
                      onClick={() =>
                        confirm(
                          'Sync Changes',
                          'Pull fast-forward changes, then push local commits to ' +
                            snapshot.upstream +
                            '.',
                          'Pull and push',
                          () => execute({ command: 'sync' }, 'Synchronised'),
                        )
                      }
                    >
                      Sync Changes
                    </MenuItem>
                  </MenuList>
                </MenuPopover>
              </Menu>
            </div>
          )}
          {dirty() && (
            <Button
              size="small"
              disabled={busy}
              onClick={() => run(saveOpenFiles, 'Save open files')}
            >
              {uiText('Save open project files')}
            </Button>
          )}
          {!!conflicts.length && changeGroup(conflicts, 'conflict')}
          {snapshot.merging && (
            <div className="git-tools">
              Merge in progress{' '}
              <Button
                size="small"
                disabled={busy}
                onClick={() =>
                  confirm(
                    'Abort merge?',
                    'This removes conflict resolutions and restores the pre-merge checkout.',
                    'Abort merge',
                    () =>
                      execute(
                        { command: 'abort-merge', merge: snapshot.merging },
                        'Merge aborted',
                      ),
                  )
                }
              >
                Abort merge
              </Button>
            </div>
          )}
          {!staged.length &&
          !working.length &&
          !conflicts.length &&
          !snapshot.merging &&
          !expanded &&
          !message ? (
            <div className="git-clean">
              ✓ Working tree clean{' '}
              {hasCommits && (
                <button className="git-link" onClick={() => setExpanded(true)}>
                  Commit options
                </button>
              )}
            </div>
          ) : (
            <>
              <Textarea
                className="project-git-commit-message"
                placeholder="Commit message · Ctrl+Enter"
                aria-label="Commit message"
                value={message}
                disabled={busy}
                onChange={(_, d) => setMessage(d.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (
                    (e.ctrlKey || e.metaKey) &&
                    e.key === 'Enter' &&
                    canCommit
                  ) {
                    e.preventDefault();
                    commit();
                  }
                }}
              />
              <div className="git-split">
                <Button
                  appearance="primary"
                  icon={<CheckmarkRegular />}
                  disabled={!canCommit}
                  onClick={() => commit()}
                >
                  {amending
                    ? 'Amend commit'
                    : snapshot.merging
                    ? 'Complete merge'
                    : 'Commit (' + staged.length + ')'}
                </Button>
                <Menu>
                  <MenuTrigger>
                    <Button
                      appearance="primary"
                      icon={<ChevronDownRegular />}
                      aria-label="Commit options"
                      disabled={busy}
                    />
                  </MenuTrigger>
                  <MenuPopover>
                    <MenuList>
                      <MenuItem
                        disabled={!canCommit || !hasUpstream}
                        onClick={() => commit('push')}
                      >
                        Commit and push
                      </MenuItem>
                      <MenuItem
                        disabled={!canCommit || !hasUpstream || dirty()}
                        onClick={() => commit('sync')}
                      >
                        Commit and sync
                      </MenuItem>
                      <MenuItem
                        disabled={
                          !message.trim() ||
                          !working.length ||
                          !!conflicts.length
                        }
                        onClick={() => commit('all')}
                      >
                        Commit all
                      </MenuItem>
                      <MenuItem
                        disabled={!hasCommits || !!snapshot.merging}
                        onClick={() => {
                          setAmend(!amending);
                          if (!amending && !message)
                            run(async () =>
                              setMessage(
                                (
                                  await projectGit(id, {
                                    command: 'review',
                                    id: snapshot.head,
                                  })
                                ).message,
                              ),
                            );
                        }}
                      >
                        {amending ? 'Cancel amend' : 'Amend last commit'}
                      </MenuItem>
                    </MenuList>
                  </MenuPopover>
                </Menu>
              </div>
            </>
          )}
          {!!staged.length && changeGroup(staged, 'index')}
          {!!working.length && changeGroup(working, 'working')}
          {hasCommits && (
            <details
              className="project-git-group git-history-section"
              open={localStorage.getItem('git.section.history') !== 'false'}
              onToggle={(e) =>
                localStorage.setItem(
                  'git.section.history',
                  String(e.currentTarget.open),
                )
              }
            >
              <summary>
                History{' '}
                <button
                  className="git-link"
                  title="Open history"
                  onClick={(e) => {
                    e.preventDefault();
                    show({ mode: 'history' });
                  }}
                >
                  Expand ↗
                </button>
              </summary>
              <div
                className="git-history-resize"
                style={{ height: historyHeight }}
                onPointerUp={(e) => {
                  const h = e.currentTarget.offsetHeight;
                  height(h);
                  localStorage.setItem('git.historyHeight', String(h));
                }}
              >
                <ProjectGitGraph
                  commits={graph}
                  snapshot={snapshot}
                  collapsible={false}
                  onSelect={(id) => show({ mode: 'history', id })}
                />
              </div>
            </details>
          )}
        </>
      ) : (
        !error && <p>Checking repository…</p>
      )}
      {notice &&
        createPortal(
          <div className="git-toast" role="status">
            {notice}
            {notice.startsWith('Committed ') &&
              hasUpstream &&
              !!snapshot?.ahead && (
                <Button
                  size="small"
                  onClick={() => execute({ command: 'push' }, 'Pushed changes')}
                >
                  Push
                </Button>
              )}
          </div>,
          document.body,
        )}
      {prompt && (
        <Dialog
          open
          onOpenChange={(_, d) => {
            if (!d.open) ask(undefined);
          }}
        >
          <DialogSurface>
            <DialogBody>
              <DialogTitle>{prompt.title}</DialogTitle>
              <DialogContent className="git-message">
                <span role="alert">{prompt.detail}</span>
              </DialogContent>
              <DialogActions>
                <Button onClick={() => ask(undefined)}>Cancel</Button>
                <Button
                  appearance="primary"
                  onClick={() => {
                    ask(undefined);
                    prompt.action();
                  }}
                >
                  {prompt.button}
                </Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      )}
      {snapshot &&
        target &&
        view &&
        createPortal(
          <section
            className="git-review"
            onKeyDown={(e) => e.stopPropagation()}
          >
            {(view.previous || progress) && (
              <div className="git-tools git-review-header">
                {view.previous && (
                  <Button size="small" onClick={() => show(view.previous)}>
                    ← Back
                  </Button>
                )}
                {progress}
              </div>
            )}
            {errorBox}
            {view.mode === 'stash' ||
            view.mode === 'worktrees' ||
            view.mode === 'publish' ? (
              <ProjectGitMaintenance
                key={view.mode}
                mode={view.mode}
                folder={id}
                snapshot={snapshot}
                busy={busy}
                close={close}
                run={run}
                apply={apply}
                hasUnsaved={dirty}
                refreshFiles={refreshOpenFiles}
                confirm={confirm}
              />
            ) : (
              <GitReview
                {...tools}
                view={view}
                key={view.mode + ':' + view.path}
              />
            )}
          </section>,
          target,
        )}
      {clone && (
        <Dialog
          open
          onOpenChange={(_, data) => !data.open && !busy && setClone(undefined)}
        >
          <DialogSurface>
            <DialogBody>
              <DialogTitle>{uiText('Clone Repository')}</DialogTitle>
              <DialogContent className="git-dialog-fields">
                <label>
                  {uiText('Repository URL or local path')}{' '}
                  <Input
                    value={clone.source}
                    onChange={(_, data) =>
                      setClone({ ...clone, source: data.value })
                    }
                  />
                </label>
                <label>
                  {uiText('Destination folder name')}{' '}
                  <Input
                    value={clone.name}
                    onChange={(_, data) =>
                      setClone({ ...clone, name: data.value })
                    }
                  />
                </label>
                {error && <p role="alert">{uiText(error)}</p>}
              </DialogContent>
              <DialogActions>
                <Button
                  appearance="primary"
                  disabled={busy || !clone.source.trim() || !clone.name.trim()}
                  onClick={() => {
                    void run(async () => {
                      const folder = await cloneProject(
                        getState,
                        clone.source,
                        clone.name.trim(),
                      );
                      if (folder && active.current) setClone(undefined);
                    });
                  }}
                >
                  {uiText('Choose parent folder and clone')}
                </Button>
                <Button disabled={busy} onClick={() => setClone(undefined)}>
                  {uiText('Cancel')}
                </Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      )}
    </section>
  );
}
