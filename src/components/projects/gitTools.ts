import { uiText } from '../../i18n/uiText';
import type {
  GitChange,
  GitRequest,
  GitSnapshot,
  GitResult,
} from '../../io/projectGit';

export function isAddition(file?: GitChange, staged = false) {
  return (
    !!file &&
    !file.conflicted &&
    (staged ? file.index === 'A' : file.working === '?' || file.working === 'A')
  );
}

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
  added?: boolean;
  id?: string;
  base?: string;
  previous?: Review;
};
export type GitCommand = Extract<GitRequest, { command: keyof GitResult }>;
export type GitTools = {
  drafts: Map<string, string>;
  toolbar?: HTMLElement;
  panel?: HTMLElement;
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
  if (view.mode === 'history' && view.path)
    return view.path.split('/').pop() + ' · History';
  if (view.mode === 'diff' || view.mode === 'conflict' || view.mode === 'blame')
    return (
      (view.path?.split('/').pop() || '') +
      ' · ' +
      (view.mode === 'conflict'
        ? 'Resolve'
        : view.mode === 'blame'
        ? 'Line history'
        : view.added
        ? 'New file'
        : view.staged
        ? 'Staged'
        : 'Changes')
    );
  return {
    history: uiText('Git history'),
    incoming: 'Incoming commits',
    outgoing: 'Outgoing commits',
    compare: 'Compare revisions',
    settings: 'Repository',
    stash: 'Stashes',
    worktrees: 'Worktrees',
    publish: 'Publish branch',
  }[view.mode];
}
