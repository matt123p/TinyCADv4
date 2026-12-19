import { useTranslation } from 'react-i18next';
import React, { useEffect, useMemo, useState } from 'react';
import { Button, Input } from '@fluentui/react-components';
import { ChevronDownRegular, ChevronUpRegular } from '@fluentui/react-icons';
import { starterReviewedDevices } from '../../io/starterReviewedDevices';
import type { BoardDocument } from '../../pcb/board';
import type { DeviceRevision } from '../../pcb/deviceLibrary';
import { DeviceFootprintPreview } from '../projects/DeviceFootprintPreview';
import type { OpenConnection } from '../../pcb/autoRoutePlan';
import { connectionName } from './RouteReview';
import type { BoardWorkspaceDocument } from '../../io/boardWorkspace';
import { boardPadSources } from '../../pcb/boardPadSources';
import { boardNetSources } from '../../pcb/hierarchicalSnapshot';
import { boardPlacementDragType } from './BoardCanvas';

const quick = [
  ['B2B-XH-A', 'Connector', '2 pins · 2.50 mm', 'J'],
  ['R-Axial-7.62', 'Resistor', 'Axial · 7.62 mm', 'R'],
  ['LED-5mm', 'LED', '5 mm · 2.54 mm · 1 K / 2 A', 'D'],
];

export function starterCard(revision: DeviceRevision) {
  const { definition } = revision;
  const index = quick.findIndex(([id]) => definition.packageNames.includes(id));
  const [, name, description, prefix] = quick[index] ?? [];
  return { revision, name: name ?? definition.name, prefix: prefix ?? 'U',
    description: description ?? definition.packageNames.join(' · '), rank: index < 0 ? quick.length : index };
}

