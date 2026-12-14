import React, { useState, useEffect } from 'react';
import {
  Button,
  Input,
  Menu,
  MenuTrigger,
  MenuPopover,
  MenuList,
  MenuItem,
  Popover,
  PopoverSurface,
  PopoverTrigger,
} from '@fluentui/react-components';
import {
  BranchForkRegular,
  MoreHorizontalRegular,
} from '@fluentui/react-icons';
import { projectGit } from '../../io/projectGit';
import type { GitTools } from './gitTools';

export default function ProjectGitBranches(t: GitTools) {
  const { snapshot: s, busy, execute, confirm, show } = t;
  const [open, toggle] = useState(false),
    [query, search] = useState(''),
    [rename, edit] = useState(''),
    [checkout, switchTo] = useState(true);
  const [start, setStart] = useState('');
  const [remote, setRemote] = useState<string[]>([]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    projectGit(t.folder, { command: 'references' }).then(
      (refs) => {
        if (live)
          setRemote(
            refs
              .filter((r) => r.ref.startsWith('refs/remotes/'))
              .map((r) => r.ref.slice(13)),
          );
      },
      (e) => t.notify(String(e)),
    );
    return () => {
      live = false;
    };
  }, [open, t.folder, s.head]);
  function close() {
    toggle(false);
    setStart('');
    search('');
    edit('');
  }
  function select(branch: string) {
    close();
    if (branch !== s.branch)
      execute({ command: 'switch-branch', branch }, 'Switched to ' + branch);
  }
  function action() {
    const name = query.trim();
    if (!name) return;
    if (rename)
      execute(
        { command: 'rename-branch', branch: rename, name },
        'Renamed branch to ' + name,
      );
    else if (s.branches.some((b) => b.name === name)) select(name);
    else
      execute(
        { command: 'create-branch', branch: name, checkout, start },
        (checkout ? 'Switched to ' : 'Created ') + name,
      );
    close();
  }
  const match = (v: string) => v.toLowerCase().includes(query.toLowerCase());
  return (
    <Popover
      open={open}
      onOpenChange={(_, d) => (d.open ? toggle(true) : close())}
      positioning="below-start"
    >
      <PopoverTrigger disableButtonEnhancement>
        <Button
          className="project-current-branch"
          appearance="subtle"
          icon={<BranchForkRegular />}
          aria-label={'Current branch ' + s.branch}
          title="Switch or create a branch"
          disabled={busy || !!s.merging}
        >
          <span>{s.branch} ▾</span>
        </Button>
      </PopoverTrigger>
      <PopoverSurface className="git-branches">
        {start && (
          <p>
            Create from <strong>{start.slice(11)}</strong>
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            action();
          }}
        >
          <Input
            autoFocus
            aria-label="Branch name"
            value={query}
            placeholder={
              rename ? 'Rename ' + rename : 'Find or create a branch'
            }
            onChange={(_, d) => search(d.value)}
          />
          {query.trim() && (
            <div className="git-tools">
              <Button
                size="small"
                type="submit"
                disabled={s.head === '(initial)'}
              >
                {rename
                  ? 'Rename branch'
                  : s.branches.some((b) => b.name === query.trim())
                  ? 'Switch branch'
                  : 'Create branch'}
              </Button>
              {!rename && !s.branches.some((b) => b.name === query.trim()) && (
                <label>
                  <input
                    type="checkbox"
                    checked={checkout}
                    onChange={(e) => switchTo(e.target.checked)}
                  />{' '}
                  Switch now
                </label>
              )}
              {rename && (
                <button
                  type="button"
                  onClick={() => {
                    edit('');
                    search('');
                  }}
                >
                  Cancel
                </button>
              )}
            </div>
          )}
        </form>
        {!rename && (
          <>
            <h4>Local branches</h4>
            {s.branches
              .filter((b) => match(b.name))
              .map(({ name }) => (
                <div key={name} className="git-tools">
                  <button className="git-link" onClick={() => select(name)}>
                    {s.branch === name ? '✓ ' : ''}
                    {name}
                  </button>
                  <Menu>
                    <MenuTrigger>
                      <Button
                        size="small"
                        appearance="subtle"
                        aria-label={'Manage ' + name}
                        icon={<MoreHorizontalRegular />}
                      />
                    </MenuTrigger>
                    <MenuPopover>
                      <MenuList>
                        <MenuItem
                          disabled={name === s.branch}
                          onClick={() => {
                            close();
                            confirm(
                              'Merge branches?',
                              name + ' → ' + s.branch,
                              'Merge',
                              () =>
                                execute(
                                  {
                                    command: 'merge-branch',
                                    branch: name,
                                    into: s.branch,
                                    resolve: true,
                                  },
                                  'Merge complete',
                                ),
                            );
                          }}
                        >
                          Merge into {s.branch}
                        </MenuItem>
                        <MenuItem
                          onClick={() => {
                            close();
                            show({
                              mode: 'compare',
                              base: 'HEAD',
                              id: 'refs/heads/' + name,
                            });
                          }}
                        >
                          Compare with current
                        </MenuItem>
                        <MenuItem
                          onClick={() => {
                            edit(name);
                            search(name);
                          }}
                        >
                          Rename
                        </MenuItem>
                        <MenuItem
                          onClick={() => {
                            setStart('refs/heads/' + name);
                            search('');
                            switchTo(true);
                          }}
                        >
                          Create branch from here…
                        </MenuItem>
                        <MenuItem
                          onClick={() => navigator.clipboard.writeText(name)}
                        >
                          Copy branch name
                        </MenuItem>
                        <MenuItem
                          disabled={name === s.branch}
                          onClick={() => {
                            close();
                            confirm(
                              'Delete local branch?',
                              name,
                              'Delete',
                              () =>
                                execute(
                                  { command: 'delete-branch', branch: name },
                                  'Deleted ' + name,
                                ),
                            );
                          }}
                        >
                          Delete
                        </MenuItem>
                      </MenuList>
                    </MenuPopover>
                  </Menu>
                </div>
              ))}
            {!!remote.length && <h4>Remote branches</h4>}
            {remote.filter(match).map((name) => (
              <button
                className="git-link"
                key={name}
                onClick={() => {
                  const branch = name.slice(name.indexOf('/') + 1);
                  const local = s.branches.find((b) => b.upstream === name);
                  if (local) return select(local.name);
                  close();
                  execute(
                    {
                      command: 'track-branch',
                      ref: 'refs/remotes/' + name,
                      branch,
                    },
                    'Tracking ' + name,
                  );
                }}
              >
                {name}
              </button>
            ))}
            <Button
              onClick={() => {
                close();
                show({ mode: 'compare' });
              }}
            >
              Compare branches…
            </Button>
          </>
        )}
      </PopoverSurface>
    </Popover>
  );
}
