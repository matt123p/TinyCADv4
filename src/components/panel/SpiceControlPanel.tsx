import { uiText } from "../../i18n/uiText";
import { useUiTextLanguage } from "../../i18n/useUiTextLanguage";
﻿import React, { Dispatch, useEffect, useState } from 'react';
import {
  Button,
  Checkbox,
  Field,
  Input,
  Select,
  Textarea,
} from '@fluentui/react-components';
import { dsnSymbol } from '../../model/dsnItem';
import { dsnDrawing } from '../../model/dsnDrawing';
import {
  SourceConfig,
  SpiceControl,
  controlTemplate,
  probeResult,
  readControl,
  sourcePreview,
} from '../../simulation/controls';
import { Waveform } from '../simulation/LazyWaveform';
import { useInstrumentAcquisition } from '../simulation/useInstrumentAcquisition';

import { parseQuantity } from '../../simulation/numbers';
import { actionSymbolShow } from '../../state/dispatcher/AppDispatcher';

const sourceFields: Record<
  SourceConfig['waveform'],
  [keyof SourceConfig, string][]
> = {
  dc: [],
  sine: [
    ['offset', 'Offset'],
    ['amplitude', 'Amplitude'],
    ['frequency', 'Frequency (Hz)'],
    ['phase', 'Phase (°)'],
    ['delay', 'Delay (s)'],
    ['damping', 'Damping (1/s)'],
  ],
  pulse: [
    ['low', 'Low level'],
    ['high', 'High level'],
    ['delay', 'Delay (s)'],
    ['rise', 'Rise time (s)'],
    ['fall', 'Fall time (s)'],
    ['width', 'Pulse width (s)'],
    ['period', 'Period (s)'],
  ],
  triangle: [
    ['low', 'Low level'],
    ['high', 'High level'],
    ['delay', 'Delay (s)'],
    ['period', 'Period (s)'],
  ],
  pwl: [],
  exponential: [
    ['low', 'Initial level'],
    ['high', 'Pulsed level'],
    ['riseDelay', 'Rise delay (s)'],
    ['riseTau', 'Rise time constant (s)'],
    ['fallDelay', 'Fall delay (s)'],
    ['fallTau', 'Fall time constant (s)'],
  ],
  fm: [
    ['offset', 'Offset'],
    ['amplitude', 'Amplitude'],
    ['frequency', 'Carrier frequency (Hz)'],
    ['modulationFrequency', 'Modulation frequency (Hz)'],
    ['modulationIndex', 'Modulation index'],
  ],
};

