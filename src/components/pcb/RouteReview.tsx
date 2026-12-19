import { useTranslation } from 'react-i18next';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@fluentui/react-components';
import type { BoardWorkspaceSession } from '../../io/boardWorkspace';
import type { BoardDocument } from '../../pcb/board';
import type { OpenConnection } from '../../pcb/autoRoutePlan';
import type { AutoRouteSettings } from '../../pcb/autoRouteSearch';
import { createBoardWorker } from '../../pcb/boardWorker';
import { acceptRoutes } from '../../pcb/autoRouteCandidate';
import type { RouteCandidate, RoutingEdit, RoutingProgress, RoutingRequest, RoutingScope } from '../../pcb/autoRouteCandidate';

export function connectionName(board: BoardDocument, wire: OpenConnection) {
  function label(key: string) {
    const [id, pad] = key.split(':');
    const part = board.footprints?.find(p => p.id === id);
    if (!part) return board.jumpers?.find(j => j.id === id)?.reference + '.' + pad;
    const component = board.components?.find(c => c.id === part.componentId);
    const device = board.deviceDefinitions?.find(d => d.id === part.deviceId);
    const definition = board.footprintDefinitions?.find(f => f.id === device?.footprintId);
    return component?.reference + '.' + definition?.pads.find(p => p.id === pad)?.label;
  }
  return [board.nets?.find(n => n.id === wire.netId)?.name, label(wire.from) + ' → ' + label(wire.to)].join(' · ');
}

