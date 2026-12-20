import React, { useState } from 'react';
import { Button, Checkbox, Text } from '@fluentui/react-components';
import { FootprintListLabel, FootprintPreview } from './FootprintLibraryPanel';
import type {
  BoardComponent,
  EmbeddedDevice,
  EmbeddedFootprint,
} from '../../pcb/boardAssets';

export default function BoardPlacementTray({
  search,
  parts,
  devices,
  definitions,
  selected,
  queued,
  sequential,
  disabled,
  hasComponents,
  sourceAction,
  sourceDisabled,
  onSource,
  onMatch,
  onSelect,
  onPlace,
  onToggle,
  onStart,
  onStop,
}: {
  search: string;
  parts: readonly BoardComponent[];
  devices: readonly EmbeddedDevice[];
  definitions: readonly EmbeddedFootprint[];
  selected: string;
  queued: readonly string[];
  sequential: boolean;
  disabled: boolean;
  hasComponents: boolean;
  sourceAction: string;
  sourceDisabled: boolean;
  onSource(): void;
  onMatch(id: string): void;
  onSelect(id: string): void;
  onPlace(id: string): void;
  onToggle(id: string): void;
  onStart(): void;
  onStop(): void;
}) {
  const query = search.trim().toLowerCase();
  const devicesById = new Map(devices.map((part) => [part.id, part]));
  const definitionsById = new Map(definitions.map((part) => [part.id, part]));
  const footprintFor = (part: BoardComponent) =>
    definitionsById.get(devicesById.get(part.deviceId)?.footprintId);
  const results = parts.filter(
    (part) =>
      [
        part.reference,
        part.value,
        devicesById.get(part.deviceId)?.packageName,
        footprintFor(part)?.name,
      ].some((field) => field?.toLowerCase().includes(query) ?? false) ||
      !query,
  );
  const highlighted = (sequential ? parts : results).find(({ id }) => id === selected) ?? results.find(footprintFor);
  const footprint = highlighted && footprintFor(highlighted);
  const missing = parts.some((part) => !footprintFor(part));
  const [showQueue, setShowQueue] = useState(false);
  const showQueueControls = showQueue || sequential;
  return (
    <section className="pcb-placement-tray" aria-labelledby="unplaced-components-heading">
      <Text as="h3" weight="semibold" id="unplaced-components-heading">
        Unplaced components{parts.length ? ' (' + parts.length + ')' : ''}
      </Text>
      {parts.length ? (
        <>
          {results.length ? (
            <ul className="pcb-part-list" aria-label="Unplaced components">
              {results.map((part) => {
                const label = part.reference ?? part.id;
                const definition = footprintFor(part);
                return (
                  <li key={part.id}>
                    {showQueueControls && <Checkbox
                      aria-label={'Queue ' + label + ' for placement'}
                      checked={queued.includes(part.id)}
                      disabled={disabled || sequential || !definition}
                      onChange={() => onToggle(part.id)}
                    />}
                    <Button
                      size="small"
                      appearance={part.id === selected ? 'secondary' : 'subtle'}
                      aria-label={definition ? undefined : 'Match ' + label}
                      aria-pressed={part.id === selected}
                      disabled={disabled || sequential}
                      onClick={() => definition ? onSelect(part.id) : onMatch(part.id)}
                    >
                      <FootprintListLabel name={label + (part.value ? ' · ' + part.value : '')} description={definition?.name ?? 'Match pins…'} />
                    </Button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p>No components match this search.</p>
          )}
          {sequential ? (
            <>
              <p role="status">
                {queued.length} remaining · Place{' '}
                {highlighted?.reference ?? 'the selected component'}
              </p>
              <Button disabled={disabled} onClick={onStop}>
                Stop sequential placement
              </Button>
            </>
          ) : (
            <div className="pcb-placement-actions">
              <Button size="small" appearance="subtle" aria-expanded={showQueue}
                disabled={disabled} onClick={() => setShowQueue(!showQueue)}>Batch placement</Button>
              {showQueue && <Button size="small" disabled={disabled || !queued.length} onClick={onStart}>
                Start sequential placement
              </Button>}
            </div>
          )}
          {missing && <Button size="small" disabled={sourceDisabled} onClick={onSource}>Review footprint mappings…</Button>}
          {footprint && <FootprintPreview footprint={footprint} id={highlighted.id} disabled={disabled}
            onPlace={sequential ? undefined : onPlace} />}
        </>
      ) : hasComponents ? (
        <p>All board components are placed.</p>
      ) : (
        <div className="pcb-placement-empty">
          <p>No components yet.</p>
          <Button size="small" appearance="primary" disabled={sourceDisabled} onClick={onSource}>{sourceAction}</Button>
        </div>
      )}
    </section>
  );
}
