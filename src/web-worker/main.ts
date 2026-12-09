import { NetlistWorkerState } from './netlistState';
import { composeLayout, optimiseLayout, type LayoutChange } from '../layout';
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
        const { sheet, drawing, options = {} } = request.payload;
        const compose = request.command === 'compose-layout';
        if (compose) {
          const result = composeLayout(sheet, options);
          response.data = result.ok === true
            ? { changes: result.changes, connectivityPreserved: true, stopped: result.stopped }
            : { changes: [], connectivityPreserved: false, reason: result.reason };
        } else {
          const count = sheet.items.filter((item: { NodeName: string }) => item.NodeName === 'symbol').length;
          const timeLimit = count <= 25 ? 500 : count <= 100 ? 1500 : 6500;
          const result = optimiseLayout(sheet, drawing ? {
            ...options, remainingBudget: () => 1 - (performance.now() - fontsReady) / timeLimit,
          } : options);
          response.data = {
            changes: result.changes,
            connectivityPreserved: result.connectivityPreserved,
            stopped: result.stopped,
            symbols: result.sheet.symbols === sheet.symbols ? undefined
              : Object.fromEntries(Object.entries(result.sheet.symbols).filter(
                ([id, definition]) => definition !== sheet.symbols[id],
              )),
          };
        }
        const searched = performance.now();
        // Legacy callers can request a sheet-only proposal. The editor sends
        // its complete snapshot and only enables Apply for a native roundtrip.
        if (drawing && response.data.connectivityPreserved && response.data.changes.length) {
          const selected = options.selectedIds && new Set(options.selectedIds);
          const locked = new Set(options.lockedIds);
          const escapes = response.data.changes.some(({ id, before }: LayoutChange) =>
            before && (locked.has(id) || (selected && !selected.has(id))));
          const verified = escapes ? { ok: false, reason: 'fixed-boundary' } : verifyNativeLayout(
            drawing, sheet, response.data.changes, response.data.symbols, compose,
          );
          if (verified.ok === true) response.data.verified = true;
          else response.data = { changes: [], connectivityPreserved: false, reason: verified.reason };
        }
        response.data.timings = {
          fontsMs: fontsReady - entered, searchMs: searched - fontsReady,
          verifyMs: performance.now() - searched,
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