export function RouteReview({ board, session, wires, onPreview, onDraw, onLocate, onList, onCheck, onPlace, onClose, source, initialWire, onStarted }: {
  initialWire?: OpenConnection;
  onStarted(): void;
  board: BoardDocument;
  session: BoardWorkspaceSession;
  wires?: OpenConnection[];
  onPreview(edit?: RoutingEdit): void;
  onDraw(wire?: OpenConnection): void;
  onLocate(wire: OpenConnection): void;
  onList(): void;
  onCheck(): void;
  onPlace(id: string): void;
  onClose(): void;
  source: string;
}) {
  const { t } = useTranslation();
  const [sessionId] = useState(() => crypto.randomUUID());
  const [selected, setSelected] = useState<string[]>([]);
  const [finishing, setFinishing] = useState(false);
  const [settings, setSettings] = useState<AutoRouteSettings>({});
  const [progress, setProgress] = useState<RoutingProgress>();
  const [candidate, setCandidate] = useState<RouteCandidate>();
  const [message, setMessage] = useState('');
  const [scopeLabel, setScopeLabel] = useState('');
  const [original, setOriginal] = useState(false);
  const [keeping, setKeeping] = useState(false);
  const active = useRef<RoutingRequest>();
  const worker = useRef<ReturnType<typeof createBoardWorker>>();
  function reset(reason = '') {
    active.current = undefined;
    worker.current?.dispose();
    worker.current = undefined;
    setCandidate(undefined);
    setProgress(undefined);
    setKeeping(false);
    setFinishing(false);
    setOriginal(false);
    setMessage(reason);
    onPreview(undefined);
  }
  useLayoutEffect(() => {
    reset();
    setSelected([]);
    return () => {
      active.current = undefined;
      worker.current?.dispose();
      onPreview(undefined);
    };
  }, [board, session, source]);

  async function suggest(scope: RoutingScope, label: string) {
    reset();
    const request = { session: sessionId, job: crypto.randomUUID(), scope, settings };
    active.current = request;
    setScopeLabel(label);
    setProgress({ phase: 'Preparing', attempted: 0, remaining: 0 });
    try {
      const job = createBoardWorker();
      worker.current = job;
      const result = await job.autoRoute(board, request, event => {
        if (active.current === request) setProgress(event);
      });
      if (active.current !== request || session.board !== board) return;
      setCandidate(result);
      if (result.joined) onPreview(result.edit);
    } catch (error) {
      if (active.current === request) reset(error instanceof Error ? error.message : String(error));
    } finally {
      if (active.current === request) {
        worker.current?.dispose();
        worker.current = undefined;
        setProgress(undefined);
      }
    }
  }

  React.useEffect(() => {
    if (!initialWire) return;
    onStarted();
    void suggest({ kind: 'connection', id: initialWire.id }, connectionName(board, initialWire));
  }, [initialWire]);

  async function keep() {
    const request = active.current;
    if (!request || !candidate || keeping) return;
    setKeeping(true);
    try {
      const next = await acceptRoutes(board, request, candidate);
      if (active.current !== request) return;
      // A disk edit may arrive between the last refresh and the Keep click.
      const link = session.projectCircuit;
      if (link?.source(board)) {
        const current = await link.refresh(true);
        if (active.current !== request) return;
        if (!current || (current.stamp ?? current.message) !== source)
          throw new Error('The circuit changed. Review the circuit and route again.');
      }
      if (session.board !== board) throw new Error('The board changed. Route again.');
      session.commit(next);
      reset();
    } catch (error) {
      if (active.current === request) reset(error instanceof Error ? error.message : String(error));
    }
  }

  const failures = candidate?.results.filter(r => r.reason && candidate.remaining.some(w => w.id === r.wire.id));
  const label = (id: string) => board.nets?.find(n => n.id === id)?.name ?? '';
  const unplaced = board.components?.filter(c => !board.footprints?.some(f => f.componentId === c.id)) ?? [];
  const scope = selected.map(label).join(', ');
  const selectedCount = wires?.filter(w => selected.includes(w.netId)).length;
  return <section className="pcb-connection-shelf" aria-label="Connections">
    {progress ? <>
      <strong role="status">{progress.phase} · {scopeLabel} · {progress.attempted} tried</strong>
      <Button disabled={finishing} onClick={() => { setFinishing(true); worker.current?.stopAfterCurrent(); }}>
        {finishing ? 'Checking completed routes…' : t('pcbDrawing.stop')}
      </Button>
      <Button onClick={() => reset('Cancelled')}>{t('pcbDrawing.cancel')}</Button>
    </> : candidate ? <>
      <div className="pcb-review-summary" role="status">
        <strong>{candidate.joined ? t('pcbDrawing.preview') : 'No route found'} · {scopeLabel}</strong>
        <span>{candidate.joined} of {candidate.total} connections · {(candidate.lengthNm / 1e6).toFixed(2)} mm · {candidate.edit.addedVias.length} vias</span>
        <span>{candidate.findings.length} other findings · {candidate.remaining.length} open after Keep</span>
      </div>
      {!!candidate.joined && <>
        <Button aria-pressed={original} onClick={() => {
          setOriginal(!original);
          onPreview(original ? candidate.edit : undefined);
        }}>{original ? t('pcbDrawing.showPreview') : t('pcbDrawing.original')}</Button>
        <Button appearance="primary" disabled={keeping || original} onClick={() => { void keep(); }}>{t('pcbDrawing.keep')}</Button>
      </>}
      <Button onClick={() => reset()}>{t('pcbDrawing.discard')}</Button>
      {!!failures.length && <div className="pcb-gaps">{failures.map(failure => <div key={failure.wire.id}>
        <span>{connectionName(board, failure.wire)} · {failure.reason}</span>
        <Button onClick={() => onLocate(failure.wire)}>Show gap</Button>
        {!candidate.joined && <Button onClick={() => onDraw(failure.wire)}>Route by hand</Button>}
      </div>)}</div>}
    </> : <>
      <div className="pcb-review-summary">
        <strong role="status">{message || (!wires ? 'Checking connections…' : selected.length ?
          scope + ' · ' + selectedCount + ' open' : wires.length ? wires.length + ' open' :
          unplaced.length ? 'No placed pairs to connect' : t('pcbDrawing.noOpens'))}</strong>
        {unplaced.length > 0 && <Button size="small" onClick={() => onPlace(unplaced[0].id)}>
          {unplaced[0].deviceId ? 'Place ' : 'Match pins for '}{unplaced[0].reference}
          {unplaced.length > 1 && ' +' + (unplaced.length - 1)}
        </Button>}
        {!!wires?.length && (selected.length ?
          <Button size="small" appearance="primary" onClick={() => {
            void suggest({ kind: 'selected', nets: selected }, scope);
          }}>{t('pcbDrawing.selected')}</Button> :
          <Button size="small" appearance="primary" onClick={() => {
            void suggest({ kind: 'remaining' }, 'Remaining connections');
          }}>{t('pcbDrawing.remaining')}</Button>)}
        <div><Button size="small" onClick={onClose}>Parts</Button>
          <Button size="small" onClick={onList}>All nets</Button>
          {!wires?.length && <Button size="small" onClick={onCheck}>{t('pcbDrawing.check')}</Button>}</div>
      </div>
      {wires && !wires.length && !board.sourceCircuit && <Button onClick={() => onDraw()}>Connect pads</Button>}
      <div className="pcb-route-list">
        {wires?.map(wire => <div key={wire.id}>
          <input type="checkbox" aria-label={'Select ' + label(wire.netId)} checked={selected.includes(wire.netId)}
            onChange={e => setSelected(e.target.checked ? [...selected, wire.netId] : selected.filter(id => id !== wire.netId))} />
          <Button appearance="subtle" title="Route by hand" onClick={() => onDraw(wire)}>{connectionName(board, wire)}</Button>
          <Button size="small" onClick={() => { void suggest({ kind: 'connection', id: wire.id }, connectionName(board, wire)); }}>
            Auto-route connection
          </Button>
        </div>)}
      </div>
      <details className="pcb-auto-options">
        <summary>{t('pcbDrawing.options')}</summary>
        <label>Layer <select value={settings.layers?.[0] ?? ''} onChange={event => setSettings({ ...settings,
          layers: event.target.value ? [event.target.value as 'top' | 'bottom'] : undefined })}>
          <option value="">All copper</option>
          {board.copperLayers.map(l => <option key={l.id} value={l.id}>{l.id}</option>)}
        </select></label>
        <label><input type="checkbox" checked={settings.allowVias !== false}
          onChange={event => setSettings({ ...settings, allowVias: event.target.checked })}/> Allow vias</label>
        <label>Width (mm) <input type="number" value={settings.widthNm ? settings.widthNm / 1e6 : ''} placeholder="Rules" min={0.001} step={0.05}
          onChange={event => setSettings({ ...settings, widthNm: event.target.value ? Math.round(event.target.valueAsNumber * 1e6) : undefined })}/></label>
        <label>Effort <select value={settings.maxVisits ?? 10000}
          onChange={event => setSettings({ ...settings, maxVisits: Number(event.target.value) })}>
          <option value="2000">Quick</option><option value="10000">Normal</option><option value="30000">Thorough</option>
        </select></label>
      </details>
    </>}
  </section>;
}
