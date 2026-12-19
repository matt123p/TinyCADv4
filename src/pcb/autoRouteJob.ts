import type { BoardDocument } from './board';
import { validateBoard } from './board';
import { checkBoard } from './boardChecks';
import type { BoardCheckReport } from './boardChecks';
import type { PolygonKernel } from './polygonKernel';
import type { BoardFinding } from './boardFindings';
import { connectionPairs, openConnections, routeGroups } from './autoRoutePlan';
import type { ConnectionGroup, OpenConnection } from './autoRoutePlan';
import { searchConnection } from './autoRouteSearch';
import { routingDigest, routingEngine } from './autoRouteCandidate';
import type { RouteCandidate, RoutingProgress, RoutingRequest } from './autoRouteCandidate';

function issueKey(finding: BoardFinding) {
  if (finding.code === 'open' || finding.code === 'bare-open-bridged')
    return 'open:' + finding.objects[0];
  const { code, ruleIds, objects, severity, result, layers, boundsNm, location, measurement } = finding;
  return JSON.stringify({ code, ruleIds, objects, severity, result, layers, boundsNm, location, measurement });
}

export function verifyRouteChecks(before: BoardCheckReport, after: BoardCheckReport) {
  for (const report of [before, after]) {
    for (const name of ['Physical connectivity', 'Copper clearance, edges, track width and via ring',
      'Routed outline and cutouts', 'Drills and slots', 'Thermal and zone integrity']) {
      const status = report.coverage.find(entry => entry.check === name)?.status;
      if (status !== 'checked' && !(['Thermal and zone integrity', 'Drills and slots'].includes(name) && status === 'not applicable'))
        throw new Error('Cannot verify ' + name + '.');
    }
  }
  const existing = new Map<string, number>();
  for (const item of before.issues) existing.set(issueKey(item), (existing.get(issueKey(item)) ?? 0) + 1);
  for (const item of after.issues) {
    const key = issueKey(item);
    if (!existing.get(key)) throw new Error('New finding · ' + item.message);
    existing.set(key, existing.get(key) - 1);
  }
}

function keptGroups(before: ConnectionGroup[], after: ConnectionGroup[], wire: OpenConnection) {
  const groups = new Map(after.flatMap(g => g.terminals.map(t => [t, g] as const)));
  return groups.has(wire.from) && groups.get(wire.from) === groups.get(wire.to) &&
    before.every(group => group.terminals.every(t => groups.get(t)?.netId === group.netId &&
      groups.get(t) === groups.get(group.terminals[0])));
}

