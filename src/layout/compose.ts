import { dsnSheet } from '../model/dsnDrawing';
import { DocItem, DocItemTypes as T, dsnSymbol } from '../model/dsnItem';
import { analyseLayout } from './analyse';
import { placeCompose } from './composePlacement';
import { ComposeProblem, extractComposeProblem } from './composeProblem';
import { composedWire, routeCompose } from './composeRouting';
import { ObstructedRouter } from './visibilityRoute';
import { nativeTopology } from './equivalence';
import { optimiseLayout } from './optimise';
import { LayoutAnalysis, LayoutChange, LayoutOptions } from './types';

export type ComposeResult =
  | {
      ok: true;
      sheet: dsnSheet;
      changes: LayoutChange[];
      analysis: LayoutAnalysis;
      candidates: number;
      stopped: 'converged' | 'budget';
    }
  | {
      ok: false;
      reason: 'attachments' | 'fixed-boundary' | 'routing' | 'quality' | 'electrical' | 'identity' | 'budget' | 'cancelled';
      candidates: number;
    };

export interface ComposeOptions extends Pick<LayoutOptions,
  'selectedIds' | 'lockedIds' | 'grid' | 'pinLead' | 'cancelled'> {
  /** Internal comparison with the generic connectivity-based placement. */
  placement?: 'circuit' | 'generic';
  /** Maximum number of different placements/routing orders to verify. */
  maxCandidates?: number;
  timeLimitMs?: number;
}

const hardFaults = (analysis: LayoutAnalysis) => {
  const m = analysis.metrics;
  return [m.bodyCollisions, m.wireBodyCollisions, m.overlaps, m.pinExitViolations,
    m.diagonalSegments, m.junctionIssues, m.textCollisions];
};

/** A fresh arrangement must earn its extra movement through a visible improvement. */
export function isBetterRedraw(candidate: LayoutAnalysis, current: LayoutAnalysis) {
  const readability = (analysis: LayoutAnalysis) => {
    const { crossings, labelOverhangs, powerOrientationIssues } = analysis.metrics;
    return [...hardFaults(analysis), crossings, labelOverhangs, powerOrientationIssues];
  };
  const next = readability(candidate), old = readability(current);
  const { bends, wireLength, area } = candidate.metrics;
  const baseline = current.metrics;
  const noticeablyShorter = wireLength < baseline.wireLength * 0.85;
  const noticeablySmaller = area < baseline.area * 0.8 && wireLength <= baseline.wireLength;
  return next.every((value, index) => value <= old[index]) &&
    (next.some((value, index) => value < old[index]) || bends < baseline.bends ||
      (bends === baseline.bends && (noticeablyShorter || noticeablySmaller)));
}

function prefer(a: LayoutAnalysis, b: LayoutAnalysis) {
  const scores = ({ metrics: m }: LayoutAnalysis) => [
    m.crossings, m.labelOverhangs, m.powerOrientationIssues, m.bends, m.wireLength, m.area,
  ];
  const left = scores(a), right = scores(b);
  const index = left.findIndex((value, i) => Math.abs(value - right[i]) > 1e-6);
  return index !== -1 && left[index] < right[index];
}

/** Both placement experiments and the editor compile through the same router. */
export function routeComposePlacement(
  source: dsnSheet,
  problem: ComposeProblem,
  placed: dsnSymbol[],
  available: () => boolean,
  reverse = false,
  obstructed?: ObstructedRouter,
) {
  const order = [...problem.islands].sort((a, b) =>
    (reverse ? 1 : -1) * (a.terminals.length - b.terminals.length));
  const routes = routeCompose(problem, placed, order, available, obstructed);
  if (!routes) return null;
  const fixedIds = new Set(problem.fixed.map((item) => item._id));
  const fixedDots = new Set(problem.fixed.flatMap((item) => item.NodeName === T.Junction ? [item.point.join(',')] : []));
  const positions = new Map(placed.map((symbol) => [symbol._id, symbol]));
  const items: DocItem[] = source.items.flatMap((item) =>
    positions.has(item._id) ? [positions.get(item._id)] : fixedIds.has(item._id) ? [item] : [],
  );
  let nextId = Math.max(0, ...source.items.map((item) => item._id));
  for (const { island, edges, dots } of routes) {
    for (const edge of edges) items.push(composedWire(++nextId, edge, island.netType));
    for (const p of dots) {
      if (fixedDots.has(p.join(','))) continue;
      items.push({ _id: ++nextId, NodeName: T.Junction, point: p });
    }
  }
  return { ...source, items };
}

