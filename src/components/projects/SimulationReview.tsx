import { uiText } from '../../i18n/uiText';
import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Checkbox,
  TableCellLayout,
  TableColumnDefinition,
} from '@fluentui/react-components';
import { PersistentDataGrid } from '../controls/PersistentDataGrid';
import { Setting } from './simulationDifferences';

function status(row: Setting) {
  return row.before === undefined
    ? uiText('Added')
    : row.after === undefined
    ? uiText('Removed')
    : row.before === row.after
    ? uiText('Unchanged')
    : uiText('Modified');
}
function column(
  title: string,
  get: (s: Setting) => string,
): TableColumnDefinition<Setting> {
  return {
    columnId: title,
    renderHeaderCell: () => uiText(title),
    compare: (a, b) => get(a).localeCompare(get(b)),
    renderCell: (r) => (
      <TableCellLayout truncate title={get(r)}>
        {get(r)}
      </TableCellLayout>
    ),
  };
}
export default function SimulationReview({
  rows,
  labels,
  preview,
  panel,
}: {
  rows: Setting[];
  labels: string[];
  preview?: boolean;
  panel?: HTMLElement;
}) {
  const [all, setAll] = useState(false);
  const [selected, select] = useState<string>();
  const refs = useRef(new Map<string, HTMLTableRowElement>());
  const changes = useMemo(
    () => rows.filter((r) => r.before !== r.after),
    [rows],
  );
  const columns = useMemo(
    () => [
      column('Change', status),
      column('Section', (r) => r.group),
      column('Setting', (r) => r.field),
      column(labels[0], (r) => r.before ?? '—'),
      column(labels[1], (r) => r.after ?? '—'),
    ],
    [labels[0], labels[1]],
  );
  const visible = preview || all ? rows : changes;
  const groups = new Map<string, Setting[]>();
  for (const row of visible) {
    if (!groups.has(row.group)) groups.set(row.group, []);
    groups.get(row.group).push(row);
  }
  const runs = changes.filter((r) => r.result).length;
  return (
    <>
      <section className="git-simulation" aria-label={uiText('Simulation setup')}>
        <div className="git-tools">
          <strong>{uiText('Simulation setup')}</strong>
          {!preview && (
            <Checkbox
              checked={all}
              label={uiText('Show unchanged settings')}
              onChange={(_, d) => setAll(!!d.checked)}
            />
          )}
        </div>
        {!visible.length ? (
          <p>{uiText('No simulation settings or saved run summaries changed.')}</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>{uiText('Setting')}</th>
                {!preview && <th>{labels[0]}</th>}
                <th>{preview ? uiText('Value') : labels[1]}</th>
              </tr>
            </thead>
            {[...groups].map(([group, items]) => (
              <tbody key={group}>
                <tr>
                  <th colSpan={preview ? 2 : 3} scope="rowgroup">
                    {group}
                  </th>
                </tr>
                {items.map((row) => (
                  <tr
                    key={row.id}
                    ref={(el) => {
                      if (el) refs.current.set(row.id, el);
                      else refs.current.delete(row.id);
                    }}
                    data-change={preview ? undefined : status(row)}
                    data-selected={selected === row.id}
                    onClick={() => select(row.id)}
                  >
                    <th scope="row">{row.field}</th>
                    {!preview && <td>{row.before ?? '—'}</td>}
                    <td>{row.after ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        )}
      </section>
      {!preview &&
        panel &&
        createPortal(
          <div className="git-summary">
            <div className="git-change-caption">
              <strong>{uiText('{{count}} setup changes', { count: changes.length - runs })}</strong>
              <span>{uiText('{{count}} saved run changes', { count: runs })}</span>
              <small>{uiText('Run summaries only. Waveforms are excluded.')}</small>
            </div>
            <PersistentDataGrid
              stateKey="git-simulation-changes"
              columns={columns}
              items={changes}
              focusedRowId={selected}
              onRowClick={(row) => {
                select(row.id);
                refs.current.get(row.id)?.scrollIntoView({ block: 'center' });
              }}
            />
          </div>,
          panel,
        )}
    </>
  );
}
