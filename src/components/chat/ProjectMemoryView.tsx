import React, { useEffect, useState } from 'react';
import { projectRequest } from '../../io/projects';
import type { ProjectStorageResult } from '../../io/projectStorage';
import { uiText } from '../../i18n/uiText';

export function ProjectMemoryView({ project }: { project: string }) {
  const [offsets, setOffsets] = useState([0]);
  const [page, setPage] = useState<ProjectStorageResult['chat-recall']>();
  const [failed, setFailed] = useState(false);
  const offset = offsets.at(-1);
  useEffect(() => {
    let active = true;
    setPage(undefined);
    setFailed(false);
    void projectRequest({ operation: 'chat-recall', project, offset })
      .then((result) => {
        if (active) setPage(result);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => { active = false; };
  }, [offset, project]);
  return (
    <section className="chat-transcript" aria-label={uiText('Project memory')} aria-busy={!page && !failed}>
      {failed ? <p role="status">{uiText('Could not load project memory.')}</p>
        : page?.memories.length ? (
          <ul className="chat-project-memories">
            {page.memories.map(({ id, note }) => <li key={id}>{note}</li>)}
          </ul>
        ) : page && <p>{uiText('No project memories yet.')}</p>}
      {(offset > 0 || page?.nextOffset !== undefined) && (
        <div className="chat-history-actions">
          {offset > 0 && (
            <button type="button" onClick={() => setOffsets((previous) => previous.slice(0, -1))}>
              {uiText('Back')}
            </button>
          )}
          {page?.nextOffset !== undefined && (
            <button type="button" onClick={() => setOffsets([...offsets, page.nextOffset])}>
              {uiText('Next')}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
