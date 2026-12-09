import React from 'react';
import { dsnSheet, NetlistTypes } from '../../model/dsnDrawing';
import { bodyRect, rect, texts, union } from '../../layout/geometry';
import { TDrawing } from '../svg/Drawing';
import SvgDefs from '../svg/SvgDefs';

export default function LayoutPreview({ before, after, types, labels }: {
  before: dsnSheet; after: dsnSheet; types: NetlistTypes; labels: [string, string];
}) {
  const area = union([before, after].flatMap((sheet) => sheet.items.flatMap((item) => [
    bodyRect(item), ...texts(item),
    ...('d_points' in item ? item.d_points.map((p) => rect(p, p)) : []),
  ].filter(Boolean))));
  const viewBox = [
    area.x1 - 20, area.y1 - 20, area.x2 - area.x1 + 40, area.y2 - area.y1 + 40,
  ].join(' ');
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
      {[before, after].map((sheet, index) => (
        <figure key={index} style={{ margin: 0 }}>
          <figcaption>{labels[index]}</figcaption>
          <svg role="img" aria-label={labels[index]} viewBox={viewBox} width="100%" height="230"
            style={{ display: 'block', background: sheet.options.color_background, border: '1px solid #ccc' }}>
            <SvgDefs images={sheet.images} hatches={sheet.hatches} />
            <TDrawing dx={0} dy={0} dr={0} part={0} show_power={false}
              editLibrary={false} heterogeneous={false} scale_x={1} scale_y={1} parent={null}
              items={sheet.items} selection={[]} selected_handle={-1} options={sheet.options}
              hover={false} hover_obj={null} selected={false} add={null} netlistTypes={types} />
          </svg>
        </figure>
      ))}
    </div>
  );
}
