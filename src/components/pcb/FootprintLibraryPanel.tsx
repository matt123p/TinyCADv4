import React, { useEffect, useMemo, useState } from 'react';
import { Button, Text } from '@fluentui/react-components';
import { starterReviewedDevices } from '../../io/starterReviewedDevices';
import type { EmbeddedFootprint } from '../../pcb/boardAssets';
import type { BoardDocument } from '../../pcb/board';
import type { DeviceRevision } from '../../pcb/deviceLibrary';
import { DeviceFootprintPreview } from '../projects/DeviceFootprintPreview';
import { LibraryDragPreview } from '../libraryPanel/LibraryDragPreview';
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

export function FootprintListLabel({ name, description }: { name: string; description: string }) {
  return <span className="pcb-part-row">
    <Text size={200} weight="semibold">{name}</Text>
    <Text size={200} truncate>{description}</Text>
  </span>;
}

export function FootprintPreview({ footprint, id, disabled, onPlace }: {
  footprint: EmbeddedFootprint;
  id: string;
  disabled: boolean;
  onPlace?(id: string): void;
}) {
  return <div className="pcb-placement-preview">
    <Text weight="semibold">{footprint.name}</Text>
    <LibraryDragPreview enabled={!!onPlace && !disabled} dataType={boardPlacementDragType}
      getData={() => id} effectAllowed="copy">
      <DeviceFootprintPreview footprint={footprint} selected="" />
    </LibraryDragPreview>
    {onPlace && <Button size="small" disabled={disabled} onClick={() => onPlace(id)}>Place on board</Button>}
  </div>;
}

export function FootprintLibraryPanel({ query, board, disabled, onPick, onEdit }: {
  query: string;
  board: BoardDocument;
  disabled: boolean;
  onPick(key: string): void;
  onEdit(): void;
}) {
  const linked = !!(board.sourceCircuit || board.appliedCircuit);
  const [selected, setSelected] = useState('');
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

  const entries = useMemo(() => {
    const devices = linked ? [] : catalogue.map(starterCard).sort((a, b) => a.rank - b.rank);
    return [
      ...devices.map(({ name, description, revision }) => ({
        id: revision.digest, name, description, footprint: revision.definition.footprint, placeable: true,
      })),
      ...(board.footprintDefinitions ?? []).map(footprint => ({
        id: footprint.id, name: footprint.name, description: 'Board footprint', footprint, placeable: false,
      })),
    ];
  }, [linked, catalogue, board.footprintDefinitions]);
  const results = entries.filter(item =>
    [item.name, item.description, item.footprint.name].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const active = results.find(item => item.id === selected) ?? results[0];
  return <section className="pcb-footprint-library" aria-label="Footprint library">
    {failure && <p role="alert">{failure}</p>}
    <ul className="pcb-part-list">
      {results.map(item => <li key={item.id}>
        <Button size="small" aria-pressed={active === item} appearance={active === item ? 'secondary' : 'subtle'}
          onClick={() => setSelected(item.id)}
          onDoubleClick={() => { if (item.placeable && !disabled) onPick(item.id); }}>
          <FootprintListLabel name={item.name} description={item.description} />
        </Button>
      </li>)}
      {!active && <li>No matching footprints</li>}
    </ul>
    {active && <FootprintPreview footprint={active.footprint} id={active.id} disabled={disabled}
      onPlace={active.placeable ? onPick : undefined} />}
    <Button size="small" appearance="subtle" onClick={onEdit}>Footprint editor…</Button>
  </section>;
}
