import { uiText } from "../../i18n/uiText";
import { useUiTextLanguage } from "../../i18n/useUiTextLanguage";
import React, { useState } from 'react';
import { TraceDefinition } from '../../simulation/traces';
export function DerivedTraces({
  signals,
  traces,
  change,
}: {
  signals: string[];
  traces: TraceDefinition[];
  change: (traces: TraceDefinition[]) => void;
}) {
  useUiTextLanguage();
  const [name, setName] = useState(uiText('Differential voltage')),
    [left, setLeft] = useState(''),
    [right, setRight] = useState('0'),
    [operation, setOperation] =
      useState<TraceDefinition['operation']>('subtract');
  return (
    <details>
      <summary>{uiText("Differential voltage, gain and power traces")}</summary>
      <p>{uiText("Subtract two node voltages for a differential probe; divide output by input for gain; multiply voltage by branch current for signed device power. Current direction follows SPICE pin order.")}</p>
      {traces.map((trace, index) => (
        <div key={index}>
          {trace.name}: {trace.left}{' '}
          {trace.operation === 'subtract'
            ? '−'
            : trace.operation === 'divide'
            ? '÷'
            : '×'}{' '}
          {trace.right}{' '}
          <button onClick={() => change(traces.filter((_, i) => i !== index))}>{uiText("Remove trace")}</button>
        </div>
      ))}
      <div
        style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '12px 0' }}
      >
        <label>
           {uiText("Name")} <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
           {uiText("Left")}{' '}
          <select value={left} onChange={(e) => setLeft(e.target.value)}>
            <option value="">{uiText("Choose signal")}</option>
            {signals.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
           {uiText("Operation")}{' '}
          <select
            value={operation}
            onChange={(e) =>
              setOperation(e.target.value as TraceDefinition['operation'])
            }
          >
            <option value="subtract">{uiText("Subtract")}</option>
            <option value="divide">{uiText("Divide (gain)")}</option>
            <option value="multiply">{uiText("Multiply (power)")}</option>
          </select>
        </label>
        <label>
           {uiText("Right")}{' '}
          <select value={right} onChange={(e) => setRight(e.target.value)}>
            {['0', ...signals].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <button
          disabled={!name || !left || traces.length >= 16}
          onClick={() => change([...traces, { name, left, right, operation }])}
        >{uiText("Add trace")}</button>
      </div>
    </details>
  );
}
