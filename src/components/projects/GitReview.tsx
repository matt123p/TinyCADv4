import React, { useState, useEffect } from 'react';
import { Button, Input } from '@fluentui/react-components';
import {
  projectGit,
  GitCommit,
  GitDiff,
  GitPair,
  GitDiffLine,
  GitConflict,
  GitRange,
} from '../../io/projectGit';
import { GitTools, Review } from './gitTools';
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
          placeholder="Search message, author or hash"
          value={search}
          onChange={(_, d) => filter(d.value)}
        />
        {data?.length === limit && limit < 2000 && (
          <Button onClick={() => more(limit + 100)}>Load older commits</Button>
        )}
        {!view.path && view.mode === 'history' && (
          <label>
            <input
              type="checkbox"
              checked={all}
              onChange={(e) => setAll(e.target.checked)}
            />{' '}
            All local branches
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
              Line history
            </Button>
          </>
        )}
        <Button
          onClick={() =>
            show({ mode: 'compare', id: id || s.head, previous: view })
          }
        >
          Compare…
        </Button>
      </div>
      <div className="git-history-view">
        <div className="git-log">
          {!data ? (
            loading
          ) : !commits.length ? (
            'No matching commits'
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
  const { id, view, folder, snapshot: s, execute, confirm, show } = t;
  const { data, loading } = useRead<GitRange>(
    () => projectGit(folder, { command: 'review', id, base: view.base }),
    [folder, id, view.base, s.head],
  );
  const [tag, setTag] = useState('');
  if (!data) return loading;
  const { from, to, files, author, message, date } = data;
  return (
    <section className="git-revision">
      <div className="git-tools">
        <strong>
          {view.base ? from.slice(0, 9) + ' → ' : ''}
          {to.slice(0, 9)}
        </strong>
        <Button
          size="small"
          onClick={() =>
            navigator.clipboard
              .writeText(to)
              .then(() => t.notify('Copied commit hash'))
          }
        >
          Copy hash
        </Button>
        {!view.base && (
          <>
            <Button
              size="small"
              disabled={t.busy || !!s.merging}
              onClick={() =>
                confirm('Revert commit?', message, 'Revert', () =>
                  execute(
                    { command: 'revert', id: to },
                    'Created revert commit',
                  ),
                )
              }
            >
              Revert
            </Button>
            <input
              placeholder="Release tag"
              aria-label="Release tag"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
            />
            <Button
              size="small"
              disabled={!tag.trim() || t.busy}
              onClick={() =>
                execute(
                  { command: 'tag', name: tag.trim(), id: to },
                  'Created tag',
                  () => setTag(''),
                )
              }
            >
              Create tag
            </Button>
          </>
        )}
      </div>
      {!view.base && (
        <>
          <p className="git-message">{message}</p>
          <small>
            {author} · {new Date(date).toLocaleString()}
          </small>
        </>
      )}
      <h4>{files.length} changed files</h4>
      {files.map((path) => (
        <div key={path} className="git-tools">
          <button
            className="git-link"
            onClick={() =>
              show({
                mode: 'diff',
                id: to,
                base: from || undefined,
                path,
                previous: { ...view, id },
              })
            }
          >
            {path}
          </button>
          <Button
            size="small"
            disabled={t.busy}
            onClick={() =>
              confirm(
                'Restore this file?',
                path +
                  ' will be restored from ' +
                  to.slice(0, 9) +
                  ' as a working change.',
                'Restore',
                () =>
                  execute(
                    { command: 'restore-file', id: to, path },
                    'Restored ' + path,
                  ),
              )
            }
          >
            Restore
          </Button>
        </div>
      ))}
    </section>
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
      <Revision {...t} view={{ ...view, base }} id={view.id || 'HEAD'} />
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
function FileView(t: Props) {
  const {
    folder,
    view: { mode, path, id, base, staged },
    snapshot: s,
  } = t;
  const schematic = /\.(dsn|dzn)$/i.test(path);
  const conflict = mode === 'conflict';
  const change = s.changes.find((c) => c.path === path);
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
      schematic || id
        ? await projectGit(folder, {
            command: 'review-file',
            path,
            id,
            base,
            staged,
          })
        : undefined;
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
    s.stagedToken,
    change?.working,
    change?.conflicted,
    t.view,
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
      <div className="git-tools">
        <strong>{path}</strong>
        {labels.join(' → ')}
        {!conflict && !id && (
          <Button
            disabled={t.busy}
            onClick={() =>
              t.execute({ command: staged ? 'unstage' : 'stage', path })
            }
          >
            {staged ? 'Unstage file' : 'Stage file'}
          </Button>
        )}
        <Button onClick={() => t.show({ ...t.view })}>Reload</Button>
        <Button onClick={() => t.show({ mode: 'history', path })}>
          File history
        </Button>
      </div>
      {data.resolved && (
        <Conflict {...t} conflict={data.resolved} key={data.resolved.token} />
      )}
      {data.pair && schematic && (
        <SchematicReview pair={data.pair} labels={labels} />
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
