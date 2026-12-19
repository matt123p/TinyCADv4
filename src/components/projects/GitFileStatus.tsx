import React from 'react';
import { uiText } from '../../i18n/uiText';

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

export function GitFileStatus({ code }: { code: string }) {
  return (
    <span
      className="project-git-file-code"
      title={changed(code)}
      data-change={code}
    >
      {code === 'U' ? 'Resolve' : code === '?' ? 'U' : code}
    </span>
  );
}
