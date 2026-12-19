import type { BoardDocument } from './board';
import { boardCopperGeometry } from './boardCopperGeometry';
import { openConnections, routeGroups } from './autoRoutePlan';
import type { CopperFeature } from './copper';
import type { BoardPoint } from './geometry';
import type { PolygonKernel } from './polygonKernel';

export interface BoardAirwire {
  netId: string;
  start: BoardPoint;
  end: BoardPoint;
}

export function boardAirwires(
  board: BoardDocument,
  kernel: PolygonKernel,
  fills?: readonly CopperFeature[],
  geometry = boardCopperGeometry(board, { includeApertures: false }),
): BoardAirwire[] {
  return openConnections(routeGroups(board, kernel, geometry, fills ? { fills } : undefined));
}
