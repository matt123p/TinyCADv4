import React, { useEffect, useState } from 'react';
import { projectRequest } from '../../io/projects';
import type { ProjectStorageResult } from '../../io/projectStorage';
import { uiText } from '../../i18n/uiText';

export function ProjectMemoryView({ project, remove }: {
  project: string;
  remove(id?: number): Promise<void>;
}) {
  const [offsets, setOffsets] = useState([0]);
  const [page, setPage] = useState<ProjectStorageResult['chat-recall']>();
  const [failed, setFailed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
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
  const deleteMemory = async (id?: number) => {
    if (id === undefined && !window.confirm(uiText('Delete all saved memories for this project?'))) return;
    setDeleting(true);
    setDeleteFailed(false);
    try {
      await remove(id);
    } catch {
      setDeleteFailed(true);
    } finally {
      setDeleting(false);
    }
  };
  return (
    <section className="chat-transcript" aria-label={uiText('Project memory')} aria-busy={deleting || (!page && !failed)}>
      {failed ? <p role="status">{uiText('Could not load project memory.')}</p>
        : page?.memories.length ? (
          <>
            <div className="chat-history-actions">
              <button type="button" disabled={deleting} onClick={() => void deleteMemory()}>
                {uiText('Delete all memories')}
              </button>
            </div>
            <ul className="chat-project-memories">
              {page.memories.map(({ id, note }) => (
                <li key={id}>
                  <span>{note}</span>
                  <button type="button" disabled={deleting} onClick={() => void deleteMemory(id)}>
                    {uiText('Delete memory')}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : page && <p>{uiText('No project memories yet.')}</p>}
      {deleteFailed && <p role="alert">{uiText('Could not update project memory.')}</p>}
      {(offset > 0 || page?.nextOffset !== undefined) && (
        <div className="chat-history-actions">
          {offset > 0 && (
            <button type="button" disabled={deleting} onClick={() => setOffsets((previous) => previous.slice(0, -1))}>
              {uiText('Back')}
            </button>
          )}
          {page?.nextOffset !== undefined && (
            <button type="button" disabled={deleting} onClick={() => setOffsets([...offsets, page.nextOffset])}>
              {uiText('Next')}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
