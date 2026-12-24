import { NetlistWorkerState } from './netlistState';
import { analyseLayout, composeLayout, optimiseLayout, type LayoutChange, type LayoutOptions } from '../layout';
import { isBetterRedraw } from '../layout/compose';
import type { dsnDrawing, dsnSheet } from '../model/dsnDrawing';
import { verifyNativeLayout } from '../layout/verifyNativeLayout';

interface WorkerRequest {
  id: number;
  command: string;
  payload?: any;
}

interface WorkerResponse {
  id: number;
  ok: boolean;
  data?: any;
  error?: string;
}

interface LayoutProposal {
  changes: LayoutChange[];
  connectivityPreserved: boolean;
  stopped?: string;
  symbols?: dsnSheet['symbols'];
  verified?: boolean;
  reason?: string;
}

const state = new NetlistWorkerState();

let layoutFonts: Promise<unknown>;
function loadLayoutFonts() {
  // Worker canvases have their own font set; match the editor's bundled faces.
  return layoutFonts ??= Promise.all([
    ['Arial', new URL('../../styles/fonts/LiberationSans-Regular.ttf', import.meta.url)],
    ['Courier New', new URL('../../styles/fonts/LiberationMono-Regular.ttf', import.meta.url)],
    ['Times New Roman', new URL('../../styles/fonts/LiberationSerif-Regular.ttf', import.meta.url)],
  ].map(async ([family, url]) => {
    const face = await new FontFace(String(family), `url("${url}")`).load();
    (globalThis as unknown as { fonts: FontFaceSet }).fonts.add(face);
  }));
}

onmessage = async function (event: MessageEvent<WorkerRequest>) {
  const request = event.data;
  // Development tooling can send unrelated messages to module workers.
  // Only messages belonging to our request protocol may reach the dispatcher.
  if (
    !request ||
    !Number.isInteger(request.id) ||
    typeof request.command !== 'string'
  ) return;

  const response: WorkerResponse = {
    id: request.id,
    ok: true,
  };

  try {
    switch (request.command) {
      case 'compose-layout':
      case 'auto-layout': {
        const entered = performance.now();
        await loadLayoutFonts();
        const fontsReady = performance.now();
        const { sheet, drawing, options = {} }: {
          sheet: dsnSheet; drawing?: dsnDrawing; options?: LayoutOptions;
        } = request.payload;
        const selected = options.selectedIds && new Set(options.selectedIds);
        const locked = new Set(options.lockedIds);
        let verifyMs = 0;
        const verify = (proposal: LayoutProposal, lockLooseEnds: boolean): LayoutProposal => {
          if (!drawing || !proposal.connectivityPreserved || !proposal.changes.length) return proposal;
          const verificationStarted = performance.now();
          const escapes = proposal.changes.some(({ id, before }) =>
            before && (locked.has(id) || (selected && !selected.has(id))));
          const result = escapes ? { ok: false, reason: 'fixed-boundary' } as const : verifyNativeLayout(
            drawing, sheet, proposal.changes, proposal.symbols, lockLooseEnds,
          );
          verifyMs += performance.now() - verificationStarted;
          return result.ok === true
            ? { ...proposal, verified: true }
            : { changes: [], connectivityPreserved: false, reason: result.reason };
        };

        if (request.command === 'compose-layout') {
          const result = composeLayout(sheet, options);
          response.data = result.ok === true
            ? verify({ changes: result.changes, connectivityPreserved: true, stopped: result.stopped }, true)
            : { changes: [], connectivityPreserved: false, reason: result.reason };
        } else {
          const count = sheet.items.filter((item) => item.NodeName === 'symbol').length;
          const timeLimit = count <= 25 ? 1100 : count <= 100 ? 2500 : 6500;
          const tidy = optimiseLayout(sheet, drawing ? {
            balancePhases: true, ...options,
            remainingBudget: () => 1 - (performance.now() - fontsReady) / timeLimit,
          } : options);
          const proposal = verify({
            changes: tidy.changes,
            connectivityPreserved: tidy.connectivityPreserved,
            stopped: tidy.stopped,
            symbols: tidy.sheet.symbols === sheet.symbols ? undefined
              : Object.fromEntries(Object.entries(tidy.sheet.symbols).filter(
                ([id, definition]) => definition !== sheet.symbols[id],
              )),
          }, false);
          response.data = proposal;

          // High strength can try a fresh arrangement. Keep the verified local
          // improvement if the alternative fails or adds a readability problem.
          if (drawing && options.disturbance === 'high' && count && proposal.reason !== 'attachments') {
            try {
              const redraw = composeLayout(sheet, { ...options, timeLimitMs: Math.min(timeLimit, 1600) });
              if (redraw.ok === true && redraw.changes.length && isBetterRedraw(
                redraw.analysis, analyseLayout(proposal.verified ? tidy.sheet : sheet, options, true),
              )) {
                const alternative = verify({
                  changes: redraw.changes, connectivityPreserved: true, stopped: redraw.stopped,
                }, true);
                if (alternative.verified) response.data = alternative;
              }
            } catch {
              // An optional redraw failure leaves the local result available.
            }
          }
        }
        response.data.timings = {
          fontsMs: fontsReady - entered, searchMs: performance.now() - fontsReady - verifyMs, verifyMs,
        };
        break;
      }
      case 'netlist-init':
        response.data = state.init(request.payload.drawing);
        break;
      case 'netlist-update':
        response.data = state.update(
          request.payload.sheets || [],
          request.payload.removedSheets || [],
        );
        break;
      case 'netlist-get':
        response.data = state.get();
        break;
      case 'netlist-calculate':
        response.data = new NetlistWorkerState().init(request.payload.drawing);
        break;
      case 'netlist':
        // Backward compatibility command
        response.data = state.init(request.payload);
        break;
      default:
        response.ok = false;
        response.error = `Unknown worker command: ${request.command}`;
        break;
    }
  } catch (e) {
    response.ok = false;
    response.error = e instanceof Error ? e.message : 'Unknown worker error';
  }

  postMessage(response);
};
