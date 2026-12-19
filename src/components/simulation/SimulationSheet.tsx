import { workspaceNative } from '../../io/workspace/capabilities';
import { uiText } from "../../i18n/uiText";
import { useUiTextLanguage } from "../../i18n/useUiTextLanguage";
import { DrcError } from '../../model/dsnDrawing';
import {
  checkSpiceComponents,
  locateSpiceErrors,
} from '../../simulation/diagnostics';
import { deriveTraces } from '../../simulation/traces';
import { DerivedTraces } from './DerivedTraces';
import './simulation.scss';
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Button,
  Input,
  Textarea,
  Tab,
  TabList,
  ToolbarButton,
} from '@fluentui/react-components';
import {
  PlayRegular,
  StopRegular,
  DeleteRegular,
  AddRegular,
} from '@fluentui/react-icons';
import { SimulationParameters } from './SimulationParameters';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { docDrawing } from '../../state/undo/undo';
import {
  SimulationSetup,
  AnalysisDefinition,
  AnalysisKind,
} from '../../simulation/contracts';
import { getResult } from '../../simulation/resultStore';
import {
  getSession,
  subscribeSession,
  runSimulation,
  stopSimulation,
  getSimulationDiagnosticsTarget,
  clearSimulationDiagnosticsTarget,
} from '../../simulation/session';
import { exportResult, download, measurements } from '../../simulation/export';
import { prepareSpiceDeck } from '../../simulation/deck';
import { NetlistWorkerState } from '../../web-worker/netlistState';
import { CircuitExplorer } from './CircuitExplorer';
import { useInstrumentAcquisition } from './useInstrumentAcquisition';

const analyses: [AnalysisKind, string][] = [
  ['op', 'Measure DC — Operating Point'],
  ['tran', 'Over time — Transient'],
  ['ac', 'Frequency response — AC'],
  ['dc', 'DC sweep'],
  ['noise', 'Noise'],
  ['tf', 'Transfer function'],
  ['pz', 'Pole-zero'],
];
const fieldStyle: React.CSSProperties = {
  display: 'flex',
  gap: 6,
  flexDirection: 'column',
  minWidth: 160,
};
const rowStyle: React.CSSProperties = {
  display: 'flex',
  gap: 16,
  flexWrap: 'wrap',
  margin: '12px 0',
  alignItems: 'end',
};

