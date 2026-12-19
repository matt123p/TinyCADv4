import { digest } from '../util/sha256';
import { validateBoard } from './board';
import type { BoardDocument } from './board';
import type { BoardRoutingEdit } from './boardRouting';
import { applyBoardRoutingEdit } from './boardRouting';
import type { OpenConnection } from './autoRoutePlan';
import type { AutoRouteSettings } from './autoRouteSearch';

export type RoutingScope = { kind: 'connection'; id: string } | { kind: 'selected'; nets: string[] } | { kind: 'remaining' };
export interface RoutingRequest {
  job: string;
  session: string;
  scope: RoutingScope;
  settings: AutoRouteSettings;
}
export interface RoutingProgress {
  phase: 'Preparing' | 'Searching' | 'Refilling' | 'Checking';
  attempted: number;
  remaining: number;
}
export type RoutingEdit = Extract<BoardRoutingEdit, { kind: 'route' }>;
export interface RouteCandidate {
  request: RoutingRequest;
  boardId: string;
  revision: number;
  engine: string;
  inputDigest: string;
  outputDigest: string;
  edit: RoutingEdit;
  results: { wire: OpenConnection; reason?: string }[];
  remaining: OpenConnection[];
  total: number;
  joined: number;
  lengthNm: number;
  visits: number;
  elapsedMs: number;
  findings: string[];
  stopped: boolean;
}
export const routingEngine = 'tinycad-grid-1';

// STEP meshes are irrelevant to copper checks and may be larger than the board.
export function routingInput(board: BoardDocument): BoardDocument {
  const { modelAssets, ...rest } = board;
  if (!modelAssets?.length) return board;
  return { ...rest, footprintDefinitions: board.footprintDefinitions?.map(({ models, ...definition }) => definition) };
}

export function routingDigest(board: BoardDocument, request: RoutingRequest) {
  return digest(new TextEncoder().encode(JSON.stringify({ board: routingInput(board), request, engine: routingEngine })));
}

export async function acceptRoutes(board: BoardDocument, request: RoutingRequest, result: RouteCandidate) {
  if (!result.joined || result.engine !== routingEngine || board.boardId !== result.boardId ||
      board.revision !== result.revision || JSON.stringify(request) !== JSON.stringify(result.request) ||
      result.inputDigest !== await routingDigest(board, request)) throw new Error('This preview is out of date. Route again.');
  if (result.edit.kind !== 'route' || result.edit.removedTrackIds.length)
    throw new Error('A suggestion cannot replace existing copper.');
  const next = validateBoard(applyBoardRoutingEdit(board, result.edit));
  if (await routingDigest(next, request) !== result.outputDigest) throw new Error('The checked geometry has changed.');
  return next;
}
