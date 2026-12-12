import React, { useState, useMemo, useEffect } from 'react';
import { Button } from '@fluentui/react-components';
import { decodeDrawing } from '../../io/dsnCodec';
import type { GitPair } from '../../io/projectGit';
import type { dsnDrawing, dsnSheet } from '../../model/dsnDrawing';
import type { DocItem } from '../../model/dsnItem';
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

function Compare({
  a,
  b,
  labels,
}: {
  a?: dsnDrawing;
  b?: dsnDrawing;
  labels: string[];
}) {
  const [index, setIndex] = useState(0),
    [split, setSplit] = useState(false),
    [active, setActive] = useState(-1);
  const left = a?.sheets[index],
    right = b?.sheets[index];
  const [camera, setCamera] = useState({ x: 0, y: 0, z: 1 });
  const nets = useMemo(() => {
    try {
      return netDifferences(a, b);
    } catch {
      return null;
    }
  }, [a, b]);
  const changes = useMemo(
    () => [...sheetDifferences(left, right), ...(nets || [])],
    [left, right, nets],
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
  const fit = () => {
    setCamera({ x: 0, y: 0, z: 1 });
    setActive(-1);
  };
  const zoom = (factor: number) =>
    setCamera((c) => ({ ...c, z: Math.max(0.5, Math.min(30, c.z * factor)) }));
  function select(i: number) {
    const n = (i + changes.length) % changes.length;
    setActive(n);
    const point = center(changes[n].after || changes[n].before);
    if (point) setCamera({ x: point[0] - w / 2, y: point[1] - h / 2, z: 3 });
  }
  function drawing(sheet: dsnSheet, side: 'before' | 'after') {
    if (!sheet) return null;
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
  const focus = center(changes[active]?.after || changes[active]?.before);
  function canvas(side?: 'before' | 'after') {
    return (
      <div className="git-canvas">
        <strong>
          {side ? labels[side === 'before' ? 0 : 1] : labels.join(' → ')}
        </strong>
        <svg
          className="circuit-svg"
          viewBox={[
            camera.x + w / 2 - w / (2 * camera.z),
            camera.y + h / 2 - h / (2 * camera.z),
            w / camera.z,
            h / camera.z,
          ].join(' ')}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const scale = e.currentTarget.getScreenCTM()?.a || 1,
              dx = e.movementX / scale,
              dy = e.movementY / scale;
            setCamera((c) => ({ ...c, x: c.x - dx, y: c.y - dy }));
          }}
          onWheel={(e) => zoom(e.deltaY < 0 ? 1.18 : 1 / 1.18)}
        >
          {side !== 'after' && drawing(left, 'before')}
          {side !== 'before' && drawing(right, 'after')}
          {focus && (
            <circle
              cx={focus[0]}
              cy={focus[1]}
              r={26}
              fill="none"
              stroke="#1674d1"
              strokeDasharray="4 3"
            />
          )}
        </svg>
      </div>
    );
  }
  return (
    <div className="git-drawing-review">
      <div className="git-tools">
        <select
          aria-label="Sheet"
          value={index}
          onChange={(e) => {
            setIndex(+e.target.value);
            fit();
          }}
        >
          {Array.from(
            { length: Math.max(a?.sheets.length || 0, b?.sheets.length || 0) },
            (_, i) => (
              <option key={i} value={i}>
                {b?.sheets[i]?.name || a?.sheets[i]?.name}
              </option>
            ),
          )}
        </select>
        <Button size="small" onClick={() => setSplit(!split)}>
          {split ? 'Overlay' : 'Side by side'}
        </Button>
        <Button size="small" onClick={() => zoom(0.8)}>
          −
        </Button>
        <Button size="small" onClick={fit}>
          Fit
        </Button>
        <Button size="small" onClick={() => zoom(1.25)}>
          +
        </Button>
        <Button
          size="small"
          disabled={!changes.length}
          onClick={() => select(active < 0 ? changes.length - 1 : active - 1)}
        >
          Previous
        </Button>
        <Button
          size="small"
          disabled={!changes.length}
          onClick={() => select(active + 1)}
        >
          Next
        </Button>
      </div>
      <div className="git-panes">
        {split ? (
          <>
            {canvas('before')}
            {canvas('after')}
          </>
        ) : (
          canvas()
        )}
      </div>
      <div className="git-summary">
        {(['Components', 'Layout', 'Sheet', 'Connectivity'] as const).map(
          (section) => {
            const entries = changes
              .map((c, i) => ({ c, i }))
              .filter(({ c }) => c.category === section);
            if (!entries.length && section !== 'Connectivity') return null;
            return (
              <div key={section}>
                <strong>
                  {section} · {entries.length}
                </strong>
                {section === 'Connectivity' && (
                  <small>
                    {!nets
                      ? 'Net comparison unavailable'
                      : 'Drawing-wide pin groups and labels · external child files excluded'}
                  </small>
                )}
                {entries.map(({ c, i }) => (
                  <button
                    key={i}
                    aria-pressed={active === i}
                    onClick={() => select(i)}
                  >
                    <b style={{ color: colors[c.kind] }}>{c.kind}</b> {c.title}
                  </button>
                ))}
              </div>
            );
          },
        )}
      </div>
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
    ) : this.props.children;
  }
}

export default function SchematicReview({
  pair,
  labels,
}: {
  pair: GitPair;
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
      <Compare a={drawings[0]} b={drawings[1]} labels={labels} />
    </DrawingBoundary>
  ) : (
    <p>{error || 'Loading drawings…'}</p>
  );
}
