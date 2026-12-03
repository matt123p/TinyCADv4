import React, { useState } from 'react';
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface,
  DialogTitle, Field, Input, Radio, RadioGroup } from '@fluentui/react-components';
import { useTranslation } from 'react-i18next';
import { defaultBoardViewSettings } from '../../pcb/board';
import type { BoardViewSettings } from '../../pcb/board';

const normalGrid = defaultBoardViewSettings.gridNm;
const fineGrid = normalGrid / 2;
const unitNm = { mm: 1_000_000, in: 25_400_000 };

export default function BoardSettingsDialog({ settings, onApply, onClose }: {
  settings: BoardViewSettings;
  onApply(settings: BoardViewSettings): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const [showGrid, setShowGrid] = useState(settings.showGrid);
  const [snapToGrid, setSnapToGrid] = useState(settings.snapToGrid);
  const [units, setUnits] = useState(settings.units);
  const [spacing, setSpacing] = useState(settings.gridNm === normalGrid ? 'normal' :
    settings.gridNm === fineGrid ? 'fine' : 'custom');
  const [custom, setCustom] = useState(String(settings.gridNm / unitNm[units]));
  const customNm = Math.round(Number(custom) * unitNm[units]);
  const gridNm = spacing === 'normal' ? normalGrid : spacing === 'fine' ? fineGrid : customNm;
  const valid = Number.isSafeInteger(gridNm) && gridNm > 0 && gridNm <= 500_000_000;

  return <Dialog open onOpenChange={(_, { open }) => { if (!open) onClose(); }}>
    <DialogSurface>
      <DialogBody>
        <DialogTitle>{t('dialogues.settings.title')}</DialogTitle>
        <DialogContent style={{ display: 'flex', flexDirection: 'column', rowGap: 10 }}>
          <strong>{t('dialogues.settings.grid')}</strong>
          <Checkbox label={t('dialogues.settings.showGrid')} checked={showGrid}
            onChange={(_, { checked }) => setShowGrid(checked === true)} />
          <Checkbox label={t('dialogues.settings.snapToGrid')} checked={snapToGrid}
            onChange={(_, { checked }) => setSnapToGrid(checked === true)} />
          <Field label={t('dialogues.settings.gridSpacing')}>
            <RadioGroup value={spacing} onChange={(_, { value }) => setSpacing(value)}>
              <Radio value="normal" label={t('dialogues.settings.normalGridSpacing')} />
              <Radio value="fine" label={t('dialogues.settings.fineGridSpacing')} />
              <Radio value="custom" label={t('dialogues.settings.userGridSpacing')} />
            </RadioGroup>
          </Field>
          <Input aria-label={t('dialogues.settings.userGridSpacing')} type="number" step="any"
            value={spacing === 'custom' ? custom : String(gridNm / unitNm[units])}
            disabled={spacing !== 'custom'} onChange={(_, { value }) => setCustom(value)} />
          <Field label={t('dialogues.settings.units')}>
            <RadioGroup value={units} onChange={(_, { value }) => {
              const next = value === 'in' ? 'in' : 'mm';
              if (Number.isFinite(customNm)) setCustom(String(customNm / unitNm[next]));
              setUnits(next);
            }}>
              <Radio value="mm" label={t('dialogues.settings.millimeters')} />
              <Radio value="in" label={t('dialogues.settings.inches')} />
            </RadioGroup>
          </Field>
        </DialogContent>
        <DialogActions>
          <Button appearance="primary" disabled={!valid} onClick={() => onApply({ showGrid, snapToGrid, gridNm, units })}>
            {t('common.ok')}
          </Button>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>;
}
