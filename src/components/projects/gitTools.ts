import type { GitRequest, GitSnapshot, GitResult } from '../../io/projectGit';

export type Review = {
  mode:
    | 'history'
    | 'incoming'
    | 'outgoing'
    | 'diff'
    | 'blame'
    | 'conflict'
    | 'compare'
    | 'settings'
    | 'stash'
    | 'worktrees'
    | 'publish';
  path?: string;
  staged?: boolean;
  id?: string;
  base?: string;
  previous?: Review;
};
export type GitCommand = Extract<GitRequest, { command: keyof GitResult }>;
export type GitTools = {
  drafts: Map<string, string>;
  folder: string;
  snapshot: GitSnapshot;
  busy: boolean;
  show(view: Review): void;
  run(operation: () => Promise<void>, activity?: string): void;
  execute(
    request: GitCommand,
    success?: string,
    done?: (s: GitSnapshot) => void,
  ): void;
  confirm(
    title: string,
    detail: string,
    button: string,
    action: () => void,
  ): void;
  notify(message: string): void;
};
export function reviewTitle(view: Review) {
  if (view.mode === 'diff' || view.mode === 'conflict' || view.mode === 'blame')
    return (
      (view.path?.split('/').pop() || '') +
      ' · ' +
      (view.mode === 'conflict'
        ? 'Resolve'
        : view.mode === 'blame'
        ? 'Line history'
        : view.staged
        ? 'Staged'
        : 'Changes')
    );
  return {
    history: 'Git history',
    incoming: 'Incoming commits',
    outgoing: 'Outgoing commits',
    compare: 'Compare revisions',
    settings: 'Repository',
    stash: 'Stashes',
    worktrees: 'Worktrees',
    publish: 'Publish branch',
  }[view.mode];
}