export async function runAutoRoute(board: BoardDocument, kernel: PolygonKernel, request: RoutingRequest,
  progress: (p: RoutingProgress) => void = () => {}, stopped: () => boolean = () => false): Promise<RouteCandidate> {
  const started = performance.now();
  const { scope, settings } = request;
  const layers = settings.layers ?? board.copperLayers.map(l => l.id);
  let attempts = 0;
  const update = (phase: RoutingProgress['phase'], remaining: number) =>
    progress({ phase, attempted: attempts, remaining });
  update('Preparing', 0);
  validateBoard(board);
  const inputDigest = await routingDigest(board, request);
  const baseline = await checkBoard(board, kernel);
  verifyRouteChecks(baseline, baseline);
  const original = routeGroups(board, kernel);
  const initial = openConnections(original);
  const include = (w: OpenConnection) => scope.kind === 'connection' ? w.id === scope.id :
    scope.kind === 'remaining' || scope.nets.includes(w.netId);
  const total = initial.filter(include).length;
  if (!total) throw new Error('No open connections in this selection.');
  let visits = 0;
  const exhausted = () => visits >= 120000 || attempts >= 128 || performance.now() - started >= 12000;

  async function pass(reverse: boolean) {
    let current = board;
    let groups = original;
    let report = baseline;
    const attempted = new Set<string>();
    const results: RouteCandidate['results'] = [];
    while (!exhausted() && !stopped()) {
      const exits = new Map(groups.flatMap(g => {
        const count = new Set(g.contacts.filter(c => layers.includes(c.layer)).map(c => c.layer)).size;
        return g.terminals.map(t => [t, count] as const);
      }));
      const cost = (w: OpenConnection) => exits.get(w.from) * exits.get(w.to);
      const wires = openConnections(groups).filter(include).sort((a,b) => cost(a) - cost(b));
      if (reverse) wires.reverse();
      const wire = wires.find(w => !attempted.has(w.id));
      if (!wire) break;
      attempted.add(wire.id);
      update('Searching', wires.length);
      const pairs = connectionPairs(groups, wire, layers);
      let reason = pairs.length ? 'No legal path found' : 'No contacts on the chosen layers';
      let connected = false;
      for (const { start, end } of pairs) {
        // Give the disposable worker a chance to receive Stop and review.
        await new Promise(resolve => setTimeout(resolve, 0));
        if (exhausted() || stopped()) break;
        try {
          const path = searchConnection(current, kernel, wire.netId, start, end,
            { ...settings, maxVisits: Math.min(settings.maxVisits ?? 10000, 120000 - visits) });
          visits += path.visited;
          if (path.status !== 'routed') {
            if (path.status === 'budget') reason = 'Search limit reached';
            continue;
          }
          update('Refilling', wires.length);
          const next = routeGroups(path.board, kernel);
          if (!keptGroups(groups, next, wire)) {
            reason = 'The new copper did not make a verified connection';
            continue;
          }
          update('Checking', wires.length);
          const checked = await checkBoard(path.board, kernel);
          verifyRouteChecks(baseline, checked);
          report = checked;
          current = path.board;
          groups = next;
          connected = true;
          break;
        } catch (error) {
          reason = error instanceof Error ? error.message : String(error);
        }
      }
      attempts++;
      results.push({ wire, reason: connected ? undefined : stopped() ? 'Stopped' : exhausted() ? 'Search limit reached' : reason });
      if (scope.kind === 'connection') break;
    }
    const remaining = openConnections(groups);
    const joined = scope.kind === 'connection' ? Number(current !== board) : total - remaining.filter(include).length;
    const addedTracks = current.tracks?.slice(board.tracks?.length ?? 0) ?? [];
    const addedVias = current.vias?.slice(board.vias?.length ?? 0) ?? [];
    const lengthNm = addedTracks.reduce((sum,t) => sum + Math.hypot(t.end.x - t.start.x, t.end.y - t.start.y), 0);
    return { current, remaining, joined, addedTracks, addedVias, lengthNm, report, results };
  }
  // A second order may get past a bottleneck. It always starts at the frozen input.
  let best = await pass(false);
  if (total > 1 && best.joined < total && !exhausted() && !stopped()) {
    const retry = await pass(true);
    if (retry.joined > best.joined || retry.joined === best.joined && (
        retry.addedVias.length < best.addedVias.length || retry.addedVias.length === best.addedVias.length && (
          retry.lengthNm < best.lengthNm || retry.lengthNm === best.lengthNm && retry.addedTracks.length < best.addedTracks.length)))
      best = retry;
  }
  const { current, remaining, joined, addedTracks, addedVias, lengthNm, report, results } = best;
  for (const wire of remaining.filter(include)) {
    if (!results.some(r => r.wire.id === wire.id))
      results.push({ wire, reason: stopped() ? 'Stopped' : 'Search limit reached' });
  }
  return {
    request, boardId: board.boardId, revision: board.revision, engine: routingEngine,
    inputDigest, outputDigest: await routingDigest(current, request),
    edit: { kind: 'route', addedTracks, addedVias, removedTrackIds: [] },
    results, joined, total, lengthNm, remaining, visits, stopped: stopped() || exhausted(),
    findings: report.issues.filter(i => i.code !== 'open').map(i => i.code),
    elapsedMs: performance.now() - started,
  };
}