export function DrawingShelf({ board, collapsed, onCollapse, onPick, onLocate, onMatch, disabled,
  wires, onDraw, onAuto, onProbe, focus, onFocusNet, onCompare }: {
  wires?: OpenConnection[];
  onDraw(wire: OpenConnection): void;
  onAuto(wire: OpenConnection): void;
  onProbe?: BoardWorkspaceDocument['onProbe'];
  focus?: string;
  onFocusNet(net?: string): void;
  onCompare(): void;
  board: BoardDocument;
  collapsed: boolean;
  onCollapse(value: boolean): void;
  onPick(id: string): void;
  onLocate(id: string): void;
  onMatch(id: string): void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const linked = !!(board.sourceCircuit || board.appliedCircuit);
  const [query, setQuery] = useState('');
  const [catalogue, setCatalogue] = useState<DeviceRevision[]>([]);
  const [failure, setFailure] = useState('');
  useEffect(() => {
    if (linked) return;
    let mounted = true;
    starterReviewedDevices().then(devices => {
      if (mounted) setCatalogue(devices);
    }, error => { if (mounted) setFailure(String(error)); });
    return () => { mounted = false; };
  }, [linked]);
  const cards = useMemo(() => {
    const placed = new Set(board.footprints?.map(part => part.componentId));
    const parts = (board.components ?? []).map(component => {
      const device = board.deviceDefinitions?.find(item => item.id === component.deviceId);
      const footprint = board.footprintDefinitions?.find(item => item.id === device?.footprintId);
      const done = placed.has(component.id);
      return { id: component.id, name: component.reference ?? component.id,
        description: [component.value, done ? 'Placed' : footprint ? 'Place' : 'Match pins'].filter(Boolean).join(' · '),
        footprint, done, rank: done ? 5 : -1 };
    });
    if (!linked) for (const card of catalogue.map(starterCard)) {
      parts.push({ ...card, id: card.revision.digest, footprint: card.revision.definition.footprint, done: false });
    }
    return parts.sort((a, b) => a.rank - b.rank);
  }, [board, catalogue, linked]);
  const [sheet, setSheet] = useState('');
  const snapshot = board.appliedCircuit;
  const sheets = useMemo(() => Array.from(new Set(Object.values(snapshot?.sources ?? {})
    .map(s => s.documentPath))), [snapshot]);
  const match = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase());
  const matchingNets = (board.nets ?? []).filter(n => match([n.name, ...n.aliases ?? []].join(' ')));
  const onSheet = (id: string) => !sheet || board.components?.find(c => c.id === id)?.units
    ?.some(u => snapshot?.sources?.[u.id.toLowerCase()]?.documentPath === sheet);
  const pads = useMemo(() => snapshot && focus ? boardPadSources(board, snapshot) : [], [board, snapshot, focus]);
  const focused = board.nets?.find(n => n.id === focus);
  const pins = snapshot && focused ? boardNetSources(snapshot, focus) : [];
  const filtered = cards.filter(card => onSheet(card.id) &&
    [card.name, card.description, card.footprint?.name].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="pcb-shelf" aria-label={linked ? t('pcbDrawing.circuit') : 'Parts'} data-collapsed={collapsed}>
    <div className="pcb-shelf-heading">
      <Button size="small" appearance="subtle" aria-expanded={!collapsed}
        icon={collapsed ? <ChevronUpRegular /> : <ChevronDownRegular />} onClick={() => onCollapse(!collapsed)}>
        {linked ? t('pcbDrawing.circuit') : t('pcbDrawing.add')}
      </Button>
      {!collapsed && (focused ? <Button size="small" onClick={() => onFocusNet()}>Exit focus</Button> : <>
        <Input size="small" value={query} placeholder={linked ? t('pcbDrawing.findSignal') : t('pcbDrawing.find')} aria-label="Find a part"
          onChange={(_, { value }) => setQuery(value)} />
        {sheets.length > 1 && <select aria-label="Circuit source" value={sheet} onChange={e => setSheet(e.target.value)}>
          <option value="">All sheets</option>{sheets.map(path => <option key={path}>{path}</option>)}
        </select>}
      </>)}
    </div>
    {!collapsed && linked && <div className="pcb-circuit-wires">
      {focused ? <>
        <strong>{focused.name} · {board.vias?.filter(v => v.netId === focus).length ?? 0} vias</strong>
        <Button size="small" onClick={onCompare}>Net details</Button>
      </> : <>
        {wires?.filter(w => match(connectionName(board, w))).map(wire => <div key={wire.id}>
          <Button size="small" appearance="subtle" onClick={() => onDraw(wire)}>{connectionName(board, wire)}</Button>
          <Button size="small" onClick={() => onAuto(wire)}>{t('pcbDrawing.auto')}</Button>
        </div>)}
        <div>{matchingNets.map(n => <Button key={n.id} size="small" appearance="subtle"
          aria-label={'Focus ' + n.name} onClick={() => onFocusNet(n.id)}>{n.name}</Button>)}</div>
      </>}
    </div>}
    {!collapsed && focused && <div className="pcb-part-cards">
      {pins.map(pin => {
        const mapped = pads.filter(p => p.source.unitId === pin.source.unitId && p.source.pinId === pin.source.pinId &&
          p.source.instancePath.join('/') === pin.source.instancePath.join('/'));
        const part = board.footprints?.find(item => item.id === mapped[0]?.footprintId);
        return <button key={pin.id} disabled={!onProbe && !part}
          onClick={() => onProbe ? onProbe(pin.source) : onLocate(part.componentId)}>
          <strong>{pin.reference}.{pin.number}</strong>
          <span>{mapped.length ? 'Pad ' + mapped.map(p => p.padLabel).join(', ') : 'Unplaced'}</span>
          <small>{pin.source.documentPath} · {onProbe ? 'Show in circuit' : part ? 'Locate on board' : 'Snapshot'}</small>
        </button>;
      })}
    </div>}
    {!collapsed && !focused && <div className="pcb-part-cards">
      {filtered.map(({ id, name, description, footprint, done }) => <button key={id}
        type="button" draggable={!!footprint && !done} disabled={disabled}
        aria-label={(done ? 'Locate ' : footprint ? 'Place ' : 'Match ') + name}
        onClick={() => done ? onLocate(id) : footprint ? onPick(id) : onMatch(id)}
        onDragStart={event => {
          event.dataTransfer.effectAllowed = 'copy';
          event.dataTransfer.setData(boardPlacementDragType, id);
        }}>
        <strong>{name}</strong>
        {footprint && <DeviceFootprintPreview footprint={footprint} selected="" />}
        <small>{description}</small>
      </button>)}
      {!filtered.length && <span role="status">{failure || (!linked && !catalogue.length ? 'Loading parts…' : 'No matching parts')}</span>}
    </div>}
  </section>;
}
