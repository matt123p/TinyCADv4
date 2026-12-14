import { uiText } from '../../i18n/uiText';
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  AddRegular,
  DismissRegular,
  FullScreenMaximizeRegular,
  FullScreenMinimizeRegular,
  SubtractRegular,
  ArrowClockwiseRegular,
  HistoryRegular,
} from '@fluentui/react-icons';
import { Button, Input, ToolbarButton } from '@fluentui/react-components';
import {
  projectGit,
  GitCommit,
  GitDiff,
  GitPair,
  GitDiffLine,
  GitConflict,
  GitRange,
} from '../../io/projectGit';
import { GitTools, Review, isAddition } from './gitTools';
import { GitFileStatus } from './GitFileStatus';
import SchematicReview from './SchematicReview';
import ProjectGitGraph from './ProjectGitGraph';

type Props = GitTools & { view: Review };
function useRead<T>(read: () => Promise<T>, deps: unknown[]) {
  const [state, set] = useState<{ data?: T; error?: string }>({});
  useEffect(() => {
    let live = true;
    set({});
    read().then(
      (data) => {
        if (live) set({ data });
      },
      (e) => {
        if (live) set({ error: String(e) });
      },
    );
    return () => {
      live = false;
    };
  }, deps);
  return {
    data: state.data,
    loading: state.error ? (
      <p role="alert">{state.error}</p>
    ) : (
      <p role="status">Loading…</p>
    ),
  };
}
function History(t: Props) {
  const { folder, view, snapshot: s, show } = t;
  const [limit, more] = useState(50);
  const [search, filter] = useState(''),
    [all, setAll] = useState(false);
  const command =
    view.mode === 'incoming' || view.mode === 'outgoing'
      ? view.mode
      : all
      ? 'branch-graph'
      : 'history';
  const { data, loading } = useRead<GitCommit[]>(
    () => projectGit(folder, { command, path: view.path, limit }),
    [folder, command, view.path, s.head, s.ahead, s.behind, limit],
  );
  const commits = data?.filter((c) =>
    [c.subject, c.author, c.id]
      .join(' ')
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  const id = commits?.find((c) => c.id === view.id)?.id || commits?.[0]?.id;
  return (
    <>
      <div className="git-tools">
        <Input
          placeholder={uiText('Search message, author or hash')}
          value={search}
          onChange={(_, d) => filter(d.value)}
        />
        {data?.length === limit && limit < 2000 && (
          <Button onClick={() => more(limit + 100)}>{uiText('Load older commits')}</Button>
        )}
        {!view.path && view.mode === 'history' && (
          <label>
            <input
              type="checkbox"
              checked={all}
              onChange={(e) => setAll(e.target.checked)}
            />{' '}
            {uiText('All local branches')}
          </label>
        )}
        {view.path && (
          <>
            <strong>{view.path}</strong>
            <Button
              onClick={() =>
                show({ mode: 'blame', path: view.path, previous: view })
              }
            >
              {uiText('Line history')}
            </Button>
          </>
        )}
        <Button
          onClick={() =>
            show({ mode: 'compare', id: id || s.head, previous: view })
          }
        >
          {uiText('Compare…')}
        </Button>
      </div>
      <div className="git-history-view">
        <div className="git-log">
          {!data ? (
            loading
          ) : !commits.length ? (
            uiText('No matching commits')
          ) : (
            <ProjectGitGraph
              snapshot={s}
              commits={commits}
              collapsible={false}
              selected={id}
              onSelect={(id) => show({ ...view, id })}
              detailed
            />
          )}
        </div>
        {id && <Revision {...t} id={id} key={id} />}
      </div>
    </>
  );
}
function Revision(t: Props & { id: string }) {
  const { id, view, folder, snapshot: s, execute, confirm } = t;
  const { data, loading } = useRead<GitRange>(
    () => projectGit(folder, { command: 'review', id, base: view.base }),
    [folder, id, view.base, s.head],
  );
  const [tag, setTag] = useState('');
  // File selection belongs to this revision. Keep the history view mounted,
  // including its search, scroll position and selected branch.
  const [selected, select] = useState<string>();
  const [previewToolbar, setPreviewToolbar] = useState<HTMLSpanElement>();
  const currentFile = React.useRef<HTMLButtonElement>(null);
  const [expanded, expand] = useState(false);
  const file = React.useMemo<Review>(
    () =>
      selected && data?.files.includes(selected)
        ? {
            mode: 'diff',
            path: selected,
            id: data.to,
            base: data.from || undefined,
          }
        : undefined,
    [data, selected],
  );
  React.useLayoutEffect(() => {
    if (!expanded)
      currentFile.current?.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
      });
  }, [file, expanded, !!t.panel]);
  if (!data) return loading;
  const { from, to, files, fileStatus, author, message, date } = data;
  const hash = to.slice(0, 9);
  const title = view.base
    ? from.slice(0, 9) + ' → ' + hash
    : hash + ' · ' + message.split('\n')[0];
  const restore = (path: string) => {
    // A deletion has content only on the earlier side of the comparison.
    const id = fileStatus[path].code === 'D' ? from : to;
    confirm(
      uiText('Restore this file?'),
      uiText('{{path}} will be restored from {{revision}} as a working change.', { path, revision: id.slice(0, 9) }),
      uiText('Restore'),
      () => execute({ command: 'restore-file', id, path }, uiText('Restored {{path}}', { path })),
    );
  };
  return (
    <div
      className="git-revision"
      data-preview={!!file}
      data-expanded={!!file && expanded}
    >
      <section className="git-commit-details">
        <div className="git-tools">
          <strong>
            {view.base ? from.slice(0, 9) + ' → ' : ''}
            {hash}
          </strong>
          <Button
            size="small"
            onClick={() =>
              navigator.clipboard
                .writeText(to)
                .then(() => t.notify(uiText('Copied commit hash')))
            }
          >
            {uiText('Copy hash')}
          </Button>
          {!view.base && (
            <Button
              size="small"
              disabled={t.busy || !!s.merging}
              onClick={() =>
                confirm(uiText('Revert commit?'), message, uiText('Revert'), () =>
                  execute(
                    { command: 'revert', id: to },
                    uiText('Created revert commit'),
                  ),
                )
              }
            >
              {uiText('Revert')}
            </Button>
          )}
        </div>
        {!view.base && (
          <>
            <p className="git-message">{message}</p>
            <small>
              {author} · {new Date(date).toLocaleString()}
            </small>
            <details className="git-tag-controls">
              <summary>{uiText('Create tag')}</summary>
              <div className="git-tools">
                <Input
                  size="small"
                  placeholder={uiText('Release tag')}
                  aria-label={uiText('Release tag')}
                  value={tag}
                  onChange={(_, d) => setTag(d.value)}
                />
                <Button
                  size="small"
                  disabled={!tag.trim() || t.busy}
                  onClick={() =>
                    execute(
                      { command: 'tag', name: tag.trim(), id: to },
                      uiText('Created tag'),
                      () => setTag(''),
                    )
                  }
                >
                  {uiText('Create tag')}
                </Button>
              </div>
            </details>
          </>
        )}
        <h4>
          {uiText('Changed files')} ({files.length})
        </h4>
        <div className="git-changed-files">
          {files.map((path) => (
            <div key={path} className="git-tools">
              <button
                type="button"
                className="git-link"
                ref={file?.path === path ? currentFile : undefined}
                title={
                  fileStatus[path].original
                    ? fileStatus[path].original + ' → ' + path
                    : path
                }
                aria-pressed={file?.path === path}
                onClick={() => select(path)}
              >
                {path}
              </button>
              <GitFileStatus code={fileStatus[path].code} />
              <Button
                size="small"
                disabled={t.busy}
                onClick={() => restore(path)}
              >
                {uiText('Restore')}
              </Button>
            </div>
          ))}
        </div>
      </section>
      {file && (
        <section
          className="git-inline-review"
          aria-label={uiText('Changes to {{path}}', { path: file.path })}
        >
          <header>
            <strong title={title}>{title}</strong>
            <select
              aria-label={uiText('Changed file')}
              value={file.path}
              onChange={(e) => select(e.target.value)}
            >
              {files.map((path) => (
                <option key={path}>{path}</option>
              ))}
            </select>
            <span ref={setPreviewToolbar} className="git-preview-tools" />
            <Button
              size="small"
              appearance="subtle"
              icon={
                expanded ? (
                  <FullScreenMinimizeRegular />
                ) : (
                  <FullScreenMaximizeRegular />
                )
              }
              title={expanded ? uiText('Show commit list') : uiText('Expand preview')}
              aria-label={expanded ? uiText('Show commit list') : uiText('Expand preview')}
              onClick={() => expand(!expanded)}
            />
            <Button
              size="small"
              appearance="subtle"
              icon={<DismissRegular />}
              title={uiText('Close preview')}
              aria-label={uiText('Close preview')}
              onClick={() => {
                select(undefined);
                expand(false);
              }}
            />
          </header>
          <div className="git-inline-content" key={file.path}>
            <FileView {...t} view={file} toolbar={previewToolbar} />
          </div>
        </section>
      )}
    </div>
  );
}
function CompareRefs(t: Props) {
  const { folder, view, snapshot: s, show } = t;
  const { data, loading } = useRead(
    () => projectGit(folder, { command: 'references' }),
    [s.head, s.remotes.join(), s.branches.length],
  );
  if (!data) return loading;
  const options = [{ ref: 'HEAD', name: 'HEAD' }, ...data];
  if (view.id && !options.some((r) => r.ref === view.id))
    options.push({ ref: view.id, name: view.id.slice(0, 10) });
  const base =
    view.base ||
    data.find((r) => r.name === s.upstream)?.ref ||
    data.find((r) => r.name !== s.branch)?.ref ||
    'HEAD';
  return (
    <>
      <div className="git-tools">
        {(['base', 'id'] as const).map((k) => (
          <label key={k}>
            {k === 'base' ? 'From ' : 'To '}
            <select
              value={k === 'base' ? base : view.id || 'HEAD'}
              onChange={(e) => show({ ...view, [k]: e.target.value })}
            >
              {options.map((r) => (
                <option key={r.ref} value={r.ref}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {s.upstream &&
        base === 'refs/remotes/' + s.upstream &&
        (view.id === 'HEAD' || !view.id) &&
        !!s.behind && (
          <Button
            disabled={t.busy || !!s.merging}
            onClick={() =>
              t.confirm(
                'Merge upstream?',
                s.upstream + ' → ' + s.branch,
                'Merge',
                () =>
                  t.execute(
                    {
                      command: 'merge-branch',
                      branch: s.upstream,
                      upstream: true,
                      into: s.branch,
                      resolve: true,
                    },
                    'Merged upstream',
                  ),
              )
            }
          >
            Merge {s.upstream} into {s.branch}
          </Button>
        )}
      <Revision
        {...t}
        key={JSON.stringify([base, view.id])}
        view={{ ...view, base }}
        id={view.id || 'HEAD'}
      />
    </>
  );
}
function Patch({ diff, t }: { diff: GitDiff; t: Props }) {
  const {
    view: { staged, path },
    execute,
    busy,
  } = t;
  const [lines, set] = useState<GitDiffLine[]>([]);
  const verb = staged ? 'Unstage' : 'Stage';
  if (!diff.hunks.length)
    return (
      <div className="git-patch">
        {(diff.text || 'No textual changes').split('\n').map((line, i) => (
          <div key={i} data-line={line[0]}>
            {line}
          </div>
        ))}
      </div>
    );
  return (
    <>
      <Button
        disabled={busy || !lines.length}
        onClick={() =>
          execute(
            {
              command: staged ? 'unstage-lines' : 'stage-lines',
              lines,
              path,
              token: diff.token,
            },
            verb + 'd selected lines',
            () => set([]),
          )
        }
      >
        {verb} selected lines ({lines.length})
      </Button>
      {diff.hunks.map((hunk, index) => {
        const [heading, ...rows] = hunk.trimEnd().split('\n');
        const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(heading);
        let old = Number(match[1]),
          next = Number(match[2]);
        return (
          <div key={index} className="git-patch">
            <div className="git-tools">
              <Button
                size="small"
                disabled={busy}
                onClick={() =>
                  execute(
                    {
                      command: staged ? 'unstage-hunk' : 'stage-hunk',
                      path,
                      hunk: index,
                      token: diff.token,
                    },
                    verb + 'd hunk',
                  )
                }
              >
                {verb} hunk
              </Button>
              {heading}
            </div>
            {rows.map((row, i) => {
              const type = row.startsWith('+')
                ? 'insert'
                : row.startsWith('-')
                ? 'delete'
                : undefined;
              const line = type === 'insert' ? next : old;
              if (!row.startsWith('\\')) {
                if (type !== 'insert') old++;
                if (type !== 'delete') next++;
              }
              const same = (l: GitDiffLine) =>
                l.type === type && l.line === line;
              return (
                <label data-line={row[0]} key={i}>
                  {type ? (
                    <input
                      type="checkbox"
                      checked={lines.some(same)}
                      onChange={(e) =>
                        set(
                          e.target.checked
                            ? [...lines, { type, line }]
                            : lines.filter((l) => !same(l)),
                        )
                      }
                    />
                  ) : (
                    <span />
                  )}
                  {row}
                </label>
              );
            })}
          </div>
        );
      })}
    </>
  );
}
function Conflict(t: Props & { conflict: GitConflict }) {
  const {
    conflict: c,
    view: { path },
    execute,
    confirm,
  } = t;
  const key = JSON.stringify([t.folder, path, c.token]);
  const [result, set] = useState(t.drafts.get(key) ?? c.result ?? '');
  function resolve(choice: 'ours' | 'theirs' | 'text') {
    const deletion =
      choice !== 'text' && !c.versions[choice === 'ours' ? 1 : 2];
    confirm(
      deletion ? 'Stage deletion?' : 'Replace working file and stage?',
      path,
      'Resolve',
      () =>
        execute(
          {
            command: 'resolve-conflict',
            path,
            token: c.token,
            ...(choice === 'text' ? { choice, text: result } : { choice }),
          },
          'Conflict resolved',
          () => {
            t.drafts.delete(key);
            t.show({ mode: 'history' });
          },
        ),
    );
  }
  return (
    <>
      <div className="git-tools">
        <Button disabled={t.busy} onClick={() => resolve('ours')}>
          {c.versions[1] ? 'Keep current' : 'Delete (current)'}
        </Button>
        <Button disabled={t.busy} onClick={() => resolve('theirs')}>
          {c.versions[2] ? 'Accept incoming' : 'Delete (incoming)'}
        </Button>
        <Button
          disabled={t.busy}
          onClick={() =>
            t.run(async () =>
              t.notify(
                'Saved ' +
                  (
                    await projectGit(t.folder, {
                      command: 'backup-conflict',
                      path,
                      token: c.token,
                    })
                  ).join(', '),
              ),
            )
          }
        >
          Save both copies
        </Button>
      </div>
      {c.editable ? (
        <>
          <div className="git-three">
            {['Base', 'Current', 'Incoming'].map((label, i) => (
              <div key={label}>
                <strong>{label}</strong>
                <pre>{c.versions[i]?.text ?? 'File absent'}</pre>
              </div>
            ))}
          </div>
          <label>
            Merged result
            <textarea
              className="git-result"
              value={result}
              onChange={(e) => {
                set(e.target.value);
                t.drafts.set(key, e.target.value);
              }}
            />
          </label>
          <Button
            appearance="primary"
            disabled={t.busy || /^(<<<<<<<|=======|>>>>>>>)/m.test(result)}
            onClick={() => resolve('text')}
          >
            Stage merged result
          </Button>
        </>
      ) : null}
    </>
  );
}
function NewFilePreview({ bytes }: { bytes: Uint8Array }) {
  if (!bytes.length) return <p>Empty file</p>;
  const encoding =
    bytes[0] === 255 && bytes[1] === 254
      ? 'utf-16le'
      : bytes[0] === 254 && bytes[1] === 255
      ? 'utf-16be'
      : 'utf-8';
  if (encoding === 'utf-8' && bytes.includes(0))
    return <p>Binary file · {bytes.length.toLocaleString()} bytes</p>;
  return (
    <pre className="git-patch">{new TextDecoder(encoding).decode(bytes)}</pre>
  );
}

function FileView(t: Props) {
  const {
    folder,
    view: { mode, path, id, base, staged },
    snapshot: s,
  } = t;
  const schematic = /\.(dsn|dzn)$/i.test(path);
  const conflict = mode === 'conflict';
  const change = s.changes.find((c) => c.path === path);
  const [reload, refresh] = useState(0);
  const { data, loading } = useRead(async () => {
    if (mode === 'blame')
      return { blame: await projectGit(folder, { command: 'blame', path }) };
    if (
      !id &&
      (!change ||
        (conflict
          ? !change.conflicted
          : change[staged ? 'index' : 'working'] === '.'))
    )
      return { gone: true };
    const resolved = conflict
      ? await projectGit(folder, { command: 'conflict', path })
      : undefined;
    const pair: GitPair =
      schematic || id || isAddition(change, staged)
        ? await projectGit(folder, {
            command: 'review-file',
            path,
            id,
            base,
            staged,
          })
        : undefined;
    if (!conflict && pair?.before === null && pair.after !== null)
      return { pair, added: true };
    const diff: GitDiff =
      conflict || schematic
        ? undefined
        : id
        ? { text: pair.text, hunks: [], token: id }
        : await projectGit(folder, { command: 'diff', path, staged });
    return { pair, diff, resolved };
  }, [
    folder,
    mode,
    path,
    id,
    base,
    staged,
    id ? undefined : s.stagedToken,
    id ? undefined : change?.working,
    id ? undefined : change?.conflicted,
    reload,
    id ? undefined : t.view,
  ]);
  if (!data) return loading;
  if (data.gone) return <p>There are no remaining changes in this view.</p>;
  if (data.blame !== undefined)
    return <pre className="git-patch">{data.blame}</pre>;
  const labels = conflict
    ? ['Current', 'Incoming']
    : id
    ? [base?.slice(0, 8) || 'Parent', id.slice(0, 8)]
    : staged
    ? ['HEAD', 'Staged']
    : ['Index', 'Saved file'];
  return (
    <>
      {!id &&
        t.toolbar &&
        createPortal(
          <>
            {!conflict && (
              <ToolbarButton
                icon={staged ? <SubtractRegular /> : <AddRegular />}
                disabled={t.busy}
                title={staged ? 'Unstage file' : 'Stage file'}
                onClick={() =>
                  t.execute({ command: staged ? 'unstage' : 'stage', path })
                }
              >
                {staged ? 'Unstage file' : 'Stage file'}
              </ToolbarButton>
            )}
            <ToolbarButton
              icon={<ArrowClockwiseRegular />}
              title="Reload"
              aria-label="Reload"
              onClick={() => refresh((n) => n + 1)}
            />
            {!data.added && !isAddition(change, true) && (
              <ToolbarButton
                icon={<HistoryRegular />}
                title="File history"
                aria-label="File history"
                onClick={() =>
                  t.show({ mode: 'history', path, previous: t.view })
                }
              />
            )}
          </>,
          t.toolbar,
        )}
      {!schematic && !id && (
        <div className="git-tools">
          <strong>{path}</strong>
          {data.added ? 'New file' : labels.join(' → ')}
        </div>
      )}
      {data.resolved && (
        <Conflict {...t} conflict={data.resolved} key={data.resolved.token} />
      )}
      {data.added && (!schematic || !data.pair.after.length) ? (
        <NewFilePreview bytes={data.pair.after} />
      ) : (
        data.pair &&
        schematic && (
          <SchematicReview
            pair={data.pair}
            labels={labels}
            preview={data.added}
            inline={!!id}
            toolbar={t.toolbar}
            panel={t.panel}
          />
        )
      )}
      {data.diff && <Patch t={t} diff={data.diff} key={data.diff.token} />}
    </>
  );
}
function Settings(t: Props) {
  const { snapshot: s, execute, confirm, folder, busy } = t;
  const [name, setName] = useState(''),
    [url, setUrl] = useState(''),
    [remote, setRemote] = useState(s.remotes[0] || '');
  const { data } = useRead(
    () => projectGit(folder, { command: 'references' }),
    [s, t.busy],
  );
  const remotes = useRead(
    () => projectGit(folder, { command: 'remote-list' }),
    [s, t.busy],
  );
  const editing = s.remotes.includes(name);
  const [interval, setIntervalValue] = useState(
    () => localStorage.getItem('git.fetch:' + folder) || '0',
  );
  return (
    <section className="git-settings">
      <h3>Remotes</h3>
      {s.remotes.map((r) => (
        <div className="git-tools" key={r}>
          <strong>{r}</strong>
          <small>{remotes.data?.find((item) => item.name === r)?.url}</small>
          <Button
            disabled={busy}
            onClick={() => {
              setName(r);
              setUrl('');
            }}
          >
            Change URL
          </Button>
          <Button
            disabled={busy}
            onClick={() =>
              confirm(
                'Remove remote?',
                r + ' and its local tracking references will be removed.',
                'Remove',
                () =>
                  execute(
                    { command: 'remote-remove', remote: r },
                    'Remote removed',
                  ),
              )
            }
          >
            Remove
          </Button>
        </div>
      ))}
      <form
        className="git-tools"
        onSubmit={(e) => {
          e.preventDefault();
          const save = () =>
            execute(
              {
                command: editing ? 'remote-edit' : 'remote-add',
                remote: name,
                url: url.trim(),
              },
              'Remote saved',
              () => {
                setRemote(name);
                setName('');
                setUrl('');
              },
            );
          if (editing)
            confirm(
              'Change repository URL?',
              name + ' → ' + url,
              'Change URL',
              save,
            );
          else save();
        }}
      >
        <Input
          placeholder="Remote name"
          value={name}
          onChange={(_, d) => setName(d.value)}
        />
        <Input
          placeholder="Repository URL or path"
          value={url}
          onChange={(_, d) => setUrl(d.value)}
        />
        <Button type="submit" disabled={!name || !url || busy}>
          {editing ? 'Change URL' : 'Add remote'}
        </Button>
      </form>
      <label>
        Background fetch{' '}
        <select
          value={interval}
          onChange={(e) => {
            localStorage.setItem('git.fetch:' + folder, e.target.value);
            setIntervalValue(e.target.value);
            window.dispatchEvent(new Event('git-fetch-setting'));
          }}
        >
          <option value="0">Off</option>
          {[5, 15, 30, 60].map((n) => (
            <option key={n} value={n}>
              Every {n} minutes
            </option>
          ))}
        </select>
      </label>
      <h3>Release tags</h3>
      <p>
        Create a tag on a commit in{' '}
        <button
          className="git-link"
          onClick={() => t.show({ mode: 'history' })}
        >
          Git history
        </button>
        .
      </p>
      {!!s.remotes.length && (
        <label>
          Publish to{' '}
          <select value={remote} onChange={(e) => setRemote(e.target.value)}>
            {s.remotes.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
      )}
      {data
        ?.filter((r) => r.ref.startsWith('refs/tags/'))
        .map((r) => {
          const name = r.ref.slice(10);
          return (
            <div key={name} className="git-tools">
              <strong>{name}</strong>
              <Button
                disabled={busy || !s.remotes.includes(remote)}
                onClick={() =>
                  confirm(
                    'Publish tag?',
                    name + ' → ' + remote,
                    'Push tag',
                    () =>
                      execute(
                        { command: 'push-tag', name, remote },
                        'Tag published',
                      ),
                  )
                }
              >
                Push tag
              </Button>
              <Button
                disabled={busy}
                onClick={() =>
                  confirm('Delete local tag?', name, 'Delete', () =>
                    execute({ command: 'delete-tag', name }, 'Tag deleted'),
                  )
                }
              >
                Delete local tag
              </Button>
            </div>
          );
        })}
    </section>
  );
}
export default function GitReview(t: Props) {
  const { view } = t;
  if (view.mode === 'settings') return <Settings {...t} />;
  if (view.mode === 'compare') return <CompareRefs {...t} />;
  if (['diff', 'conflict', 'blame'].includes(view.mode))
    return <FileView {...t} />;
  return <History {...t} />;
}
