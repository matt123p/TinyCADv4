import React, { useLayoutEffect, useRef, useState } from 'react';
import type { FootprintGraphic } from '../../pcb/footprintDetails';
import { updateTextData } from '../../manipulators/updateTextArea';
import TTextEditArea from '../svg/TextEditArea';
import { svgTranslation } from '../svg/nanometreSvg';
import type { SvgViewBox } from '../svg/SvgViewport';

export type BoardText = Extract<FootprintGraphic, { kind: 'text' }>;

export function BoardInlineTextEditor({ item, units, visible, onCommit, onCancel }: {
  item: BoardText;
  units: number;
  visible: SvgViewBox;
  onCommit(text: string): void;
  onCancel(): void;
}) {
  const [text, setText] = useState(item.text);
  const [selection, setSelection] = useState({ start: 0, end: item.text.length });
  const input = useRef<HTMLTextAreaElement>(null);
  const finished = useRef(false);
  const font = { font_name: 'Arial', font_size: 16, font_bold: false, font_italic: false };
  const width = Math.max(36, Math.min(240, visible[2] / units - 12));
  const lineHeight = font.font_size * 1.5;
  const layout = new updateTextData(0, 0, [0, 0], font, -2, 0, true, 0, width - 12, 180, false, false);
  const initial = layout.create_text_blocks(undefined, text);
  const model = layout.create_text_blocks({
    ...initial, edit_position: selection.end, sel_start: selection.start, sel_end: selection.end,
  }, text);
  const height = Math.max(36, Math.min(180, Math.max(1, model.textBlocks.length) * lineHeight + 10));
  const x = Math.min(Math.max(item.at.x, visible[0] + 4 * units), visible[0] + visible[2] - (width + 4) * units);
  const y = Math.min(Math.max(-item.at.y - height * units, visible[1] + 4 * units),
    visible[1] + visible[3] - (height + 4) * units);

  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, []);

  function finish(commit: boolean) {
    if (finished.current) return;
    finished.current = true;
    if (commit && text.trim()) onCommit(text);
    else onCancel();
  }

  return <g transform={svgTranslation(x, y, units)} data-board-inline-text=""
    onPointerDown={(event) => event.stopPropagation()}
    onClick={(event) => event.stopPropagation()}
    onDoubleClick={(event) => event.stopPropagation()}
    onContextMenu={(event) => event.stopPropagation()}>
    <rect width={width} height={height} rx={2} fill="white" stroke="#1765db" />
    <g className="pcb-inline-text-preview" pointerEvents="none">
      <TTextEditArea dx={6} dy={4} dr={0} scale_x={1} scale_y={1}
        draw-data={model} draw-item={font} parent={undefined} selected selected_handle={-2} />
    </g>
    <foreignObject x={6} y={4} width={width - 12} height={height - 6}>
      <textarea ref={input} aria-label="Board text" title="Ctrl+Enter to apply. Escape to cancel."
        className="pcb-inline-text-input" value={text} maxLength={128}
        style={{ fontFamily: font.font_name, fontSize: font.font_size, lineHeight: lineHeight + 'px' }}
        onChange={(event) => {
          const { value, selectionStart, selectionEnd } = event.currentTarget;
          setText(value);
          setSelection({ start: selectionStart, end: selectionEnd });
        }}
        onSelect={(event) => setSelection({ start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd })}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape' || event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            finish(event.key !== 'Escape');
          }
        }} />
    </foreignObject>
  </g>;
}