export function SimulationSheet({
  toolbarTarget,
}: {
  toolbarTarget: HTMLElement | null;
}) {
  useUiTextLanguage();
  const dispatch = useDispatch(),
    store = useStore<docDrawing>();
  const { drawing, selected } = useSelector((state: docDrawing) => ({
    drawing: state.docStore.present.drawing,
    selected: state.docStore.present.view.selected_sheet,
  }));
  const sheet = drawing.sheets[selected],
    setup = sheet.simulation;
  const [, refresh] = useState(0),
    [tab, setTab] = useState('setup'),
    [error, setError] = useState(''),
    [selectedRun, setSelectedRun] = useState(''),
    [deck, setDeck] = useState('');
  const [row, setRow] = useState(0),
    [modelName, setModelName] = useState('device.lib'),
    [modelText, setModelText] = useState('');
  useEffect(() => subscribeSession(() => refresh((n) => n + 1)), []);
  useEffect(() => {
    setSelectedRun('');
    setRow(0);
    setDeck('');
    setError('');
    setModelName('device.lib');
    setModelText('');
    setPlotIndex(0);
  }, [sheet.id]);
  const session = getSession(),
    running = !!session && session.sheetId === sheet.id;
  const run =
    setup.runs.find((r) => r.id === selectedRun) ||
    setup.runs[setup.runs.length - 1];
  useEffect(() => {
    setSelectedRun('');
    setPlotIndex(0);
  }, [setup.runs.at(-1)?.id]);
  const diagnosticsTarget = getSimulationDiagnosticsTarget();
  useEffect(() => {
    if (
      diagnosticsTarget?.documentId === drawing.documentId &&
      diagnosticsTarget.sheetId === sheet.id
    ) {
      setSelectedRun(diagnosticsTarget.runId || '');
      setTab('diagnostics');
      clearSimulationDiagnosticsTarget();
    }
  }, [diagnosticsTarget, drawing.documentId, sheet.id]);
  const originalData = running
    ? session.data
    : run?.dataState === 'available'
    ? getResult(run.id)
    : undefined;
  const [plotIndex, setPlotIndex] = useState(0);
  const plots = originalData
    ? [originalData, ...(originalData.plots || [])]
    : [];
  const derived = originalData
    ? deriveTraces(
        { ...(plots[plotIndex] || originalData), log: originalData.log },
        setup.traces || [],
      )
    : undefined;
  const data = derived?.data;
  const update = (patch: Partial<SimulationSetup>) =>
    dispatch({
      type: 'simulation/update',
      sheetId: sheet.id,
      setup: { ...setup, ...patch },
    });
  const analysis = (patch: Partial<AnalysisDefinition>) =>
    update({ analysis: { ...setup.analysis, ...patch } });
  const input = (key: keyof AnalysisDefinition, label: string) => (
    <label style={fieldStyle} key={key}>
      {uiText(label)}
      <Input
        size="small"
        value={String(setup.analysis[key])}
        disabled={running}
        onChange={(e) => analysis({ [key]: e.target.value })}
      />
    </label>
  );
  const reportDiagnostics = (errors: DrcError[]) => {
    if (
      store.getState().docStore.present.drawing.documentId !==
      drawing.documentId
    )
      return;
    dispatch({
      type: 'simulation/diagnostics',
      documentId: drawing.documentId,
      errors,
    });
  };
  const execute = async () => {
    setError('');
    setTab('diagnostics');
    const id = sheet.id,
      document = drawing;
    try {
      await runSimulation(
        drawing,
        id,
        setup,
        (result) => {
          const current = store.getState().docStore.present.drawing;
          // A completed run belongs only to the document and sheet it started in.
          if (current.documentId !== document.documentId) return;
          const target = current.sheets.find((s) => s.id === id);
          if (!target?.simulation) return;
          const prior = target.simulation.runs;
          dispatch({
            type: 'simulation/update',
            sheetId: id,
            setup: { ...target.simulation, runs: [...prior, result] },
          });
          setSelectedRun(result.id);
        },
        reportDiagnostics,
      );
    } catch (e) {
      setError(String(e));
      setTab('setup');
    }
  };
  const showDeck = async () => {
    let net;
    try {
      net = new NetlistWorkerState().init({
        ...drawing,
        sheets: drawing.sheets.filter((s) => s.kind !== 'simulation'),
      });
      const errors = checkSpiceComponents(net, setup, drawing.spiceModelPacks);
      if (errors.length) {
        reportDiagnostics(errors);
        setError(uiText("Correct the SPICE errors listed below."));
        return;
      }
      setDeck(prepareSpiceDeck(net, setup, drawing.spiceModelPacks).deck);
      reportDiagnostics([]);
      setTab('diagnostics');
    } catch (e) {
      reportDiagnostics(locateSpiceErrors(net, '', String(e)));
      setError(String(e));
    }
  };
  const addModel = () => {
    if (!/^[A-Za-z0-9_-]+\.(?:lib|cir|mod)$/i.test(modelName)) {
      setError(uiText("Use a simple .lib, .cir or .mod filename."));
      return;
    }
    update({ models: { ...setup.models, [modelName]: modelText } });
    setModelText('');
  };
  const selectedVectors =
    data?.vectors.filter(
      (v) =>
        v.name !== data.scale &&
        (!setup.signals.length || setup.signals.includes(v.name)),
    ) || [];
  const acquisition = useInstrumentAcquisition(drawing, run?.id || '');
  const fresh = acquisition.chosen?.run.id === run?.id && acquisition.fresh;
  const stale = !!run && !!originalData && !acquisition.checking && !fresh;
  const net = acquisition.net;
  const hasData = !!data?.vectors.some((v) => v.real.length);
  const tabs = [
    'setup',
    ...(hasData ? ['measurements', 'data'] : []),
    ...(setup.runs.length ? ['history', 'diagnostics'] : []),
  ];
  const activeTab = tabs.includes(tab) ? tab : 'setup';

  return (
    <section
      className="simulation-sheet"
      aria-label={uiText("Simulation sheet")}
      style={{
        flex: 1,
        minHeight: 0,
        overflow: 'hidden',
        padding: 0,
        background: 'var(--colorNeutralBackground1)',
        color: 'var(--colorNeutralForeground1)',
      }}
    >
      {toolbarTarget &&
        createPortal(
          <>
            <ToolbarButton
              icon={<PlayRegular />}
              disabled={!!session}
              onClick={execute}
            >{uiText("Run")}</ToolbarButton>
            <ToolbarButton
              icon={<StopRegular />}
              disabled={!running}
              onClick={stopSimulation}
            >{uiText("Stop")}</ToolbarButton>
          </>,
          toolbarTarget,
        )}
      {(running || stale) && (
        <div role="status" aria-live="polite" style={{ marginBottom: 12 }}>
          {running ? session.status : ''}
          {stale ? uiText("Circuit or settings changed since this run") : ''}
        </div>
      )}
      {error && (
        <div
          role="alert"
          style={{ padding: 12, border: '1px solid #c50f1f', marginBottom: 12 }}
        >
          {uiText(error)}
          <Button onClick={() => setError('')} aria-label={uiText("Dismiss error")}>
            ×
          </Button>
        </div>
      )}
      {run?.error && !running && (
        <p role="alert">
          {uiText(run.error)}{' '}
          <Button size="small" onClick={() => setTab('diagnostics')}>{uiText("View diagnostics")}</Button>
        </p>
      )}
      <TabList
        aria-label={uiText("Simulation views")}
        size="small"
        selectedValue={activeTab}
        onTabSelect={(_, data) => setTab(String(data.value))}
      >
        {tabs.map((name) => (
          <Tab key={name} value={name}>
            {name[0].toUpperCase() + name.slice(1)}
          </Tab>
        ))}
      </TabList>
      <div
        className="simulation-content"
        role="tabpanel"
        aria-label={activeTab}
      >
        {activeTab === 'measurements' && (
          <section style={{ marginBottom: 20 }}>
            <h3>{uiText("Named measurements")}</h3>
            <Button
              size="small"
              onClick={() => {
                setTab('setup');
                requestAnimationFrame(() =>
                  document
                    .getElementById('simulation-explorer')
                    ?.scrollIntoView({ block: 'start' }),
                );
              }}
            >{uiText("Edit measurements and requirements")}</Button>
            {run?.explorer ? (
              <table>
                <thead>
                  <tr>
                    <th>{uiText("Measurement")}</th>
                    <th>{uiText("Result")}</th>
                    <th>{uiText("Evidence")}</th>
                  </tr>
                </thead>
                <tbody>{run.explorer.measurements.map((result) => (
                    <tr key={result.id}>
                      <th>
                        {run.explorer.definitions.find(
                          (d) => d.id === result.id,
                        )?.name || result.id}
                      </th>
                      <td>{result.state === 'valid'
                          ? String((result.value.toPrecision(7))) + " " + String((result.unit))
                          : result.state}</td>
                      <td>{result.explanation}</td>
                    </tr>
                  ))}</tbody>
              </table>
            ) : (
              <p>{uiText("Define measurements in Circuit Explorer and run the analysis to capture results.")}</p>
            )}
            {run?.explorer && (
              <Button
                size="small"
                onClick={() =>
                  download(
                    'named-measurements.json',
                    JSON.stringify({ run, snapshot: run.explorer }, null, 2),
                    'application/json',
                  )
                }
              >{uiText("Export named measurements")}</Button>
            )}
          </section>
        )}
        <div hidden={activeTab !== 'setup'}>
          <div className="simulation-analysis">
            <TabList
              vertical
              size="small"
              aria-label={uiText("Analysis type")}
              selectedValue={setup.analysis.kind}
              onTabSelect={(_, data) =>
                analysis({ kind: data.value as AnalysisKind })
              }
            >{analyses.map(([value, label]) => (
                <Tab key={value} value={value} disabled={running}>{uiText(label)}</Tab>
              ))}</TabList>
            <fieldset
              disabled={running}
              className="simulation-analysis-settings"
            >
              <legend>
                {analyses.find(([kind]) => kind === setup.analysis.kind)?.[1]}
              </legend>
              <div style={rowStyle}>{input('temperature', uiText("Temperature (°C)"))}</div>
              {setup.analysis.kind === 'tran' && (
                <div style={rowStyle}>
                  {input('duration', uiText("Duration (e.g. 5ms)"))}
                  {input('maxStep', uiText("Maximum step (e.g. 10us)"))}
                  <label>
                    <input
                      type="checkbox"
                      checked={setup.analysis.initialConditions}
                      onChange={(e) =>
                        analysis({ initialConditions: e.target.checked })
                      }
                    />
                     {uiText("Use initial conditions without bias solve (UIC)")} </label>
                </div>
              )}
              {['ac', 'noise'].includes(setup.analysis.kind) && (
                <div style={rowStyle}>
                  {input('startFrequency', uiText("Start frequency (Hz)"))}
                  {input('stopFrequency', uiText("Stop frequency (Hz)"))}
                  <label style={fieldStyle}>
                     {uiText("Points per decade")} <input
                      type="number"
                      min="1"
                      max="10000"
                      value={setup.analysis.pointsPerDecade}
                      onChange={(e) =>
                        analysis({ pointsPerDecade: Number(e.target.value) })
                      }
                    />
                  </label>
                </div>
              )}
              {setup.analysis.kind === 'dc' && (
                <div style={rowStyle}>
                  {input('source', uiText("Source reference (e.g. V1)"))}
                  {input('sweepStart', uiText("Start value"))}
                  {input('sweepStop', uiText("Stop value"))}
                  {input('sweepStep', uiText("Step"))}
                </div>
              )}
              {['noise', 'tf', 'pz'].includes(setup.analysis.kind) && (
                <div style={rowStyle}>
                  {input(
                    'input',
                    setup.analysis.kind === 'pz'
                      ? uiText("Input node")
                      : uiText("Input source (e.g. V1)"),
                  )}
                  {input('output', uiText("Output node"))}
                  {input('reference', uiText("Reference node"))}
                </div>
              )}
              {setup.analysis.kind === 'ac' && (
                <p>{uiText("AC analysis uses each source’s AC amplitude, not its transient sine/pulse settings. Set AC 1 on the input source to read its transfer response directly.")}</p>
              )}
            </fieldset>
          </div>
          <details className="simulation-optional-section">
            <summary>
               {uiText("Experiment notes")}{' '}
              <span>{setup.instructions
                  ? uiText("View instructions")
                  : uiText("Add notes for this experiment")}</span>
            </summary>
            <label style={{ ...fieldStyle, maxWidth: 800 }}>
               {uiText("Instructions / experiment notes")} <Textarea
                resize="vertical"
                disabled={running}
                rows={2}
                value={setup.instructions}
                onChange={(e) => update({ instructions: e.target.value })}
              />
            </label>
          </details>
          <div className="simulation-setup-tables">
            <details className="simulation-optional-section">
              <summary>
                 {uiText("Parameters")}{' '}
                <span>{Object.keys(setup.parameters).length
                    ? uiText("{{value0}} defined", { value0: (Object.keys(setup.parameters).length) })
                    : uiText("Reuse named values in your circuit")}</span>
              </summary>
              <SimulationParameters
                parameters={setup.parameters}
                disabled={running}
                change={(parameters) => update({ parameters })}
              />
            </details>
            <details className="simulation-optional-section">
              <summary>
                 {uiText("SPICE models")}{' '}
                <span>{Object.keys(setup.models).length
                    ? uiText("{{value0}} attached", { value0: (Object.keys(setup.models).length) })
                    : uiText("Attach a device model when needed")}</span>
              </summary>
              <section
                className="simulation-models"
                aria-label={uiText("Attached SPICE models")}
              >
                <h3>{uiText("Attached SPICE models")}</h3>
                <table className="simulation-model-table">
                  <thead>
                    <tr>
                      <th>{uiText("Filename")}</th>
                      <th>{uiText("Size")}</th>
                      <th>
                        <Button
                          size="small"
                          appearance="subtle"
                          icon={<AddRegular />}
                          disabled={running}
                          onClick={() => {
                            setModelName('device.lib');
                            setModelText('');
                          }}
                        >{uiText("Add model")}</Button>
                      </th>
                    </tr>
                  </thead>
                  <tbody>{Object.entries(setup.models).map(([name, text]) => (
                      <tr key={name}>
                        <td>
                          <Button
                            size="small"
                            appearance="subtle"
                            onClick={() => {
                              setModelName(name);
                              setModelText(text);
                            }}
                          >
                            {name}
                          </Button>
                        </td>
                        <td>
                          {new TextEncoder()
                            .encode(text)
                            .length.toLocaleString()}{' '}
                           {uiText("bytes")} </td>
                        <td>
                          <Button
                            size="small"
                            appearance="subtle"
                            icon={<DeleteRegular />}
                            aria-label={uiText("Remove ") + name}
                            disabled={running}
                            onClick={() => {
                              const next = { ...setup.models };
                              delete next[name];
                              update({ models: next });
                            }}
                          />
                        </td>
                      </tr>
                    ))}</tbody>
                </table>
                <div className="simulation-model-editor">
                  <fieldset disabled={running}>
                    <label style={fieldStyle}>
                       {uiText("Filename")} <Input
                        size="small"
                        value={modelName}
                        onChange={(e) => setModelName(e.target.value)}
                      />
                    </label>
                    <label style={fieldStyle}>
                       {uiText("Model text")} <Textarea
                        resize="vertical"
                        rows={4}
                        value={modelText}
                        onChange={(e) => setModelText(e.target.value)}
                      />
                    </label>
                    <div className="simulation-model-actions">
                      <input
                        aria-label={uiText("Attach SPICE model file")}
                        type="file"
                        accept=".lib,.cir,.mod"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          if (file.size > 8 * 1024 * 1024) {
                            setError(uiText("Model exceeds 8 MiB."));
                            return;
                          }
                          setModelName(file.name);
                          setModelText(await file.text());
                        }}
                      />
                      <Button
                        size="small"
                        disabled={running || !modelText}
                        onClick={addModel}
                      >{uiText("Save model")}</Button>
                    </div>
                  </fieldset>
                </div>
              </section>
            </details>
          </div>
          <div id="simulation-explorer" style={{ marginTop: 24 }}>
            <CircuitExplorer
              key={sheet.id}
              drawing={drawing}
              sheet={sheet}
              net={net}
              data={data}
              acquisitionData={
                originalData
                  ? {
                      ...(plots[plotIndex] || originalData),
                      log: originalData.log,
                    }
                  : undefined
              }
              run={run}
              fresh={!running && !!data && fresh}
              checking={acquisition.checking}
              onAcquisition={setSelectedRun}
            />
          </div>
        </div>
        {['measurements', 'data'].includes(activeTab) && (
          <div>
            {plots.length > 1 && (
              <label>
                 {uiText("Result plot")}{' '}
                <select
                  value={plotIndex}
                  onChange={(e) => setPlotIndex(Number(e.target.value))}
                >{plots.map((plot, i) => (
                    <option key={i} value={i}>
                      {plot.scale
                        ? uiText("Spectrum / sweep")
                        : uiText("Integrated / scalar results")}{' '}
                      ({i + 1})
                    </option>
                  ))}</select>
              </label>
            )}
            {!data?.vectors.length ? (
              <p>{uiText("No numerical results yet. Configure the circuit and Run.")}</p>
            ) : (
              <>
                <details open style={{ margin: '12px 0' }}>
                  <summary>{uiText("Signals / probes")}</summary>
                  <p>{uiText("Select outputs to display. Current direction follows the device’s SPICE pin order. Empty selection shows all signals.")}</p>
                  <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                    {data.vectors
                      .filter((v) => v.name !== data.scale)
                      .map((v) => (
                        <label key={v.name}>
                          <input
                            type="checkbox"
                            checked={setup.signals.includes(v.name)}
                            onChange={(e) =>
                              update({
                                signals: e.target.checked
                                  ? [...setup.signals, v.name]
                                  : setup.signals.filter((s) => s !== v.name),
                              })
                            }
                          />
                          {v.name} [{v.unit}]
                        </label>
                      ))}
                  </div>
                </details>
                <DerivedTraces
                  signals={data.vectors
                    .filter((v) => v.name !== data.scale)
                    .map((v) => v.name)}
                  traces={setup.traces || []}
                  change={(traces) => update({ traces })}
                />
                {derived?.errors.map((message) => (
                  <p role="status" key={message}>
                    {message}
                  </p>
                ))}
                {activeTab === 'measurements' && (
                  <>
                    <p>{uiText("Statistics over the real component of all accepted samples (sample-weighted mean/RMS, not an AC RMS voltage measurement). Transient samples may be nonuniform.")}</p>
                    <table>
                      <thead>
                        <tr>
                          <th>{uiText("Signal")}</th>
                          <th>{uiText("Minimum")}</th>
                          <th>{uiText("Maximum")}</th>
                          <th>{uiText("Mean")}</th>
                          <th>RMS</th>
                          <th>{uiText("Peak–peak")}</th>
                          <th>{uiText("Unit")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedVectors
                          .filter((v) => v.real.length)
                          .map((v) => {
                            const m = measurements(v.real);
                            return (
                              <tr key={v.name}>
                                <th>{v.name}</th>
                                {Object.values(m).map((value, i) => (
                                  <td key={i}>{value.toPrecision(7)}</td>
                                ))}
                                <td>{v.unit}</td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                    <Button
                      onClick={() =>
                        download(
                          'measurements.json',
                          JSON.stringify(
                            selectedVectors
                              .filter((v) => v.real.length)
                              .map((v) => ({
                                signal: v.name,
                                unit: v.unit,
                                interval: uiText("all accepted samples"),
                                weighting: 'sample',
                                ...measurements(v.real),
                              })),
                            null,
                            2,
                          ),
                          'application/json',
                        )
                      }
                    >{uiText("Export measurements")}</Button>
                  </>
                )}
                {activeTab === 'data' && (
                  <>
                    <p>
                      {(data.vectors[0]?.real.length ?? 0).toLocaleString()}{' '}
                       {uiText("samples")} </p>
                    <div style={rowStyle}>
                      <Button
                        disabled={row === 0}
                        onClick={() => setRow(Math.max(0, row - 100))}
                      >{uiText("Previous 100")}</Button>
                      <span>
                         {uiText("Rows")} {row + 1}–
                        {Math.min(row + 100, data.vectors[0]?.real.length || 0)}
                      </span>
                      <Button
                        disabled={
                          row + 100 >= (data.vectors[0]?.real.length || 0)
                        }
                        onClick={() => setRow(row + 100)}
                      >{uiText("Next 100")}</Button>
                    </div>
                    <div style={{ overflow: 'auto' }}>
                      <table>
                        <thead>
                          <tr>
                            <th>{uiText("Sample")}</th>
                            {data.vectors.map((v) => (
                              <th key={v.name}>
                                {v.name} [{v.unit}]
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>{Array.from(
                            {
                              length: Math.max(
                                0,
                                Math.min(
                                  100,
                                  (data.vectors[0]?.real.length || 0) - row,
                                ),
                              ),
                            },
                            (_, i) => (
                              <tr key={i}>
                                <th>{row + i}</th>
                                {data.vectors.map((v) => (
                                  <td key={v.name}>
                                    {v.real[row + i]?.toPrecision(8)}
                                    {v.imaginary?.[row + i]
                                      ? " + j" + String((v.imaginary[row + i].toPrecision(
                                          8,
                                        )))
                                      : ''}
                                  </td>
                                ))}
                              </tr>
                            ),
                          )}</tbody>
                      </table>
                    </div>
                  </>
                )}
                {!running && run && (
                  <div style={rowStyle}>
                    <Button onClick={() => exportResult(run, data, 'csv')}>{uiText("Export CSV")}</Button>
                    <Button
                      onClick={() => exportResult(run, originalData, 'json')}
                    >{uiText("Export JSON")}</Button>
                    <Button
                      onClick={() =>
                        exportResult(
                          {
                            ...run,
                            samples: data.vectors[0]?.real.length || 0,
                          },
                          data,
                          'raw',
                        )
                      }
                    >{uiText("Export SPICE raw")}</Button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
        {activeTab === 'history' && (
          <div>
            <p>{uiText("Each run records its own settings and solver identity. Pin a compatible run to overlay as a dashed baseline.")}</p>
            {setup.runs.length === 0 ? (
              <p>{uiText("No runs yet.")}</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>{uiText("Acquisition")}</th>
                    <th>{uiText("Analysis")}</th>
                    <th>{uiText("State")}</th>
                    <th>{uiText("Data")}</th>
                    <th>{uiText("Actions")}</th>
                  </tr>
                </thead>
                <tbody>{[...setup.runs].reverse().map((r) => (
                    <tr key={r.id}>
                      <th>
                        <Button
                          onClick={() => {
                            setSelectedRun(r.id);
                            setRow(0);
                            setTab(
                              r.dataState === 'available' &&
                                getResult(r.id)?.vectors.some(
                                  (v) => v.real.length,
                                )
                                ? 'data'
                                : 'diagnostics',
                            );
                          }}
                        >
                          {new Date(r.created).toLocaleString()}
                        </Button>
                      </th>
                      <td>{r.analysis.kind}</td>
                      <td>
                        {r.state} · {r.samples}  {uiText("samples")} </td>
                      <td>{r.dataState}</td>
                      <td>
                        <Button
                          aria-pressed={r.pinned}
                          onClick={() =>
                            update({
                              runs: setup.runs.map((other) => ({
                                ...other,
                                pinned: other.id === r.id ? !r.pinned : false,
                              })),
                            })
                          }
                        >{r.pinned ? uiText("Unpin") : uiText("Pin baseline")}</Button>
                        <Button
                          disabled={running}
                          onClick={() =>
                            update({
                              analysis: { ...r.analysis },
                              parameters: { ...r.parameters },
                            })
                          }
                        >{uiText("Restore settings")}</Button>
                        <Button
                          disabled={r.dataState !== 'available'}
                          onClick={() =>
                            dispatch({
                              type: 'simulation/remove-results',
                              ids: [r.id],
                            })
                          }
                        >{uiText("Remove data")}</Button>
                      </td>
                    </tr>
                  ))}</tbody>
              </table>
            )}
          </div>
        )}
        {activeTab === 'diagnostics' && (
          <div>
            {run && (
              <p>
                 {uiText("Solver:")} {run.backend} · {run.buildId}
              </p>
            )}
            {workspaceNative ? <p>ngspice · XSPICE</p> : (
              <p>{uiText("Browser: isolated WebAssembly worker, analogue models. Electron: isolated native process with bundled XSPICE modules. Stop terminates the isolated solver and preserves accepted samples; pause and live controls are not exposed by these builds.")}</p>
            )}
            <Button onClick={showDeck}>{uiText("Generate circuit text")}</Button>
            {deck && (
              <>
                <Button
                  onClick={() => download('simulation.cir', deck, 'text/plain')}
                >{uiText("Export circuit")}</Button>
                <pre style={{ whiteSpace: 'pre-wrap' }}>{deck}</pre>
              </>
            )}
            <h3>{uiText("Solver log")}</h3>
            <pre style={{ whiteSpace: 'pre-wrap' }}>{originalData?.log ||
                run?.diagnosticLog ||
                run?.error ||
                uiText("No solver log for this acquisition.")}</pre>
          </div>
        )}
      </div>
    </section>
  );
}
