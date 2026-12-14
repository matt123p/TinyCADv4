import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  TableColumnDefinition,
  TableCellLayout,
} from '@fluentui/react-components';
import { PersistentDataGrid } from '../controls/PersistentDataGrid';
import { SheetTabStrip, SheetTabLabel } from '../toolbar/sheetTabStrip';
import { ReviewDrawingViewport } from './ReviewDrawingViewport';
import type { Difference } from './drawingDifferences';
import { decodeDrawing } from '../../io/dsnCodec';
import type { GitPair } from '../../io/projectGit';
import type { dsnDrawing, dsnSheet } from '../../model/dsnDrawing';
import type { DocItem } from '../../model/dsnItem';
import { reviewSheets, simulationRows } from './simulationDifferences';
import SimulationReview from './SimulationReview';
import { TDrawing } from '../svg/Drawing';
import { center, sheetDifferences, netDifferences } from './drawingDifferences';

const colors = {
  added: '#00875b',
  removed: '#d53345',
  modified: '#bd7000',
  moved: '#266ccc',
};
function layer(sheet: dsnSheet, items: DocItem[], kind: string, opacity = 1) {
  if (!items.length) return null;
  return (
    <g key={kind} className={'git-ink ' + kind} opacity={opacity}>
      <TDrawing
        dx={0}
        dy={0}
        dr={0}
        part={0}
        show_power={false}
        editLibrary={false}
        heterogeneous={false}
        scale_x={1}
        scale_y={1}
        parent={null}
        items={items}
        selection={[]}
        selected_handle={-1}
        options={sheet.options}
        hover={false}
        hover_obj={null}
        selected={false}
        add={null}
        sheetName={sheet.name}
      />
    </g>
  );
}

