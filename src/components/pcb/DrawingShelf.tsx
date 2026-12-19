import React, { useEffect, useMemo, useState } from 'react';
import { Button, Input } from '@fluentui/react-components';
import { ChevronDownRegular, ChevronUpRegular } from '@fluentui/react-icons';
import { starterReviewedDevices } from '../../io/starterReviewedDevices';
import type { BoardDocument } from '../../pcb/board';
import type { DeviceRevision } from '../../pcb/deviceLibrary';
import { DeviceFootprintPreview } from '../projects/DeviceFootprintPreview';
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

export function DrawingShelf({ board, collapsed, onCollapse, onPick, onLocate, onMatch, disabled }: {
  board: BoardDocument;
  collapsed: boolean;
  onCollapse(value: boolean): void;
  onPick(id: string): void;
  onLocate(id: string): void;
  onMatch(): void;
  disabled: boolean;
}) {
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
  const filtered = cards.filter(card =>
    [card.name, card.description, card.footprint?.name].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="pcb-shelf" aria-label={linked ? 'Circuit' : 'Parts'} data-collapsed={collapsed}>
    <div className="pcb-shelf-heading">
      <Button size="small" appearance="subtle" aria-expanded={!collapsed}
        icon={collapsed ? <ChevronUpRegular /> : <ChevronDownRegular />} onClick={() => onCollapse(!collapsed)}>
        {linked ? 'Circuit' : 'Add a part'}
      </Button>
      {!collapsed && <Input size="small" value={query} placeholder="Find a part…" aria-label="Find a part"
        onChange={(_, { value }) => setQuery(value)} />}
    </div>
    {!collapsed && <div className="pcb-part-cards">
      {filtered.map(({ id, name, description, footprint, done }) => <button key={id}
        type="button" draggable={!!footprint && !done} disabled={disabled}
        aria-label={(done ? 'Locate ' : footprint ? 'Place ' : 'Match ') + name}
        onClick={() => done ? onLocate(id) : footprint ? onPick(id) : onMatch()}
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