export function SpiceControlPanel({
  symbol,
  drawing,
  dispatch,
}: {
  symbol: dsnSymbol;
  drawing: dsnDrawing;
  dispatch: Dispatch<any>;
}) {
  useUiTextLanguage();
  const selectedControl = readControl(symbol);
  const config =
    selectedControl?.kind === 'instrument' ? undefined : selectedControl;
  const [selectedRun, setSelectedRun] = useState('');
  const {
    available,
    chosen,
    net,
    fresh,
    checking,
    data: acquisitionData,
  } = useInstrumentAcquisition(drawing, selectedRun);
  useEffect(() => setSelectedRun(''), [available[0]?.run.id]);
  if (!config) return null;
  const change = (patch: Partial<SpiceControl> | Partial<SourceConfig>) =>
    dispatch({
      type: 'simulation/configure-control',
      config: { ...config, ...patch },
    });
  let error = '';
  try {
    controlTemplate(config);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const preview =
    config.kind === 'source' && !error ? sourcePreview(config) : undefined;
  const data =
    config.kind === 'probe' && chosen && acquisitionData
      ? probeResult(net, symbol, acquisitionData)
      : undefined;
  const field = (key: keyof SourceConfig, label: string) =>
    config.kind === 'source' && (
      <Field key={key} label={uiText(label)} size="small">
        <Input
          size="small"
          value={String(config[key])}
          onChange={(_, d) => change({ [key]: d.value })}
        />
      </Field>
    );
  const ref = symbol.text.find((f) => f.description === 'Ref')?.value;
  const visibility = (description: string, label: string) => {
    const index = symbol.text.findIndex((field) => field.description === description);
    if (index < 0) return null;
    return (
      <Checkbox
        label={label}
        checked={symbol.text[index].show}
        onChange={() => dispatch(actionSymbolShow(index))}
      />
    );
  };
  return (
    <div
      style={{
        display: 'flex',
        height: '100%',
        overflow: 'auto',
        padding: 12,
        gap: 24,
        boxSizing: 'border-box',
        flexWrap: 'wrap',
      }}
    >
      <section style={{ flex: '1 1 420px', minWidth: 280 }}>
        <strong>
          {ref} —{' '}
          {config.kind === 'probe'
            ? uiText("Probe")
            : config.kind === 'controlled'
            ? uiText("Controlled source")
            : uiText("Source settings")}
        </strong>
        {symbol._symbol.uid?.endsWith('-v1') && (
          <Button
            size="small"
            style={{ marginLeft: 12 }}
            onClick={() => dispatch({ type: 'simulation/compact-control' })}
          >{uiText("Use compact symbol")}</Button>
        )}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
            gap: '8px 12px',
            marginTop: 8,
          }}
        >
          <Field label={uiText("Reference")} size="small">
            <Input
              size="small"
              value={ref}
              onChange={(_, d) =>
                dispatch({
                  type: 'simulation/control-reference',
                  value: d.value,
                })
              }
            />
          </Field>
          {config.kind === 'source' && (
            <>
              <Field label={uiText("Source type")} size="small">
                <Select
                  size="small"
                  value={config.type}
                  onChange={(_, d) =>
                    change({ type: d.value as SourceConfig['type'] })
                  }
                >
                  <option value="voltage">{uiText("Voltage (V)")}</option>
                  <option value="current">{uiText("Current (A)")}</option>
                </Select>
              </Field>
              <Field label={uiText("Signal type")} size="small">
                <Select
                  size="small"
                  value={config.waveform}
                  onChange={(_, d) =>
                    change({ waveform: d.value as SourceConfig['waveform'] })
                  }
                >
                  <option value="dc">{uiText("DC / constant")}</option>
                  <option value="sine">{uiText("Sine")}</option>
                  <option value="pulse">{uiText("Square / pulse")}</option>
                  <option value="triangle">{uiText("Triangle")}</option>
                  <option value="pwl">{uiText("Piecewise linear")}</option>
                  <option value="exponential">{uiText("Exponential")}</option>
                  <option value="fm">{uiText("Frequency modulation")}</option>
                </Select>
              </Field>
              {field(
                'dc',
                `DC operating point (${config.type === 'voltage' ? 'V' : 'A'})`,
              )}
              {(sourceFields[config.waveform] || []).map(([key, label]) =>
                field(key, label),
              )}
              {config.waveform === 'pwl' && (
                <Field
                  label={uiText("Time (s) / level ({{value0}}), one pair per line", { value0: (config.type === 'voltage' ? 'V' : 'A') })}
                  size="small"
                  style={{ gridColumn: '1 / -1' }}
                >
                  <Textarea
                    size="small"
                    rows={3}
                    value={config.points}
                    onChange={(_, d) => change({ points: d.value })}
                  />
                </Field>
              )}
              {field('acMagnitude', uiText("AC amplitude"))}
              {field('acPhase', uiText("AC phase (°)"))}
            </>
          )}
          {config.kind === 'controlled' && (
            <>
              <Field label={uiText("Type")} size="small">
                <Select
                  size="small"
                  value={config.type}
                  onChange={(_, d) =>
                    change({ type: d.value as 'voltage' | 'current' })
                  }
                >
                  <option value="voltage">{uiText("Voltage-controlled voltage (E)")}</option>
                  <option value="current">{uiText("Voltage-controlled current (G)")}</option>
                </Select>
              </Field>
              <Field
                label={
                  config.type === 'voltage'
                    ? uiText("Gain (V/V)")
                    : uiText("Transconductance (A/V)")
                }
                size="small"
              >
                <Input
                  size="small"
                  value={config.gain}
                  onChange={(_, d) => change({ gain: d.value })}
                />
              </Field>
            </>
          )}
          {config.kind === 'probe' && (
            <>
              <Field label={uiText("Measure")} size="small">
                <Select
                  size="small"
                  value={config.mode}
                  onChange={(_, d) =>
                    change({
                      mode: d.value as 'voltage' | 'differential' | 'current',
                    })
                  }
                >
                  <option value="voltage">{uiText("Voltage to ground")}</option>
                  <option value="differential">{uiText("Differential voltage")}</option>
                  <option value="current">{uiText("Series current")}</option>
                </Select>
              </Field>
              <Checkbox
                label={uiText("Reverse polarity")}
                checked={config.invert}
                onChange={(_, d) => change({ invert: !!d.checked })}
              />
              <Field
                label={uiText("Simulation result")}
                size="small"
                style={{ gridColumn: '1 / -1' }}
              >
                <Select
                  size="small"
                  value={chosen?.run.id || ''}
                  onChange={(_, d) => setSelectedRun(d.value)}
                >
                  {!available.length && (
                    <option value="">{uiText("Run a simulation first")}</option>
                  )}
                  {available.map(({ sheet, run }) => (
                    <option key={run.id} value={run.id}>
                      {sheet.name} / {run.analysis.kind} /{' '}
                      {new Date(run.created).toLocaleString()}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}
        </div>
        {config.kind !== 'probe' && (
          <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: 12, marginTop: 4 }}>
            {visibility('Ref', uiText('Show reference'))}
            {visibility('Name', uiText('Show value'))}
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        <p style={{ margin: '8px 0', fontSize: 12 }}>{config.kind === 'source'
            ? uiText("Levels are in {{value0}}. Prefixes such as m, u and k are accepted. AC settings apply to frequency response; the preview shows the transient waveform.", { value0: (config.type === 'voltage' ? 'volts' : 'amps') })
            : config.kind === 'controlled'
            ? uiText("Output + / −: pins 1 / 2. Control C+ / C−: pins 3 / 4. Connect all four pins.")
            : config.mode === 'current'
            ? uiText("Insert in series. Positive current flows from + to −. This probe is an ideal 0 V sensing source.")
            : config.mode === 'differential'
            ? uiText("Connect + and − to the two nets to compare. This probe draws no current.")
            : uiText("Connect the probe tip to the net to measure. The reference is node 0. This probe draws no current.")}</p>
      </section>
      <section style={{ flex: '1.5 1 360px', minWidth: 280 }}>
        {preview && (
          <>
            <strong>{uiText("Source waveform preview")}</strong>
            <Waveform data={preview} signals={['Source']} compact />
          </>
        )}
        {config.kind === 'controlled' && !error && (
          <>
            <strong>{uiText("Transfer characteristic")}</strong>
            <Waveform
              compact
              data={{
                scale: "Control voltage",
                log: '',
                vectors: [
                  { name: 'Control voltage', unit: 'V', real: [-1, 0, 1] },
                  {
                    name: 'Output',
                    unit: config.type === 'voltage' ? 'V' : 'A',
                    real: [
                      -parseQuantity(config.gain),
                      0,
                      parseQuantity(config.gain),
                    ],
                  },
                ],
              }}
              signals={['Output']}
            />
          </>
        )}
        {config.kind === 'probe' && (
          <>
            {data ? (
              <>
                <strong>{uiText("Probe output")}</strong>
                {!data.scale && (
                  <p>
                    {data.vectors.at(-1)?.real[0]?.toPrecision(7)}{' '}
                    {data.vectors.at(-1)?.unit}
                  </p>
                )}
                <Waveform
                  key={chosen.run.id + symbol._id}
                  data={data}
                  signals={[]}
                  compact
                />
              </>
            ) : (
              <p role="status">{!chosen
                  ? uiText("Run a simulation to see the probe output here.")
                  : checking
                  ? uiText("Checking result…")
                  : !fresh
                  ? uiText("The circuit has changed since this result. Run the simulation again.")
                  : uiText("No matching signal. Check probe connections and select a result containing the measured voltage or current.")}</p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