type Hosts = { toolbar?: HTMLElement; panel?: HTMLElement; inline?: boolean };
type ChangeRow = Difference & { id: number };
const columns: TableColumnDefinition<ChangeRow>[] = [
  {
    columnId: 'kind',
    compare: (a, b) => a.kind.localeCompare(b.kind),
    renderHeaderCell: () => 'Change',
    renderCell: (row) => (
      <TableCellLayout>
        <span style={{ color: colors[row.kind] }}>{row.kind}</span>
      </TableCellLayout>
    ),
  },
  {
    columnId: 'category',
    compare: (a, b) => a.category.localeCompare(b.category),
    renderHeaderCell: () => 'Category',
    renderCell: (row) => <TableCellLayout>{row.category}</TableCellLayout>,
  },
  {
    columnId: 'title',
    compare: (a, b) =>
      a.title.localeCompare(b.title, undefined, { numeric: true }),
    renderHeaderCell: () => 'Details',
    renderCell: (row) => (
      <TableCellLayout truncate title={row.title}>
        {row.title}
      </TableCellLayout>
    ),
  },
];
function Compare({
  inline,
  toolbar,
  panel,
  a,
  b,
  labels,
  preview,
}: Hosts & {
  preview?: boolean;
  a?: dsnDrawing;
  b?: dsnDrawing;
  labels: string[];
}) {
  const sheets = useMemo(
    () =>
      reviewSheets(a, b).map(({ left, right }) => {
        const simulation = (right ?? left).kind === 'simulation';
        const rows = simulation ? simulationRows(left, right, a, b) : [];
        const edits =
          preview || simulation ? [] : sheetDifferences(left, right);
        const changed = simulation
          ? rows.some((row) => row.before !== row.after)
          : edits.length > 0;
        return { left, right, simulation, rows, edits, changed };
      }),
    [a, b, preview],
  );
  const [index, setIndex] = useState(() =>
      preview
        ? 0
        : Math.max(
            0,
            sheets.findIndex((s) => s.changed),
          ),
    ),
    [active, setActive] = useState(-1);
  const { left, right, simulation, rows, edits } = sheets[index];
  const [focus, setFocus] = useState<{ x: number; y: number }>();
  const nets = useMemo(() => {
    try {
      if (preview) return [];
      return netDifferences(a, b);
    } catch {
      return null;
    }
  }, [a, b, preview]);
  const changes = useMemo(
    () =>
      (preview || simulation ? [] : [...edits, ...(nets || [])]).map(
        (change, id) => ({ ...change, id }),
      ),
    [edits, nets, preview, simulation],
  );
  const w = Math.max(
    left?.details.page_size[0] || 0,
    right?.details.page_size[0] || 0,
    100,
  );
  const h = Math.max(
    left?.details.page_size[1] || 0,
    right?.details.page_size[1] || 0,
    100,
  );
  function select(i: number) {
    const n = (i + changes.length) % changes.length;
    setActive(n);
    const point = center(changes[n].after || changes[n].before);
    setFocus(point && { x: point[0], y: point[1] });
  }
  function drawing(sheet: dsnSheet, side: 'before' | 'after', split = false) {
    if (!sheet) return null;
    if (preview) return layer(sheet, sheet.items, 'base');
    const sets = new Map<string, DocItem[]>(),
      seen = new Set<DocItem>();
    changes.forEach((c, i) => {
      const item = c[side];
      if (!item) return;
      const kind = side === 'before' && !split ? 'removed' : c.kind;
      if (!sets.has(kind)) sets.set(kind, []);
      sets.get(kind).push(item);
      seen.add(item);
    });
    return (
      <g>
        {(split || side === 'after') &&
          layer(
            sheet,
            sheet.items.filter((i) => !seen.has(i)),
            'base',
            changes.length ? 0.42 : 1,
          )}
        {[...sets].map(([kind, items]) => layer(sheet, items, kind))}
      </g>
    );
  }
  return (
    <div className="git-drawing-review">
      {simulation ? (
        <SimulationReview
          key={index}
          rows={rows}
          labels={labels}
          preview={preview}
          panel={panel}
        />
      ) : (
        <ReviewDrawingViewport
          inline={inline}
          key={index}
          toolbar={toolbar}
          width={w}
          height={h}
          rulers={!!(b || a)?.settings?.showRulers}
          labels={labels}
          compare={!preview}
          focus={focus}
          previous={
            changes.length
              ? () => select(active < 0 ? changes.length - 1 : active - 1)
              : undefined
          }
          next={changes.length ? () => select(active + 1) : undefined}
          before={drawing(left, 'before', true)}
          after={drawing(right, 'after', true)}
          overlay={
            <>
              {drawing(left, 'before')}
              {drawing(right, 'after')}
            </>
          }
        />
      )}
      <SheetTabStrip tabListLabel="Sheets">
        {sheets.map(({ left, right }, i) => {
          const choose = () => {
            setIndex(i);
            setFocus(undefined);
            setActive(-1);
          };
          return (
            <SheetTabLabel
              key={i}
              label={(right ?? left).name}
              selected={index === i}
              role="tab"
              aria-selected={index === i}
              tabIndex={0}
              onClick={choose}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  choose();
                }
              }}
            />
          );
        })}
      </SheetTabStrip>
      {panel &&
        !simulation &&
        !preview &&
        createPortal(
          <div className="git-summary">
            <div className="git-change-caption">
              <strong>{labels.join(' → ')}</strong>
              <span>{changes.length} changes</span>
              <small>
                {!nets
                  ? 'Net comparison unavailable'
                  : 'Connectivity covers this drawing only. External child files are excluded.'}
              </small>
            </div>
            <PersistentDataGrid
              items={changes}
              columns={columns}
              stateKey="git-drawing-changes"
              focusedRowId={active < 0 ? null : active}
              onRowClick={(row) => select(row.id)}
            />
          </div>,
          panel,
        )}
    </div>
  );
}

class DrawingBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p role="alert">Could not render this drawing comparison.</p>
    ) : (
      this.props.children
    );
  }
}

export default function SchematicReview({
  inline,
  toolbar,
  panel,
  pair,
  labels,
  preview,
}: Hosts & {
  pair: GitPair;
  preview?: boolean;
  labels: string[];
}) {
  const [drawings, set] = useState<dsnDrawing[]>(),
    [error, fail] = useState('');
  useEffect(() => {
    let live = true;
    set(undefined);
    fail('');
    Promise.all(
      [pair.before, pair.after].map(async (bytes) =>
        bytes?.length ? decodeDrawing(new Uint8Array(bytes)) : undefined,
      ),
    ).then(
      (d) => {
        if (live) set(d);
      },
      (e) => {
        if (live) fail(String(e));
      },
    );
    return () => {
      live = false;
    };
  }, [pair]);
  return drawings ? (
    <DrawingBoundary>
      <Compare
        inline={inline}
        toolbar={toolbar}
        panel={panel}
        a={drawings[0]}
        b={drawings[1]}
        labels={labels}
        preview={preview}
      />
    </DrawingBoundary>
  ) : (
    <p>{error || 'Loading drawings…'}</p>
  );
}