/**
 * Produce an editable native candidate. The editor verifies the transaction
 * through native serialization before it offers Apply.
 */
export function composeLayout(source: dsnSheet, options: ComposeOptions = {}): ComposeResult {
  const begin = performance.now();
  const current = () => performance.now() - begin < (options.timeLimitMs ?? 1600);
  const available = () => !options.cancelled?.() && current();
  let candidates = 0;
  if (options.cancelled?.()) return { ok: false, reason: 'cancelled', candidates };
  let problem: ComposeProblem, original: string;
  try {
    problem = extractComposeProblem(source, options);
    if (!problem) return { ok: false, reason: 'attachments', candidates };
    if (!problem.movable.length) return { ok: false, reason: 'fixed-boundary', candidates };
    original = nativeTopology(source);
  } catch (error) {
    return { ok: false, reason: error instanceof Error && error.message.startsWith('ambiguous-')
      ? 'identity' : 'electrical', candidates };
  }
  const equivalent = (sheet: dsnSheet) => {
    try {
      return nativeTopology(sheet) === original;
    } catch {
      return false;
    }
  };
  const { grid } = problem;
  const reference = hardFaults(analyseLayout(source, options, true));
  const old = new Map(source.items.map((item) => [item._id, item]));
  const labelIds = source.items.flatMap((item) => item.NodeName === T.Label && item.which === 0 &&
    (!options.selectedIds || options.selectedIds.includes(item._id)) && !options.lockedIds?.includes(item._id)
    ? [item._id] : []);
  let best: Extract<ComposeResult, { ok: true }>;
  let badTopology = false;
  let badQuality = false;
  const combinations = [
    { gap: 8, reverse: 0 }, { gap: 11, reverse: 0 },
    { gap: 8, reverse: 1 }, { gap: 15, reverse: 1 },
  ].slice(0, options.maxCandidates ?? 4);
  for (const { gap, reverse } of combinations) {
    if (!available()) break;
    candidates++;
    const placed = placeCompose(problem, Math.max(40, gap * grid), options.placement !== 'generic', reverse ? -1 : 1);
    if (!placed) continue;
    let sheet = routeComposePlacement(source, problem, placed, available, !!reverse);
    if (!sheet) continue;
    if (!equivalent(sheet)) {
      badTopology = true;
      continue;
    }
    let analysis = analyseLayout(sheet, options, true);
    if (labelIds.length && analysis.metrics.labelOverhangs && available()) {
      const lettering = optimiseLayout(sheet, {
        phases: ['net-labels'], selectedIds: labelIds, maxPasses: 1,
        maxEvaluations: Math.min(100, labelIds.length * 20), cancelled: () => !available(),
      });
      if (lettering.changes.length && equivalent(lettering.sheet)) {
        sheet = lettering.sheet;
        analysis = analyseLayout(sheet, options, true);
      }
    }
    if (hardFaults(analysis).some((value, index) => value > reference[index])) {
      badQuality = true;
      continue;
    }
    if (best && !prefer(analysis, best.analysis)) continue;
    const proposed = new Map(sheet.items.map((item) => [item._id, item]));
    const changes = [...new Set([...old.keys(), ...proposed.keys()])].flatMap((id) => {
      const before = old.get(id), after = proposed.get(id);
      return before === after ? [] : [{ id, before, after }];
    });
    best = { ok: true, sheet, changes, analysis, candidates, stopped: 'converged' };
  }
  if (options.cancelled?.()) return { ok: false, reason: 'cancelled', candidates };
  if (best) return { ...best, candidates, stopped: current() ? 'converged' : 'budget' };
  return { ok: false, reason: !current() ? 'budget' : badTopology ? 'electrical' : badQuality ? 'quality' :
    problem.fixed.some((item) => item.NodeName === T.Wire) ? 'fixed-boundary' : 'routing', candidates };
}
