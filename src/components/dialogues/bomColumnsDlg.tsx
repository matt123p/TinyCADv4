import React, { useRef, useState } from 'react';
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Menu, MenuItem, MenuList, MenuPopover, MenuTrigger,
} from '@fluentui/react-components';
import { AddRegular, ArrowDownRegular, ArrowUpRegular, DeleteRegular, ReOrderDotsVerticalRegular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { useDispatch, useSelector } from 'react-redux';
import { generateBom } from '../../io/files';
import { BomColumn, defaultBomColumns, normalizeBomColumns } from '../../model/dsnBomEntry';
import { uiText } from '../../i18n/uiText';
import { actionCancelDialog } from '../../state/dispatcher/AppDispatcher';
import type { docDrawing } from '../../state/undo/undo';

export default function BomColumnsDialog() {
  const { t } = useTranslation();
  const dispatch = useDispatch<any>();
  const saved = useSelector((state: docDrawing) => state.docStore.present.drawing.settings.bomColumns);
  const [columns, setColumns] = useState(() => normalizeBomColumns(saved));
  const [selected, setSelected] = useState<BomColumn>();
  const [dropTarget, setDropTarget] = useState<number>();
  const drag = useRef<{ column: BomColumn; pointerId: number }>();
  const list = useRef<HTMLOListElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const close = () => dispatch(actionCancelDialog());
  const available = defaultBomColumns.filter((column) => !columns.includes(column));
  const move = (column: BomColumn, destination: number) => {
    setColumns((previous) => {
      const index = previous.indexOf(column);
      if (index < 0 || destination < 0 || destination >= previous.length || index === destination) return previous;
      const next = previous.filter((entry) => entry !== column);
      next.splice(destination, 0, column);
      return next;
    });
  };

  function stopDrag() {
    drag.current = undefined;
    setDropTarget(undefined);
  }

  function targetRow(event: React.PointerEvent) {
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-column-index]');
    return row?.parentElement === list.current ? Number(row.dataset.columnIndex) : undefined;
  }

  function remove(column: BomColumn, index: number) {
    const next = columns[index + 1] ?? columns[index - 1];
    setSelected(next);
    setColumns((previous) => previous.filter((entry) => entry !== column));
    if (next) {
      list.current?.querySelector<HTMLElement>(`[data-column="${next}"]`)?.focus();
    } else {
      add.current?.focus();
    }
  }

  return (
    <Dialog open onOpenChange={(_, data) => { if (!data.open) close(); }}>
      <DialogSurface className="bom-columns-dialog">
        <DialogBody className="bom-columns-body">
          <DialogTitle>{t('bom.columnsTitle')}</DialogTitle>
          <DialogContent className="bom-columns-content">
            <ol className="bom-column-options" role="list" ref={list}>
              {columns.map((column, index) => {
                const label = t(`bom.${column}`);
                const from = columns.indexOf(drag.current?.column);
                const marker = dropTarget === index && from !== index
                  ? from < index ? 'after' : 'before'
                  : undefined;
                return (
                  <li key={column} tabIndex={0}
                    data-column={column} data-column-index={index}
                    data-selected={selected === column || undefined} data-drop={marker}
                    onClick={() => setSelected(column)}
                    onFocus={() => setSelected(column)}>
                    <span className="bom-column-grip" aria-hidden="true"
                      onPointerDown={(event) => {
                        if (event.button !== 0 || drag.current) return;
                        event.preventDefault();
                        setSelected(column);
                        drag.current = { column, pointerId: event.pointerId };
                        event.currentTarget.setPointerCapture(event.pointerId);
                      }}
                      onPointerMove={(event) => {
                        if (drag.current?.pointerId !== event.pointerId) return;
                        const bounds = list.current?.getBoundingClientRect();
                        if (bounds && event.clientX >= bounds.left && event.clientX <= bounds.right) {
                          if (event.clientY >= bounds.top && event.clientY < bounds.top + 24) list.current.scrollTop -= 12;
                          if (event.clientY <= bounds.bottom && event.clientY > bounds.bottom - 24) list.current.scrollTop += 12;
                        }
                        setDropTarget(targetRow(event));
                      }}
                      onPointerUp={(event) => {
                        if (drag.current?.pointerId !== event.pointerId) return;
                        const target = targetRow(event);
                        if (target !== undefined) move(column, target);
                        stopDrag();
                      }}
                      onLostPointerCapture={stopDrag}
                    >
                      <ReOrderDotsVerticalRegular />
                    </span>
                    <span className="bom-column-label">{label}</span>
                    <span className="bom-column-actions">
                      <Button appearance="subtle" size="small" icon={<ArrowUpRegular />}
                        aria-label={t('bom.moveColumnUp', { column: label })}
                        disabled={index === 0} onClick={() => move(column, index - 1)} />
                      <Button appearance="subtle" size="small" icon={<ArrowDownRegular />}
                        aria-label={t('bom.moveColumnDown', { column: label })}
                        disabled={index === columns.length - 1} onClick={() => move(column, index + 1)} />
                      <Button appearance="subtle" size="small" icon={<DeleteRegular />}
                        aria-label={uiText("Remove {{value0}}", { value0: label })}
                        onClick={(event: React.MouseEvent<HTMLButtonElement>) => {
                          event.stopPropagation();
                          remove(column, index);
                        }} />
                    </span>
                  </li>
                );
              })}
            </ol>
            <div>
              <Menu>
                <MenuTrigger disableButtonEnhancement>
                  <Button ref={add} appearance="subtle" icon={<AddRegular />} disabled={!available.length}>
                    {t('bom.addColumn')}
                  </Button>
                </MenuTrigger>
                <MenuPopover>
                  <MenuList>
                    {available.map((column) => (
                      <MenuItem key={column} onClick={() => {
                        setColumns((previous) => [...previous, column]);
                        setSelected(column);
                      }}>
                        {t(`bom.${column}`)}
                      </MenuItem>
                    ))}
                  </MenuList>
                </MenuPopover>
              </Menu>
            </div>
          </DialogContent>
          <DialogActions>
            <Button onClick={close}>{t('common.cancel')}</Button>
            <Button appearance="primary" disabled={!columns.length} onClick={() => {
              close();
              void dispatch(generateBom(columns));
            }}>
              {t('bom.generate')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
