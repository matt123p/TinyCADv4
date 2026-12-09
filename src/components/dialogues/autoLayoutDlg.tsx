import React, { useEffect, useId, useRef, useState } from 'react';
import { useSelector, useStore } from 'react-redux';
import { useTranslation } from 'react-i18next';
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface,
  DialogTitle, Field, Radio, RadioGroup, Spinner,
} from '@fluentui/react-components';
import { docDrawing } from '../../state/undo/undo';
import { activeSheet } from '../../state/stores/docStoreReducer';
import { actionCancelDialog } from '../../state/dispatcher/AppDispatcher';
import { DocActionTypes, type ApplyAutoLayout } from '../../state/actions/docActions';
import { LayoutChange, LayoutOptions } from '../../layout/types';
import { trackFeature } from '../../io/analytics';
import { dsnDrawing, dsnSheet } from '../../model/dsnDrawing';
import { applyLayoutChanges } from '../../layout/applyLayout';
import LayoutPreview from './layoutPreview';

interface Preview {
  source: dsnSheet;
  sourceDrawing: dsnDrawing;
  hierarchyRevision?: number;
  sheet: dsnSheet;
  changes: LayoutChange[];
  symbols?: ApplyAutoLayout['symbols'];
}

export default function AutoLayoutDialog() {
  const { t } = useTranslation();
  const descriptionId = useId();
  const store = useStore<docDrawing>();
  const sheet = useSelector((state: docDrawing) => activeSheet(state.docStore.present));
  const selectedIds = useSelector((state: docDrawing) => state.docStore.present.view._selected_array);
  const hasSelection = sheet?.items.some((item) =>
    selectedIds.includes(item._id) &&
    ['symbol', 'wire', 'label', 'power', 'noconnect', 'junction'].includes(item.NodeName),
  );
  const [scope, setScope] = useState(hasSelection ? 'selected' : 'whole');
  const [mode, setMode] = useState('tidy');
  const [disturbance, setDisturbance] = useState<LayoutOptions['disturbance']>('medium');
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<Preview>(null);
  const worker = useRef<Worker | null>(null);
  useEffect(() => () => {
    worker.current?.terminate();
    worker.current = null;
  }, []);

  const close = () => {
    worker.current?.terminate();
    worker.current = null;
    store.dispatch(actionCancelDialog());
  };
  const stale = ({ source, sourceDrawing, hierarchyRevision }: Omit<Preview, 'sheet' | 'changes'>) => {
    const current = store.getState().docStore.present;
    return current.drawing !== sourceDrawing || current.hierarchyRevision !== hierarchyRevision ||
      activeSheet(current) !== source || !!current.editSymbol || !!current.editLibrary;
  };
  const discardStale = () => {
    setPreview(null);
    setMessage(t('autoLayout.sheetChanged'));
  };
  const apply = () => {
    if (!preview || stale(preview)) {
      discardStale();
      return;
    }
    const { source, sourceDrawing, hierarchyRevision, changes, symbols } = preview;
    store.dispatch({
      type: DocActionTypes.ApplyAutoLayout, source, sourceDrawing, hierarchyRevision, changes, symbols,
    });
    close();
  };
  const failureMessage = (reason?: string) => {
    switch (reason) {
      case 'attachments': return t('autoLayout.attachments', { defaultValue: 'Layout is unavailable on sheets with bus or hierarchy attachments.' });
      case 'fixed-boundary': return t('autoLayout.fixedBoundary', { defaultValue: 'Fixed connections prevent this arrangement. Try selecting the connected wires as well.' });
      case 'routing': return t('autoLayout.routingFailed', { defaultValue: 'No clear route was found for the new arrangement.' });
      case 'quality': return t('autoLayout.quality', { defaultValue: 'The new arrangement would add a drawing conflict.' });
      case 'identity': return t('autoLayout.identity', { defaultValue: 'Layout could not match component references or physical pins uniquely.' });
      case 'budget': return t('autoLayout.timedOut', { defaultValue: 'Layout reached its time limit. Try a smaller selection.' });
      case 'electrical':
      case 'native': return t('autoLayout.electrical', { defaultValue: 'The proposed layout failed the native connectivity check.' });
      default: return t('autoLayout.failed');
    }
  };
  const go = () => {
    if (running || worker.current || !sheet || (scope === 'selected' && !hasSelection)) return;
    const source = sheet;
    const { drawing: sourceDrawing, hierarchyRevision } = store.getState().docStore.present;
    const snapshot = { source, sourceDrawing, hierarchyRevision };
    setMessage('');
    setPreview(null);
    setRunning(true);
    try {
      // Reuse the worker entry point, with an independent instance for cancellation.
      const job = new Worker(new URL('../../web-worker/main.ts', import.meta.url), { type: 'module' });
      worker.current = job;
      const finish = () => {
        job.terminate();
        worker.current = null;
        setRunning(false);
      };
      job.onerror = () => {
        if (worker.current !== job) return;
        finish();
        setMessage(failureMessage());
      };
      job.onmessage = (event: MessageEvent<{
        ok: boolean; data?: { changes: LayoutChange[]; connectivityPreserved: boolean; symbols?: ApplyAutoLayout['symbols']; reason?: string; stopped?: string; verified?: boolean };
      }>) => {
        if (worker.current !== job) return;
        const result = event.data.data;
        finish();
        if (stale(snapshot)) {
          discardStale();
          return;
        }
        if (!event.data.ok || !result?.connectivityPreserved || !result.changes) {
          setMessage(failureMessage(result?.reason));
          return;
        }
        if (!result.changes.length) {
          setMessage(result.stopped === 'budget' ? failureMessage('budget') : t('autoLayout.noChanges'));
          return;
        }
        let previewId = 0;
        const proposal = result.verified && applyLayoutChanges(
          sourceDrawing, source, result.changes, result.symbols, () => --previewId,
        );
        if (!proposal) {
          setMessage(failureMessage());
          return;
        }
        setPreview({ ...snapshot, sheet: proposal, changes: result.changes, symbols: result.symbols });
        if (result.stopped === 'budget')
          setMessage(t('autoLayout.partial', { defaultValue: 'The time limit was reached. You can apply the last verified layout.' }));
      };
      job.postMessage({
        id: 0,
        command: mode === 'compose' ? 'compose-layout' : 'auto-layout',
        payload: {
          sheet: source,
          drawing: sourceDrawing,
          options: { ...(mode === 'tidy' ? { disturbance } : {}), ...(scope === 'selected' ? { selectedIds } : {}) },
        },
      });
      trackFeature('advanced_feature_used', { feature_name: 'auto_layout' });
    } catch {
      worker.current?.terminate();
      worker.current = null;
      setRunning(false);
      setMessage(t('autoLayout.failed'));
    }
  };

  return (
    <Dialog open modalType="non-modal" onOpenChange={(_, data) => { if (!data.open) close(); }}>
      <DialogSurface style={preview ? { maxWidth: 820 } : undefined}>
        <DialogBody>
          <DialogTitle>{t('autoLayout.title')}</DialogTitle>
          <DialogContent>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <p>{t('autoLayout.explanation')}</p>
              <Field label={t('autoLayout.mode', { defaultValue: 'Mode' })}>
                <RadioGroup aria-label={t('autoLayout.mode', { defaultValue: 'Mode' })} value={mode} disabled={running} onChange={(_, data) => {
                  setMode(data.value); setPreview(null); setMessage('');
                }}>
                  <Radio value="tidy" label={t('autoLayout.tidy', { defaultValue: 'Tidy existing layout' })} />
                  <Radio value="compose" label={t('autoLayout.compose', { defaultValue: 'Compose schematic' })} />
                </RadioGroup>
              </Field>
              <Field label={t('autoLayout.scope')}>
                <RadioGroup aria-label={t('autoLayout.scope')} value={scope} disabled={running}
                  onChange={(_, data) => { setScope(data.value); setPreview(null); setMessage(''); }}>
                  <Radio value="whole" label={t('autoLayout.wholeSheet')} />
                  <Radio value="selected" label={t('autoLayout.selectedItems')} disabled={!hasSelection} />
                </RadioGroup>
              </Field>
              {mode === 'tidy' && <Field label={t('autoLayout.disturbance')}>
                <RadioGroup aria-label={t('autoLayout.disturbance')} value={disturbance} disabled={running}
                  onChange={(_, data) => {
                    setDisturbance(data.value as LayoutOptions['disturbance']); setPreview(null); setMessage('');
                  }}>
                  {[
                    { value: 'high', label: t('autoLayout.high'), description: t('autoLayout.highDescription') },
                    { value: 'medium', label: t('autoLayout.medium'), description: t('autoLayout.mediumDescription') },
                    { value: 'low', label: t('autoLayout.low'), description: t('autoLayout.lowDescription') },
                  ].map((level) => (
                    <div key={level.value}>
                      <Radio value={level.value} label={level.label}
                        aria-describedby={`${descriptionId}-${level.value}`} />
                      <div id={`${descriptionId}-${level.value}`}
                        style={{ marginLeft: 36, marginTop: -4, marginBottom: 8, fontSize: 12, lineHeight: '18px' }}>
                        {level.description}
                      </div>
                    </div>
                  ))}
                </RadioGroup>
              </Field>}
              <p>{t('autoLayout.undoNote')}</p>
              {running && <Spinner size="small" label={t('autoLayout.running')} />}
              {message && <p role="status">{message}</p>}
              {preview && <LayoutPreview before={preview.source} after={preview.sheet} types={preview.sourceDrawing.netlistTypes}
                labels={[t('autoLayout.original', { defaultValue: 'Original' }), t('autoLayout.proposed', { defaultValue: 'Verified preview' })]} />}
            </div>
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" disabled={running || !sheet || (!preview && scope === 'selected' && !hasSelection)}
              onClick={preview ? apply : go}>
              {preview ? t('common.apply', { defaultValue: 'Apply' }) : t('autoLayout.preview', { defaultValue: 'Preview' })}
            </Button>
            <Button appearance="secondary" onClick={close}>{t('common.cancel')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
