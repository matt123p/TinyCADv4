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
      if (status !== 'checked' && !(name === 'Thermal and zone integrity' && status === 'not applicable'))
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
  const results: RouteCandidate['results'] = [];
  const update = (phase: RoutingProgress['phase'], remaining: number) =>
    progress({ phase, attempted: results.length, remaining });
  update('Preparing', 0);
  validateBoard(board);
  const inputDigest = await routingDigest(board, request);
  const baseline = await checkBoard(board, kernel);
  verifyRouteChecks(baseline, baseline);
  let current = board;
  let groups = routeGroups(board, kernel);
  const initial = openConnections(groups);
  const include = (w: OpenConnection) => scope.kind === 'connection' ? w.id === scope.id :
    scope.kind === 'remaining' || scope.nets.includes(w.netId);
  const total = initial.filter(include).length;
  if (!total) throw new Error('No open connections in this selection.');
  const attempted = new Set<string>();
  let visits = 0;
  let report = baseline;
  const exhausted = () => visits >= 120000 || performance.now() - started >= 12000;
  while (!exhausted() && !stopped() && results.length < 128) {
    const wires = openConnections(groups).filter(include);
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
    results.push({ wire, reason: connected ? undefined : stopped() ? 'Stopped' : exhausted() ? 'Search limit reached' : reason });
    if (scope.kind === 'connection') break;
  }
  const remaining = openConnections(groups);
  const joined = scope.kind === 'connection' ? Number(current !== board) : total - remaining.filter(include).length;
  const addedTracks = current.tracks?.slice(board.tracks?.length ?? 0) ?? [];
  const addedVias = current.vias?.slice(board.vias?.length ?? 0) ?? [];
  const lengthNm = addedTracks.reduce((sum,t) => sum + Math.hypot(t.end.x - t.start.x, t.end.y - t.start.y), 0);
  return {
    request, boardId: board.boardId, revision: board.revision, engine: routingEngine,
    inputDigest, outputDigest: await routingDigest(current, request),
    edit: { kind: 'route', addedTracks, addedVias, removedTrackIds: [] },
    results, joined, total, lengthNm, remaining, visits, stopped: stopped() || exhausted(),
    findings: report.issues.filter(i => i.code !== 'open').map(i => i.code),
    elapsedMs: performance.now() - started,
  };
}
