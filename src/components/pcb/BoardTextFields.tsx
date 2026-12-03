import React from 'react';
import { Select } from '@fluentui/react-components';
import { boardLayerById } from '../../pcb/boardLayers';
import type { BoardLayerId } from '../../pcb/boardLayers';
import type { BoardText } from './BoardInlineTextEditor';
export const boardTextLayers = ['F.SilkS', 'B.SilkS', 'F.Cu', 'B.Cu'] as const;

export function BoardTextFields({ item, layers, pickableLayers, onChange }: {
  item: BoardText;
  layers: readonly BoardText['layer'][];
  pickableLayers: ReadonlySet<BoardLayerId>;
  onChange(next: BoardText): void;
}) {
  return <div className="pcb-text-fields">
    <label>Layer <Select size="small" value={item.layer}
      onChange={(event) => {
        const layer = event.target.value as BoardText['layer'];
        const align = item.align.filter((entry) => entry !== 'mirror');
        if (layer.startsWith('B.')) align.push('mirror');
        onChange({ ...item, layer, align });
      }}>
      {(layers.includes(item.layer) ? layers : [item.layer, ...layers]).map((layer) => <option key={layer} value={layer} disabled={!pickableLayers.has(layer)}>
        {boardLayerById.get(layer).label}
      </option>)}
    </Select></label>
  </div>;
}
