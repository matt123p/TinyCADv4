import { nativeSimulation } from '../io/workspace/capabilities';
import type { dsnDrawing } from '../model/dsnDrawing';
import { NetlistWorkerState } from '../web-worker/netlistState';
import { defaultSetup, newIdentity, type AnalysisDefinition } from '../simulation/contracts';
import { checkSpiceComponents } from '../simulation/diagnostics';
import { prepareSpiceDeck } from '../simulation/deck';
import { createSimulationSheet } from '../simulation/document';
import { startEngine, type EngineJob } from '../simulation/engine';
import type { ToolResult } from './types';

type SimulationArgs = {
  sheet?: number;
  analysis?: Partial<AnalysisDefinition>;
  signals?: string[];
};

function setupFor(drawing: dsnDrawing, args: SimulationArgs) {
  const stored = args.sheet === undefined
    ? drawing.sheets.find((sheet) => sheet.kind === 'simulation')
    : drawing.sheets[args.sheet - 1];
  if (args.sheet !== undefined && !stored?.simulation)
    throw new Error('Choose a Simulation sheet.');
  const setup = stored?.simulation ?? defaultSetup();
  return { ...setup,
    analysis: { ...setup.analysis, ...args.analysis },
    signals: args.signals ?? setup.signals,
  };
}

const circuitNetlist = (drawing: dsnDrawing) =>
  new NetlistWorkerState().init({ ...drawing,
    sheets: drawing.sheets.filter((sheet) => sheet.kind !== 'simulation') });

export function configureSimulation(drawing: dsnDrawing, args: SimulationArgs) {
  const setup = setupFor(drawing, args);
  const index = args.sheet === undefined
    ? drawing.sheets.findIndex((sheet) => sheet.kind === 'simulation') : args.sheet - 1;
  const sheets = [...drawing.sheets];
  if (index < 0) {
    const base = sheets.find((sheet) => sheet.kind !== 'simulation');
    if (!base) throw new Error('Create a schematic sheet first.');
    sheets.push({ ...createSimulationSheet(base, 'Simulation'), simulation: setup });
  } else sheets[index] = { ...sheets[index], simulation: setup };
  return { drawing: { ...drawing, sheets }, sheet: index < 0 ? sheets.length : index + 1 };
}

type VectorSummary = { name: string; first?: number; last?: number; min?: number; max?: number;
  firstImaginary?: number; lastImaginary?: number };

export function simulateDrawing(drawing: dsnDrawing, args: SimulationArgs, signal: AbortSignal): Promise<ToolResult> {
  const setup = setupFor(drawing, args);
  const netlist = circuitNetlist(drawing);
  const errors = checkSpiceComponents(netlist, setup, drawing.spiceModelPacks);
  if (errors.length)
    return Promise.resolve({ error: true, data: { state: 'failed', diagnostics: errors.slice(0, 25) } });
  const { deck, files } = prepareSpiceDeck(netlist, setup, drawing.spiceModelPacks);
  const xspice = [deck, ...Object.values(files)].some((text) => /^\s*A\S*\s/im.test(text));
  if (xspice && !nativeSimulation())
    throw new Error('Run this XSPICE circuit in TinyCAD Desktop. The browser engine supports analogue SPICE.');
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    let job: EngineJob;
    let finished = false;
    let log = '';
    let solverError = '';
    let engine: unknown;
    const plots: { samples: number; vectors: VectorSummary[] }[] = [];
    const cleanup = () => {
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      job?.dispose();
    };
    const abort = () => {
      cleanup();
      reject(signal.reason ?? new DOMException('Stopped', 'AbortError'));
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve({ error: true, data: { state: 'failed', error: 'Solver time limit reached.', log } });
    }, 60_000);
    signal.addEventListener('abort', abort, { once: true });
    try {
      job = startEngine({ runId: newIdentity(), deck, files, maxBytes: 8 * 1024 * 1024 }, (event) => {
        if (finished) return;
        if (event.type === 'ready') engine = event.info;
        if (event.type === 'log') {
          log = (log + event.message + '\n').slice(-4000);
          if (/^(?:stderr\s+)?(?:Error(?:[:\s])|Fatal|doAnalyses:|.*(?:simulation.*aborted|timestep too small))/i.test(event.message))
            solverError ||= event.message.slice(0, 400);
        }
        if (event.type === 'vectors')
          plots.push({ samples: 0, vectors: event.names.slice(0, 24).map((name) => ({ name })) });
        if (event.type === 'data') {
          const plot = plots.at(-1);
          if (!plot) return;
          plot.samples += event.rows.length;
          for (const [rowIndex, row] of event.rows.entries()) for (const [index, item] of plot.vectors.entries()) {
            const value = row[index];
            if (!Number.isFinite(value)) continue;
            item.first ??= value;
            item.last = value;
            item.min = Math.min(item.min ?? value, value);
            item.max = Math.max(item.max ?? value, value);
            const imaginary = event.imaginary?.[rowIndex]?.[index];
            if (Number.isFinite(imaginary)) {
              item.firstImaginary ??= imaginary;
              item.lastImaginary = imaginary;
            }
          }
        }
        if (event.type === 'finished') {
          cleanup();
          const failed = event.state !== 'complete' || !!solverError || !plots.some(({ samples }) => samples);
          resolve({
            error: failed,
            data: { state: failed ? (event.state === 'stopped' ? 'stopped' : 'failed') : 'complete',
              analysis: setup.analysis.kind, engine, xspice, log,
              ...(failed ? { error: event.error || solverError || 'The solver produced no numerical samples.' } : { plots }),
            },
          });
        }
      });
      if (finished) job.dispose();
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}
