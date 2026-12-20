import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { BoardAirwire } from '../../pcb/boardAirwires';
import type { CopperFeature } from '../../pcb/copper';
import type { EmbeddedFootprint } from '../../pcb/boardAssets';
import type { BoardDocument, CopperLayer } from '../../pcb/board';
import { boardLayerById, placedBoardLayer } from '../../pcb/boardLayers';
import type { BoardLayerId, VisibleCopper } from '../../pcb/boardLayers';
import { copperBoardLayer, canPickOnLayers } from './boardLayerPicking';
import { boardCopperGeometry } from '../../pcb/boardCopperGeometry';
import type {
  boardPlacementView,
  placementPadTemplates,
} from '../../pcb/boardPlacement';
import { placeFootprintPoint } from '../../pcb/footprint';
import type { FootprintPlacement } from '../../pcb/footprint';
import { isBoardPoint, pointInPolygon, samePoint } from '../../pcb/geometry';
import BoardPlacementPreview from './BoardPlacementPreview';
import type { BoardPoint } from '../../pcb/geometry';
import type { ManualRoute } from '../../pcb/manualBoardRouting';
import { ScaledSvgText } from '../svg/ScaledSvgText';
import { svgCircle, svgLength, svgLengthTransform, svgTranslation } from '../svg/nanometreSvg';
import { SvgViewport, svgDrawingMatrix } from '../svg/SvgViewport';
import type { SvgViewportHandle } from '../svg/SvgViewport';
import TrackEditOverlay from './TrackEditOverlay';
import RouteDeletionOverlay from './RouteDeletionOverlay';
import type { BoardTrack, BoardVia } from '../../pcb/boardRouting';
import type { TrackEditPreview } from './TrackEditOverlay';
import { dimensionGeometry, dimensionText, snapMeasurementPoint } from '../../pcb/boardAnnotations';
import { routingSnapTargets, snapRouteTarget } from '../../pcb/routingSnap';
import type { RouteSnap } from '../../pcb/routingSnap';
import { FootprintPreviewDrawing } from '../projects/DeviceFootprintPreview';
import { artworkBounds, FootprintArtwork, PadShapeDrawing } from '../projects/FootprintArtwork';
import { footprintReference } from '../../pcb/boardReference';
import type { FootprintGraphic } from '../../pcb/footprintDetails';
import { resolveFootprintText } from '../../pcb/footprintText';
import { padShapePoints } from '../../pcb/padstack';
import { dragWirePoint, dragWireSegment } from '../../manipulators/dragWireSegment';
import { WireHighlight } from '../svg/Wire';
import { planTrackEdit, trackMidpoint } from '../../pcb/trackEdits';
import type { ManualTrackEdit } from '../../pcb/trackEdits';
import { SelectionMarquee } from '../svg/SelectionMarquee';
import { copperAreaGeometry, copperObjectLabels } from './boardCopperObjects';
import type { CopperObject } from './boardCopperObjects';
import type { BoardAreaGeometry } from '../../pcb/boardAreaShape';
import type { BoardMechanicalHole } from '../../pcb/boardMechanical';
import { BoardLineDrawing, BoardShapeDrawing, boardShapeHandles, drawBoardBounds, editBoardShape, polygonContextHit, previewBoardPolygon } from './boardShapeAdapter';
import { BoardOpeningDrawing, editOpening, openingFromDrag, openingHandles } from './boardOpeningAdapter';
import { BoardInlineTextEditor } from './BoardInlineTextEditor';
import type { BoardText } from './BoardInlineTextEditor';
import { SelectionHandle, TextMoveHandle } from '../svg/SelectionHandle';
import type { BoardDrawShape } from './BoardShapeTools';

const point = ({ x, y }: BoardPoint) => `${svgLength(x)},${svgLength(-y)}`;
const ring = (points: readonly BoardPoint[]) =>
  'M' + points.map(point).join(' L') + ' Z';
const netHighlight = '#1765db';
const copperColor = (layer: CopperLayer['id']) => boardLayerById.get(copperBoardLayer(layer)).color;

export type BoardContextTarget = {
  componentId?: string;
  routeId?: string;
  copper?: CopperObject;
  artwork?: BoardPickTarget;
  at?: BoardPoint;
  handle?: number;
  routeStart?: RouteSnap & { label?: string };
};

export interface PlacementPreview {
  pads: ReturnType<typeof placementPadTemplates>;
  footprint: EmbeddedFootprint;
  placement: FootprintPlacement;
  original?: FootprintPlacement;
  showDraft: boolean;
  estimates: boolean;
  snap(x: number, y: number): BoardPoint;
}

export interface BoardCanvasHandle {
  zoom: SvgViewportHandle['zoom'];
  focus(): void;
  remember(): () => void;
  clearPointer(): void;
  fit(points?: readonly BoardPoint[]): void;
}

export const boardPlacementDragType = 'application/x-tinycad-pcb-component';

export const boardPickKinds = {
  component: 'Component', pad: 'Pad', track: 'Track', via: 'Via', silk: 'Silkscreen', artwork: 'Artwork',
  ...copperObjectLabels,
} as const;

export interface BoardPickTarget {
  kind: keyof typeof boardPickKinds;
  id: string;
  label: string;
  layer: CopperLayer['id'] | 'both';
  boardLayer?: BoardLayerId;
  componentId?: string;
  locked?: boolean;
  reference?: boolean;
}

export interface BoardPick {
  point: BoardPoint;
  targets: BoardPickTarget[];
}

function placementTransform(position: BoardPoint, rotationMicrodegree: number, side: 'top' | 'bottom') {
  const mirror = side === 'bottom' ? ' scale(-1 1)' : '';
  return `${svgTranslation(position.x, -position.y)} rotate(${-rotationMicrodegree / 1e6})${mirror}`;
}

function boundsOf(points: readonly BoardPoint[], area?: { left: number; top: number; right: number; bottom: number }) {
  const bounds = area ? { ...area } : { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const { x, y } of points) {
    bounds.left = Math.min(bounds.left, x);
    bounds.right = Math.max(bounds.right, x);
    bounds.top = Math.min(bounds.top, -y);
    bounds.bottom = Math.max(bounds.bottom, -y);
  }
  return bounds;
}

type CanvasBounds = ReturnType<typeof boundsOf>;
type SelectionTarget = { componentId?: string; padId?: string; padLayer?: string; routeId?: string };
type SelectionGesture = {
  pointer: number;
  clientX: number;
  clientY: number;
  start: BoardPoint;
  componentId?: string;
  track?: BoardTrack;
  endpoint?: 'start' | 'end';
  append: boolean;
};

function selectionTarget(element: Element): SelectionTarget {
  const hit = element.closest('[data-component], [data-track], [data-via]');
  const pad = element.closest('[data-board-pad]');
  return {
    componentId: hit?.getAttribute('data-component') ?? undefined,
    padId: pad?.getAttribute('data-board-pad') ?? undefined,
    padLayer: pad?.getAttribute('data-board-pad-layer') ?? undefined,
    routeId: hit?.getAttribute('data-track') ?? hit?.getAttribute('data-via') ?? undefined,
  };
}

function boardArtworkTarget(item: FootprintGraphic, index: number): BoardPickTarget {
  return { kind: 'artwork', id: 'artwork:' + index, boardLayer: item.layer, layer: 'both',
    label: item.kind === 'text' ? item.text : item.kind + ' ' + (index + 1) };
}

function SelectionOutline({ bounds }: { bounds: CanvasBounds }) {
  const { left, top, right, bottom } = bounds;
  const x = svgLength(left);
  const y = svgLength(top);
  const width = svgLength(right - left);
  const height = svgLength(bottom - top);
  return <g transform={svgLengthTransform} pointerEvents="none"
    data-selection-outline="selected">
    <rect x={x} y={y} width={width} height={height}
      fill="none" stroke="white" strokeWidth={4} vectorEffect="non-scaling-stroke" />
    <rect x={x} y={y} width={width} height={height}
      fill="none" stroke="#17365d" strokeWidth={2} vectorEffect="non-scaling-stroke" />
  </g>;
}

const RoutedCopper = React.memo(function RoutedCopper({
  tracks, vias, nets, visibleCopper, selectedNet, picking, pickableLayers, hoveredId, selectedIds,
}: {
  tracks: BoardDocument['tracks'];
  vias: BoardDocument['vias'];
  nets: BoardDocument['nets'];
  visibleCopper: VisibleCopper;
  selectedNet: string;
  picking: boolean;
  pickableLayers: ReadonlySet<BoardLayerId>;
  hoveredId?: string;
  selectedIds: ReadonlySet<string>;
}) {
  const netNames = useMemo(() => new Map(nets?.map(({ id, name }) => [id, name])), [nets]);
  const pickingAttributes = useMemo(() => picking ? (target: BoardPickTarget) => ({
    'data-board-pick': JSON.stringify(target),
  }) : undefined, [picking]);
  const shapesByTrack = useMemo(() => new WeakMap<BoardTrack, {
    id: string; netId: BoardTrack['netId']; path: string; shape: React.ReactElement;
  }>(),
    [pickingAttributes, netNames, pickableLayers]);
  const trackShapes = useMemo(() => (tracks ?? [])
    .filter(({ layerId }) => visibleCopper === 'all' || layerId === visibleCopper)
    .map((track) => {
      const previous = shapesByTrack.get(track);
      if (previous) return previous;
      const { id, start, end, widthNm, layerId, reviewRequired, netId, locked } = track;
      const entry = {
        id,
        netId,
        path: `M${point(start)} L${point(end)}`,
        shape: <line
          key={id}
          data-track={id}
          data-track-movable={!!netId && !locked || undefined}
          data-copper-layer={layerId}
          {...pickingAttributes?.({
            kind: 'track', id, layer: layerId, locked,
            label: netNames.get(netId) ?? 'Unassigned',
          })}
          data-route-locked={locked || undefined}
          pointerEvents={pickableLayers.has(copperBoardLayer(layerId)) ? undefined : 'none'}
          x1={svgLength(start.x)}
          y1={svgLength(-start.y)}
          x2={svgLength(end.x)}
          y2={svgLength(-end.y)}
          strokeLinecap="round"
          stroke={reviewRequired ? '#a52c24' : copperColor(layerId)}
          strokeWidth={svgLength(widthNm)}
        />,
      };
      shapesByTrack.set(track, entry);
      return entry;
    }), [tracks, visibleCopper, pickingAttributes, netNames, shapesByTrack, pickableLayers]);
  return (
    <g transform={svgLengthTransform}>
      {trackShapes.map(({ id, netId, shape, path }) => {
        const drawing = netId && netId === selectedNet
          ? React.cloneElement(shape, { stroke: netHighlight, 'data-net-highlighted': true }) : shape;
        const selected = selectedIds.has(id);
        const hover = id === hoveredId;
        return <React.Fragment key={id}>
          {drawing}
          {(selected || hover) && <g pointerEvents="none" data-selection-outline={selected ? 'selected' : 'hover'}>
            <WireHighlight path={path} selected={selected} hover={hover} vectorEffect="non-scaling-stroke" />
          </g>}
        </React.Fragment>;
      })}
      {visibleCopper !== 'none' && (vias ?? []).map(
        ({ id, positionNm, diameterNm, drillNm, reviewRequired, netId, locked }) => (
          <g
            key={id}
            data-via={id} data-net-highlighted={netId === selectedNet || undefined}
            {...pickingAttributes?.({
              kind: 'via', id, layer: 'both', locked,
              label: netNames.get(netId) ?? 'Unassigned',
            })}
            data-route-locked={locked || undefined}
            pointerEvents={pickableLayers.has('F.Cu') || pickableLayers.has('B.Cu') ? undefined : 'none'}
          >
            <circle
              cx={svgLength(positionNm.x)}
              cy={svgLength(-positionNm.y)}
              r={svgLength(diameterNm / 2)}
              fill={
                netId && netId === selectedNet
                  ? netHighlight
                  : reviewRequired
                  ? '#a52c24'
                  : '#79644e'
              }
              data-net-highlighted={
                (!!netId && netId === selectedNet) || undefined
              }
            />
            <circle
              data-board-opening=""
              cx={svgLength(positionNm.x)}
              cy={svgLength(-positionNm.y)}
              r={svgLength(drillNm / 2)}
              fill="#fff"
            />
            {(id === hoveredId || selectedIds.has(id)) && <circle cx={svgLength(positionNm.x)} cy={svgLength(-positionNm.y)}
              r={svgLength(diameterNm / 2)} className={selectedIds.has(id) ? 'selectedLineHighlight' : 'selectableLineHighlight'} strokeWidth={4}
              vectorEffect="non-scaling-stroke" pointerEvents="none" data-selection-outline={selectedIds.has(id) ? 'selected' : 'hover'} />}
          </g>
        ),
      )}
    </g>
  );
});

const ZoneCopper = React.memo(function ZoneCopper({
  fills, visibleCopper, selectedNet,
}: {
  fills: readonly CopperFeature[] | undefined;
  visibleCopper: VisibleCopper;
  selectedNet: string;
}) {
  const paths = useMemo(() => fills?.map(({ id, region, netId, layerId }) => ({
    id, netId, layerId, outline: [region.outer, ...region.holes].map(ring).join(' '),
  })), [fills]);
  return paths?.filter(({ layerId }) => visibleCopper === 'all' || visibleCopper === layerId)
    .map(({ id, outline, netId, layerId }) => (
      <path
        key={id}
        data-zone-fill={id}
        data-net-highlighted={netId === selectedNet || undefined}
        transform={svgLengthTransform} d={outline}
        fillRule="evenodd"
        fill={netId === selectedNet ? netHighlight : layerId === 'top' ? '#bf562f' : '#477cae'}
        opacity={0.32}
        pointerEvents="none"
      />
    ));
});

const PlacedFootprint = React.memo(function PlacedFootprint({
  feature, definition, margin, selected, inGroup, selectedPad, selectedNet, visibleCopper, picking, pickableLayers, hovered, hoveredPad, hoveredPadLayer,
}: {
  feature: ReturnType<typeof boardPlacementView>['features'][number];
  definition?: EmbeddedFootprint;
  margin: number;
  selected: boolean;
  inGroup: boolean;
  selectedPad?: string;
  selectedNet: string;
  visibleCopper: VisibleCopper;
  picking: boolean;
  pickableLayers: ReadonlySet<BoardLayerId>;
  hovered?: boolean;
  hoveredPad?: string;
  hoveredPadLayer?: string;
}) {
  const { id, label, placement, pads, copper } = feature;
  const visible = (layerId: CopperLayer['id']) => visibleCopper === 'all' || layerId === visibleCopper;
  const pickingAttributes = (padId: string, layer: CopperLayer['id'], padLabel: string) => ({
      pointerEvents: pickableLayers.has(copperBoardLayer(layer)) ? undefined : 'none',
      ...(definition && pickableLayers.has(copperBoardLayer(layer)) && {
        tabIndex: 0, role: 'button', 'aria-label': label + ' pad ' + padLabel + ' ' + layer,
      }),
      'data-board-pad-layer': layer,
      'data-copper-layer': layer,
      'data-board-pick': picking ? JSON.stringify({
        kind: 'pad', id: padId, layer, componentId: id, label: label + ' · ' + padLabel,
        locked: placement.locked || placement.positionLocked || placement.rotationLocked,
      } satisfies BoardPickTarget) : undefined,
    });
  const body = definition?.graphics?.find(item => item.layer === 'F.Fab' && item.kind === 'rect');
  const transform = placementTransform(placement.positionNm, placement.rotationMicrodegree, placement.side);
  const padFill = (padId: string, highlighted: boolean, layer: CopperLayer['id']) => highlighted
    ? netHighlight : selected && padId === selectedPad ? '#af242e' : definition ? '#ffc36f' : copperColor(layer);

  return (
    <g data-component={id} data-component-selected={selected || undefined}
      data-board-pick={picking ? JSON.stringify({
        kind: 'component', id, label, layer: placement.side,
        locked: placement.locked || placement.positionLocked || placement.rotationLocked,
      } satisfies BoardPickTarget) : undefined}
      data-selection-outline={hovered ? 'hover' : undefined}
      data-placement-group={inGroup || undefined}>
      {body?.kind === 'rect' && visible(placement.side) &&
        <g transform={transform} pointerEvents={pickableLayers.has(copperBoardLayer(placement.side)) ? 'all' : 'none'}>
          <rect data-part-body="" transform={svgLengthTransform} fill="#073931" fillOpacity={0.6}
            stroke={selected || hovered ? '#f9eb75' : '#76b2a3'} strokeWidth={1.5} vectorEffect="non-scaling-stroke"
            strokeDasharray={placement.side === 'bottom' ? '4 3' : undefined}
            x={svgLength(Math.min(body.start.x, body.end.x))} y={svgLength(-Math.max(body.start.y, body.end.y))}
            width={svgLength(Math.abs(body.end.x - body.start.x))} height={svgLength(Math.abs(body.end.y - body.start.y))} />
        </g>}
      {copper.filter(({ layerId }) => visible(layerId)).map(({ layerId, netId, padId, label, shape }) => {
        const highlighted = !!netId && netId === selectedNet;
        return (
          <PadShapeDrawing
            key={padId + ':' + layerId}
            shape={shape}
            colour={padFill(padId, highlighted, layerId)}
            hovered={hovered && (!hoveredPad || hoveredPad === padId && hoveredPadLayer === layerId) && pickableLayers.has(copperBoardLayer(layerId))}
            attributes={{
              'data-board-pad': padId,
              ...pickingAttributes(padId, layerId, label),
              'data-net-highlighted': highlighted || undefined,
            }}
          />
        );
      })}
      {definition && <g transform={transform} pointerEvents="none">
        {definition.pads.map(({ id, positionNm, stack }) => stack?.drill &&
          copper.some(land => land.padId === id && visible(land.layerId)) &&
          <g transform={svgTranslation(positionNm.x, -positionNm.y)} key={id}>
            <PadShapeDrawing shape={{ ...stack.drill, kind: 'capsule' }} colour="#10382f"/>
          </g>)}
      </g>}
      {!copper.length && visible(placement.side) && pads.map(({ id: padId, position, netId, label }) => {
        const highlighted = !!netId && netId === selectedNet;
        return (
          <PadShapeDrawing key={padId} shape={{ kind: 'capsule', start: position, end: position, widthNm: margin * 0.17 }}
            colour={padFill(padId, highlighted, placement.side)} hovered={hovered && (!hoveredPad || hoveredPad === padId)}
            attributes={{ 'data-board-pad': padId, ...pickingAttributes(padId, placement.side, label),
              'data-net-highlighted': highlighted || undefined }} />
        );
      })}
    </g>
  );
});

export default function BoardCanvas({
  board,
  geometry,
  canvasRef,
  onPick,
  hoveredObject,
  selectedCopper,
  onSelectCopper,
  onSelectArtwork,
  onResizeBoard,
  onMoveGraphic,
  copperDrawing,
  textDrawing,
  textEditor,
  onEditText,
  areaEditing, holeEditing, snapShape, onReshapeArea, onReshapeHole,
  selectedSilk,
  selected,
  group,
  selectedPad,
  selectedNet,
  selectedRoutes,
  route,
  airwires,
  proposal,
  signalFocus,
  cameraKey,
  zoneFills,
  checkMarker,
  visibleCopper,
  hiddenLayers,
  pickableLayers,
  measurement,
  trackEdit,
  deletion,
  placementActive,
  placementPreview,
  showRulers,
  renderSheetBar,
  gridSpacing,
  onDropComponent,
  onContextCommand,
  trackWidthNm,
  onLocation,
  onMeasure,
  routingSnap,
  onRouteObject,
  onMoveTrack,
  onComponent,
  onGroupComponent,
  onPad,
  onPadHint,
  onAirwire,
  selectionEnabled,
  onSelectArea,
  onMoveComponent,
}: {
  board: BoardDocument;
  geometry: ReturnType<typeof boardPlacementView>;
  canvasRef?: React.Ref<BoardCanvasHandle>;
  onPick?(pick: BoardPick): void;
  hoveredObject?: BoardPickTarget;
  selectedCopper?: CopperObject;
  onSelectCopper(target: CopperObject): void;
  onSelectArtwork(target: BoardPickTarget): void;
  onResizeBoard?(corner: BoardPoint): void;
  onMoveGraphic(target: CopperObject | BoardPickTarget, offset: BoardPoint): void;
  copperDrawing?: {
    points: readonly BoardPoint[];
    shape: BoardDrawShape;
    snap(x: number, y: number): BoardPoint;
    add(point: BoardPoint, finish: boolean): void;
    finish(points: readonly BoardPoint[]): void;
  };
  areaEditing?: BoardAreaGeometry;
  holeEditing?: BoardMechanicalHole;
  snapShape(x: number, y: number): BoardPoint;
  onReshapeArea(target: CopperObject, shape: BoardAreaGeometry): void;
  onReshapeHole(hole: BoardMechanicalHole): void;
  selectedSilk?: string;
  selected: string;
  group: ReadonlySet<string>;
  selectedPad?: string;
  selectedNet: string;
  selectedRoutes: ReadonlySet<string>;
  route: ManualRoute['path'];
  airwires?: readonly BoardAirwire[];
  signalFocus?: string;
  cameraKey?: object;
  proposal?: import('../../pcb/autoRouteCandidate').RoutingEdit;
  zoneFills?: readonly CopperFeature[];
  checkMarker?: BoardPoint;
  visibleCopper: VisibleCopper;
  hiddenLayers: ReadonlySet<BoardLayerId>;
  pickableLayers: ReadonlySet<BoardLayerId>;
  measurement: readonly BoardPoint[];
  trackEdit?: Omit<TrackEditPreview, 'radius'>;
  deletion?: {
    tracks?: readonly BoardTrack[];
    vias?: readonly BoardVia[];
    corners?: readonly [BoardPoint, BoardPoint];
    pickingRegion: boolean;
  };
  placementActive: boolean;
  placementPreview?: PlacementPreview;
  showRulers: boolean;
  renderSheetBar(position: [number, number] | undefined, width: number, height: number): React.ReactNode;
  gridSpacing?: number;
  onDropComponent?(id: string, x: number, y: number): void;
  onContextCommand(point: { x: number; y: number }, object?: BoardContextTarget): void;
  textDrawing?: BoardText;
  textEditor?: { item: BoardText; index?: number; onCommit(text: string): void; onCancel(): void };
  onEditText(index: number): void;
  trackWidthNm: number;
  onLocation(x: number, y: number): void;
  onMeasure?(point: BoardPoint): void;
  routingSnap?: {
    layer: CopperLayer['id'];
    activeNet?: string;
    connect(snap: RouteSnap, label?: string): void;
    preview(x: number, y: number, target?: BoardPoint): {
      points: readonly BoardPoint[];
      obstruction?: { point: BoardPoint; message: string };
    } | undefined;
  };
  onMoveTrack(action: ManualTrackEdit): void;
  onRouteObject(id: string, netId?: string, picked?: BoardPoint, wholeRoute?: boolean): void;
  onComponent(componentId: string): void;
  onGroupComponent?(componentId: string): void;
  selectionEnabled: boolean;
  onSelectArea(componentIds: string[], routeIds: string[], append: boolean): void;
  onMoveComponent?(componentId: string, delta: BoardPoint, commit: boolean): BoardPoint | undefined;
  onPadHint?(hint: string, component?: string, pad?: string): void;
  onAirwire?(wire: BoardAirwire): void;
  onPad(
    componentId: string,
    padId: string,
    position: BoardPoint,
  ): void;
}) {
  const drawing = useRef<HTMLDivElement>(null);
  const viewport = useRef<SvgViewportHandle>(null);
  const gesture = useRef<SelectionGesture>();
  const suppressClick = useRef(false);
  const shapeDrag = useRef<{ pointer: number; start: BoardPoint; x: number; y: number; handle: number; drawing: boolean;
    target?: CopperObject; area?: BoardAreaGeometry; hole?: BoardMechanicalHole; graphic?: CopperObject | BoardPickTarget }>();
  const [graphicDrag, setGraphicDrag] = useState<{ id: string; offset: BoardPoint }>();
  const [shapePreview, setShapePreview] = useState<BoardAreaGeometry>();
  const [holePreview, setHolePreview] = useState<BoardMechanicalHole>();
  const [drawPoint, setDrawPoint] = useState<BoardPoint>();
  const [canvasCopperHover, setCanvasCopperHover] = useState<CopperObject>();
  const [canvasArtworkHover, setCanvasArtworkHover] = useState<string>();
  const [dragPreview, setDragPreview] = useState<{ point: BoardPoint; offset?: BoardPoint; track?: ManualTrackEdit }>();
  const [hover, setHover] = useState<SelectionTarget>();
  useEffect(() => {
    setHover(undefined);
    setCanvasCopperHover(undefined);
    setCanvasArtworkHover(undefined);
  }, [pickableLayers]);
  const resizePointer = useRef<number>();
  const [corner, setCorner] = useState<BoardPoint>();
  const profileBounds = boundsOf(geometry.profile.outer);
  const margin = Math.max(profileBounds.right - profileBounds.left, profileBounds.bottom - profileBounds.top) * 0.06;
  const datum = board.annotations?.datum;
  const dimensions = (board.annotations?.dimensions ?? []).map((dimension) => ({
    dimension,
    line: dimensionGeometry(dimension),
  }));
  const area = boundsOf([
    ...dimensions.flatMap(({ dimension, line }) => [dimension.start, dimension.end, line.start, line.end]),
    ...(datum ? [datum] : []),
  ], profileBounds);
  useImperativeHandle(canvasRef, () => ({
    fit(points) {
      if (!points?.length) {
        viewport.current?.fit();
        return;
      }
      const { left, right, top, bottom } = boundsOf(points);
      const extent = Math.max(right - left, bottom - top);
      const padding = Math.max(extent * 0.12, margin * 0.75, 1_000_000);
      viewport.current?.fit([left - padding, top - padding, right - left + 2 * padding, bottom - top + 2 * padding]);
    },
    remember() {
      const camera = viewport.current?.camera();
      return () => viewport.current?.fit(camera);
    },
    clearPointer() { viewport.current?.clearPointer(); },
    focus() {
      drawing.current?.focus({ preventScroll: true });
    },
    zoom(direction, point) {
      viewport.current?.zoom(direction, point);
    },
  }), [margin]);
  const visible = (layer: CopperLayer['id']) =>
    visibleCopper === 'all' || visibleCopper === layer;
  const selectionBounds = useMemo(() => {
    const padding = margin * 0.12;
    const components = new Map<string, CanvasBounds>();
    const pads = new Map<string, CanvasBounds>();
    const routes = new Map<string, CanvasBounds>();
    const around = ({ x, y }: BoardPoint, radius: number) =>
      [{ x: x - radius, y: y - radius }, { x: x + radius, y: y + radius }];
    for (const feature of geometry.features) {
      const lands = feature.copper.filter(({ layerId }) => pickableLayers.has(copperBoardLayer(layerId)));
      const points = lands.flatMap(({ shape }) => padShapePoints(shape));
      const componentOnLayer = pickableLayers.has(copperBoardLayer(feature.placement.side));
      if (!feature.copper.length && componentOnLayer) {
        points.push(...feature.pads.flatMap(({ position }) => around(position, margin * 0.085)));
      }
      const origin = feature.placement.positionNm;
      if (componentOnLayer)
        points.push(...around(origin, margin * 0.16), { x: origin.x + feature.label.length * margin * 0.16, y: origin.y + margin * 0.43 });
      if (points.length) components.set(feature.id, boundsOf(points));
      for (const pad of feature.pads) {
        const shapes = lands.filter(({ padId }) => padId === pad.id);
        if (shapes.length || !feature.copper.length && componentOnLayer)
          pads.set(feature.id + ':' + pad.id, boundsOf(shapes.length
            ? shapes.flatMap(({ shape }) => padShapePoints(shape)) : around(pad.position, padding)));
      }
    }
    for (const track of board.tracks ?? []) {
      if (pickableLayers.has(copperBoardLayer(track.layerId)))
        routes.set(track.id, boundsOf([...around(track.start, track.widthNm / 2), ...around(track.end, track.widthNm / 2)]));
    }
    for (const via of pickableLayers.has('F.Cu') || pickableLayers.has('B.Cu') ? board.vias ?? [] : [])
      routes.set(via.id, boundsOf(around(via.positionNm, via.diameterNm / 2)));
    return { components, pads, routes };
  }, [geometry, board.tracks, board.vias, pickableLayers, margin]);
  const picking = !!onPick;
  const pickingAttributes = picking ? (target: BoardPickTarget) => ({
    'data-board-pick': JSON.stringify(target),
  }) : undefined;
  function copperAttributes(target: CopperObject) {
    return { 'data-board-copper-object': JSON.stringify(target), ...pickingAttributes?.(target) };
  }
  function copperPointerEvents(target: CopperObject, select: React.SVGProps<SVGElement>['pointerEvents'] = 'all') {
    return canPickOnLayers(pickableLayers, target) && (picking || selectionEnabled) ? select : 'none';
  }

  function artworkClick(target: BoardPickTarget) {
    return selectionEnabled && canPickOnLayers(pickableLayers, target) ? (event: React.MouseEvent<SVGGElement>) => {
      event.stopPropagation();
      onSelectArtwork(target);
    } : undefined;
  }
  function copperHovered(kind: CopperObject['kind'], id: string) {
    return (hoveredObject?.kind === kind && hoveredObject.id === id) ||
      (canvasCopperHover?.kind === kind && canvasCopperHover.id === id);
  }
  function copperHighlight(kind: CopperObject['kind'], id: string, color: string) {
    const selected = selectedCopper?.kind === kind && selectedCopper.id === id;
    const hovered = copperHovered(kind, id);
    return { stroke: color, strokeWidth: 1.5,
      'data-copper-hover': hovered ? 'true' : undefined,
      'data-copper-highlight': selected ? 'selected' : hovered ? 'hover' : undefined };
  }
  function copperHit(target: EventTarget) {
    const hit = (target as Element).closest('[data-board-copper-object]');
    if (hit) {
      const target = JSON.parse(hit.getAttribute('data-board-copper-object')) as CopperObject;
      if (canPickOnLayers(pickableLayers, target)) return target;
    }
  }
  function visibleArea(kind: CopperObject['kind'], id: string, shape: BoardAreaGeometry) {
    const target = shapeDrag.current?.target;
    return shapePreview && target?.kind === kind && target.id === id ? shapePreview : shape;
  }
  function pickAt(event: React.MouseEvent<HTMLDivElement>) {
    const svg = event.currentTarget.querySelector('svg');
    const inverse = svgDrawingMatrix(svg)?.inverse();
    if (!onPick || event.button !== 0 || !inverse || !svg.contains(event.target as Node)) return;
    event.stopPropagation();
    const { clientX, clientY } = event;
    const location = new DOMPoint(clientX, clientY).matrixTransform(inverse);
    const hits = new Set<string>();
    for (const element of svg.ownerDocument.elementsFromPoint(clientX, clientY)) {
      for (let hit = element.closest('[data-board-pick]'); hit && svg.contains(hit);
        hit = hit.parentElement?.closest('[data-board-pick]')) {
        hits.add(hit.getAttribute('data-board-pick'));
      }
    }
    onPick({
      point: { x: Math.round(location.x), y: Math.round(-location.y) },
      targets: [...hits].map((hit) => JSON.parse(hit) as BoardPickTarget).filter((target) => canPickOnLayers(pickableLayers, target)),
    });
  }
  const showApertures = (['F.Mask', 'B.Mask', 'F.Paste', 'B.Paste'] as const)
    .some((layer) => !hiddenLayers.has(layer));
  const apertures = useMemo(() => showApertures ? boardCopperGeometry(board).apertures : [],
    [board, showApertures]);
  const partDefinitions = useMemo(() => {
    const definitions = new Map(board.footprintDefinitions?.map(f => [f.id, f]));
    return new Map(board.deviceDefinitions?.map(d => [d.id, definitions.get(d.footprintId)]));
  }, [board.footprintDefinitions, board.deviceDefinitions]);

  const artwork = useMemo(() => {
    const devices = new Map(board.deviceDefinitions?.map((device) => [device.id, device]));
    const definitions = new Map(board.footprintDefinitions?.map((definition) => [definition.id, definition]));
    const parts = new Map(board.components?.map((part) => [part.id, part]));
    return geometry.features.flatMap(({ id, label, placement }) => {
      const definition = definitions.get(devices.get(placement.deviceId)?.footprintId);
      const reference = footprintReference(definition, placement, parts.get(id)?.reference);
      const graphics = (definition?.graphics ?? []).map((graphic, index) => ({ graphic, index }));
      if (reference?.index === -1) graphics.push(reference);
      return graphics.flatMap(({ graphic: original, index }) => {
        const isReference = index === reference?.index;
        const graphic = isReference ? reference.graphic : original;
        const idForGraphic = placement.id + (isReference ? ':reference' : ':' + index);
        if (graphic.kind === 'text' && !graphic.visible) return [];
        const artworkLayer = placedBoardLayer(graphic.layer, placement.side);
        const layer: CopperLayer['id'] = artworkLayer.startsWith('B.') ? 'bottom' : 'top';
        return [{
          artworkLayer,
          target: {
            kind: artworkLayer.endsWith('SilkS') ? 'silk' as const : 'artwork' as const, id: idForGraphic, componentId: id,
            label: isReference ? label + ' reference' : label + ' · ' + graphic.kind + ' ' + (index + 1), layer, boardLayer: artworkLayer,
            reference: isReference || undefined,
            locked: placement.locked || placement.positionLocked || placement.rotationLocked,
          },
          placement,
          graphic: graphic.kind === 'text' && !isReference
            ? { ...graphic, text: resolveFootprintText(graphic.text, parts.get(id) ?? {}) }
            : graphic,
        }];
      });
    });
  }, [board, geometry]);
  const routing = !!routingSnap;
  const snapTargets = useMemo(() => routing ? routingSnapTargets(board) : [], [board, routing]);
  const routeStartLabels = useMemo(() => new Map<string, string>(geometry.features.flatMap((feature) =>
    feature.copper.map(({ padId, label, layerId }) =>
      [`${feature.placement.id}:${padId}:${layerId}`, `${feature.label} · pad ${label}`] as const),
  )), [geometry.features]);
  function routeSnapAt(x: number, y: number, unitsPerPixel: number) {
    if (routingSnap)
      return snapRouteTarget(
        snapTargets, { x, y: -y }, 8 * unitsPerPixel, routingSnap.layer, routingSnap.activeNet,
      );
  }

  function selectRoute(event: React.MouseEvent<SVGGElement>) {
    if (routing || onMeasure || deletion?.pickingRegion) return;
    const routeElement = (event.target as Element).closest('[data-track], [data-via]');
    if (!routeElement) return;
    const trackId = routeElement.getAttribute('data-track');
    const viaId = routeElement.getAttribute('data-via');
    const selected = trackId
      ? board.tracks?.find(({ id }) => id === trackId)
      : board.vias?.find(({ id }) => id === viaId);
    if (!selected) return;
    const { id, netId } = selected;
    event.stopPropagation();
    const matrix = svgDrawingMatrix(event.currentTarget.ownerSVGElement)?.inverse();
    const picked = matrix && new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix);
    onRouteObject(id, netId, picked && { x: Math.round(picked.x), y: Math.round(-picked.y) }, event.detail > 1);
  }
  function padAt(element: Element) {
    const { componentId, padId } = selectionTarget(element);
    if (!componentId || !padId) return;
    const feature = geometry.features.find(f => f.id === componentId);
    const pad = feature?.pads.find(p => p.id === padId);
    if (pad) return { feature, pad };
  }

  function hintPad(element: Element) {
    if (!onPadHint) return;
    const { componentId, padId } = selectionTarget(element);
    onPadHint(describePad(element), componentId, padId);
  }

  function describePad(element: Element) {
    const hit = padAt(element);
    if (!hit) return '';
    const { feature, pad } = hit;
    const device = board.deviceDefinitions?.find(d => d.id === feature.placement.deviceId);
    const assignment = device?.assignments.find(a => a.padId === pad.id);
    const net = board.nets?.find(n => n.id === pad.netId);
    const pin = feature.label + '.' + pad.label;
    if (assignment?.kind !== 'signal') return pin + ' · Mechanical';
    if (!net) return pin + (board.sourceCircuit || board.appliedCircuit ? ' · No connection in circuit' : ' · Free pad');
    const matches = geometry.features.flatMap(f => f.pads.filter(p => p.netId === net.id && p !== pad)
      .map(p => f.label + '.' + p.label));
    return [pin, net.name, matches.slice(0, 5).join(', ') + (matches.length > 5 ? ' …' : '')].filter(Boolean).join(' · ');
  }

  function selectPlacement(event: React.MouseEvent<SVGGElement>) {
    if (routing || deletion?.pickingRegion) return;
    const target = event.target as Element;
    const componentId = target.closest('[data-component]')?.getAttribute('data-component');
    const padId = target.closest('[data-board-pad]')?.getAttribute('data-board-pad');
    if (!componentId || (!padId && onMeasure)) return;
    event.stopPropagation();
    if (event.shiftKey && onGroupComponent) {
      onGroupComponent(componentId);
    } else if (padId) {
      const feature = geometry.features.find(({ id }) => id === componentId);
      const pad = feature?.pads.find(({ id }) => id === padId);
      if (pad) onPad(componentId, padId, pad.position);
    } else {
      onComponent(componentId);
    }
  }

  const { netAnchors, otherAnchors } = useMemo(() => {
    const netAnchors = new Map<string, BoardPoint[]>();
    const otherAnchors = new Map<string, BoardPoint[]>();
    for (const { id, pads } of geometry.features) {
      for (const { netId, position } of pads) {
        if (!netId) continue;
        if (!netAnchors.has(netId)) netAnchors.set(netId, []);
        netAnchors.get(netId).push(position);
        if (id === selected) continue;
        if (!otherAnchors.has(netId)) otherAnchors.set(netId, []);
        otherAnchors.get(netId).push(position);
      }
    }
    return { netAnchors, otherAnchors };
  }, [geometry, selected]);

  const offsets = useMemo(() => {
    if (!placementPreview) return;
    try {
      return placementPreview.pads.map((pad) => ({
        ...pad,
        position: placeFootprintPoint(pad.position, {
          ...placementPreview.placement,
          positionNm: { x: 0, y: 0 },
        }),
      }));
    } catch {
      return undefined;
    }
  }, [placementPreview]);

  function previewAt(pointer?: readonly [number, number]) {
    const { placement, footprint, original, showDraft, estimates, snap } =
      placementPreview;
    const origin = pointer
      ? snap(...pointer)
      : showDraft
      ? placement.positionNm
      : undefined;
    if (!isBoardPoint(origin)) return;
    const invalid = (pointInPolygon(origin, geometry.profile.outer) !== 'inside' ||
      geometry.profile.holes.some(hole => pointInPolygon(origin, hole) !== 'outside'));
    if (
      original &&
      original.side === placement.side &&
      original.rotationMicrodegree === placement.rotationMicrodegree &&
      samePoint(original.positionNm, origin)
    )
      return;
    return (
      <BoardPlacementPreview
        origin={origin}
        offsets={offsets}
        anchors={otherAnchors}
        estimates={estimates}
        scale={margin}
      >
        {invalid && <path data-invalid-placement="" transform={svgTranslation(origin.x, -origin.y)}
          d={`M${-margin} ${-margin}L${margin} ${margin} M${-margin} ${margin}L${margin} ${-margin}`}
          stroke="#e25034" strokeWidth={3} vectorEffect="non-scaling-stroke" />}
        <g opacity={invalid ? 0.3 : 0.95} transform={placementTransform(origin, placement.rotationMicrodegree, placement.side)}>
          <FootprintPreviewDrawing footprint={footprint} padScale={margin / 4} />
        </g>
      </BoardPlacementPreview>
    );
  }

  function pointerOnCanvas(event: React.MouseEvent<HTMLDivElement>, captured = false) {
    const svg = event.currentTarget.querySelector('svg');
    const inverse = svgDrawingMatrix(svg)?.inverse();
    if (inverse && (captured || svg.contains(event.target as Node))) {
      const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
      return { x, y, unitsPerPixel: Math.hypot(inverse.a, inverse.b) };
    }
  }

  function cancelGesture() {
    resizePointer.current = undefined;
    setCorner(undefined);
    const current = shapeDrag.current ?? gesture.current;
    shapeDrag.current = undefined;
    setGraphicDrag(undefined);
    setShapePreview(undefined);
    setHolePreview(undefined);
    setDrawPoint(undefined);
    gesture.current = undefined;
    setDragPreview(undefined);
    if (current && drawing.current?.hasPointerCapture(current.pointer))
      drawing.current.releasePointerCapture(current.pointer);
  }

  function drawingPreview(first: BoardPoint, next: BoardPoint) {
    const { shape } = copperDrawing;
    const style = { fill: 'none', stroke: 'black', strokeWidth: 1.5, vectorEffect: 'non-scaling-stroke' };
    return <g pointerEvents="none" data-copper-drawing-preview="">
      {shape === 'rectangle' || shape === 'ellipse' ?
        <BoardShapeDrawing shape={drawBoardBounds(shape, first, next)} attributes={style} /> :
        shape === 'polygon' ?
          <BoardShapeDrawing shape={previewBoardPolygon(copperDrawing.points, next)} attributes={style} closed={false} /> :
        shape === 'round-hole' || shape === 'slot' ?
          <BoardOpeningDrawing opening={openingFromDrag(shape, first, next)} attributes={style} /> :
          <BoardLineDrawing points={[first, next]} attributes={style} />}
    </g>;
  }

  function marqueeBounds(start: BoardPoint, end: BoardPoint) {
    return boundsOf([start, end]);
  }

  function trackDrag(current: SelectionGesture, point: BoardPoint): ManualTrackEdit | undefined {
    const track = current.track;
    if (!track || !board.tracks?.includes(track) || !pickableLayers.has(copperBoardLayer(track.layerId))) return;
    const delta = [point.x - current.start.x, point.y - current.start.y];
    const snap = ([x, y]: number[]) => {
      const snapped = snapShape(x, -y);
      return [snapped.x, snapped.y];
    };
    const { endpoint } = current;
    if (endpoint) {
      const anchor = track[endpoint];
      const moved = dragWirePoint([anchor.x, anchor.y], delta, snap);
      if (!moved.r[0] && !moved.r[1]) return;
      return { kind: 'endpoint', trackId: track.id, endpoint, target: { x: moved.point[0], y: moved.point[1] } };
    }
    const moved = dragWireSegment([track.start.x, track.start.y], [track.end.x, track.end.y], delta, snap);
    if (!moved.r[0] && !moved.r[1]) return;
    const target = trackMidpoint({
      ...track,
      start: { x: moved.start[0], y: moved.start[1] },
      end: { x: moved.end[0], y: moved.end[1] },
    });
    return { kind: 'move', trackId: track.id, target };
  }

  const trackPreview = useMemo(() => {
    const action = dragPreview?.track;
    if (!action) return;
    try {
      const plan = planTrackEdit(board, action);
      return [
        ...board.tracks.filter(track => !plan.replace.includes(track)),
        ...plan.pieces.map((piece, index) => ({ ...piece, id: piece.id ?? 'preview-' + index })),
      ];
    } catch {
      return undefined;
    }
  }, [board, dragPreview?.track]);

  const movingId = dragPreview?.offset ? gesture.current?.componentId : undefined;
  function previewArtworkPoint(point: BoardPoint, target: BoardPickTarget): BoardPoint {
    const offset = graphicDrag?.id === target.id ? graphicDrag.offset :
      movingId && target.componentId === movingId ? dragPreview.offset : undefined;
    return offset ? { x: point.x + offset.x, y: point.y + offset.y } : point;
  }
  const marquee = dragPreview && gesture.current && !gesture.current.track && !gesture.current.componentId
    ? marqueeBounds(gesture.current.start, dragPreview.point) : undefined;
  const canvasHover = selectionEnabled && !dragPreview ? hover : undefined;
  const hoveredComponentId = hoveredObject?.kind === 'component' ? hoveredObject.id :
    hoveredObject?.kind === 'pad' ? hoveredObject.componentId : canvasHover?.componentId;
  const hoveredPadId = hoveredObject?.kind === 'pad' ? hoveredObject.id : canvasHover?.padId;
  const hoveredPadLayer = hoveredObject?.kind === 'pad' ? hoveredObject.layer : canvasHover?.padLayer;
  const hoveredRouteId = hoveredObject?.kind === 'track' || hoveredObject?.kind === 'via' ? hoveredObject.id : canvasHover?.routeId;
  const selectedOutlines = [
    ...[...group, selected].filter(Boolean).map((id) => ({
      id,
      bounds: id === selected && selectedPad ? selectionBounds.pads.get(id + ':' + selectedPad) ??
        selectionBounds.components.get(id) : selectionBounds.components.get(id),
    })),
  ];
  const handleTrackId = dragPreview?.track?.trackId ??
    (selectedRoutes.size === 1 && !selected && !group.size ? selectedRoutes.values().next().value : undefined);
  const handleTrack = handleTrackId && (trackPreview ?? board.tracks)?.find(track =>
    track.id === handleTrackId && track.netId && !track.locked && pickableLayers.has(copperBoardLayer(track.layerId)));
  const referenceHandles = artwork.filter(({ target, placement }) => target.reference &&
    target.componentId === selected && !placement.locked && canPickOnLayers(pickableLayers, target));

  return (
    <div ref={drawing} className="circuit-drawing pcb-svg" data-track-selection={selectionEnabled || undefined} data-signal-focus={signalFocus} data-routing-side={routingSnap?.layer}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        suppressClick.current = false;
        const target = event.target as Element;
        if (onResizeBoard && target.closest('[data-resize-board]')) {
          event.preventDefault();
          resizePointer.current = event.pointerId;
          event.currentTarget.setPointerCapture(event.pointerId);
          event.currentTarget.focus();
          suppressClick.current = true;
          return;
        }
        const referenceId = target.closest('[data-footprint-reference-handle]')?.getAttribute('data-footprint-reference-handle');
        const reference = referenceId && referenceHandles.find(({ target }) => target.id === referenceId);
        if (selectionEnabled && reference) {
          const location = pointerOnCanvas(event);
          if (location) shapeDrag.current = {
            pointer: event.pointerId, start: snapShape(location.x, location.y),
            x: event.clientX, y: event.clientY, handle: -1, drawing: false, graphic: reference.target,
          };
          return;
        }
        const handle = target.closest('[data-pcb-shape-handle]')?.getAttribute('data-pcb-shape-handle');
        const hit = copperHit(target);
        const copper = handle !== undefined ? selectedCopper : hit;
        const area = copper && copperAreaGeometry(board, copper);
        const hole = copper?.kind === 'hole' ? board.mechanicalHoles?.find(({ id }) => id === copper.id) : undefined;
        const artwork = target.closest('[data-board-artwork-index]');
        const itemIndex = artwork && Number(artwork.getAttribute('data-board-artwork-index'));
        const item = artwork && board.annotations?.graphics?.[itemIndex];
        const graphic: CopperObject | BoardPickTarget | undefined = copper?.kind === 'jumper' ? copper :
          item && pickableLayers.has(item.layer) ? boardArtworkTarget(item, itemIndex) : undefined;
        const editing = selectionEnabled && !event.shiftKey && (area || hole || graphic);
        const drawingShape = copperDrawing && copperDrawing.shape !== 'polygon' && !copperDrawing.points.length;
        if (editing || drawingShape) {
          const location = pointerOnCanvas(event);
          if (!location) return;
          shapeDrag.current = { pointer: event.pointerId, start: snapShape(location.x, location.y),
            x: event.clientX, y: event.clientY, handle: handle === undefined ? -1 : Number(handle), drawing: !!drawingShape,
            target: copper, area, hole, graphic };
          if (editing && handle === undefined) {
            if (copper) onSelectCopper(copper);
            else if (graphic?.kind === 'artwork') onSelectArtwork(graphic);
          }
          return;
        }
        if (!selectionEnabled || event.pointerType === 'touch' || copperHit(event.target)) return;
        const location = pointerOnCanvas(event);
        if (!location) return;
        const { componentId: footprintId, routeId } = selectionTarget(target);
        const componentId = footprintId ?? target.closest('[data-artwork-component]')?.getAttribute('data-artwork-component');
        const endpoint = target.getAttribute('data-track-endpoint');
        const trackId = endpoint ? handleTrack?.id : routeId;
        if (trackId) {
          const track = board.tracks?.find(item => item.id === trackId);
          if (!track?.netId || track.locked || event.shiftKey) return;
          gesture.current = {
            pointer: event.pointerId, clientX: event.clientX, clientY: event.clientY,
            start: { x: location.x, y: -location.y }, track, append: false,
            endpoint: endpoint === 'start' || endpoint === 'end' ? endpoint : undefined,
          };
          return;
        }
        if (componentId && (event.shiftKey || !onMoveComponent)) return;
        if (componentId && geometry.features.some(({ id, placement }) =>
          id === componentId && (placement.locked || placement.positionLocked))) return;
        if (componentId && componentId !== selected) onComponent(componentId);
        gesture.current = {
          pointer: event.pointerId, clientX: event.clientX, clientY: event.clientY,
          start: { x: location.x, y: -location.y }, componentId, append: event.shiftKey,
        };
      }}
      onPointerMove={(event) => {
        if (resizePointer.current === event.pointerId) {
          const point = pointerOnCanvas(event, true);
          if (point) setCorner(snapShape(point.x, point.y));
          return;
        }
        const shape = shapeDrag.current;
        if (shape?.pointer === event.pointerId) {
          if (!(event.buttons & 1)) {
            cancelGesture();
            return;
          }
          if (!suppressClick.current && Math.hypot(event.clientX - shape.x, event.clientY - shape.y) < 4) return;
          const location = pointerOnCanvas(event, true);
          if (!location) return;
          if (!suppressClick.current) {
            event.currentTarget.setPointerCapture(event.pointerId);
            event.currentTarget.focus({ preventScroll: true });
            suppressClick.current = true;
          }
          const p = snapShape(location.x, location.y);
          if (shape.drawing) setDrawPoint(p);
          else {
            const offset = { x: p.x - shape.start.x, y: p.y - shape.start.y };
            if (shape.area) setShapePreview(editBoardShape(shape.area, shape.handle, p, offset));
            if (shape.hole) setHolePreview(editOpening(shape.hole, shape.handle, p, offset));
            if (shape.graphic) setGraphicDrag({ id: shape.graphic.id, offset });
          }
          return;
        }
        const target = event.target as Element;
        const hovering = event.buttons === 0 && selectionEnabled;
        const copper = hovering ? copperHit(target) : undefined;
        setCanvasCopperHover((previous) => previous?.kind === copper?.kind && previous?.id === copper?.id ? previous : copper);
        setCanvasArtworkHover(event.buttons === 0 && selectionEnabled ? (event.target as Element)
          .closest('[data-board-artwork-target]')?.getAttribute('data-board-artwork-target') : undefined);
        const current = gesture.current;
        if (current?.pointer === event.pointerId && selectionEnabled) {
          if (!(event.buttons & 1)) {
            cancelGesture();
            return;
          }
          if (!suppressClick.current && Math.hypot(event.clientX - current.clientX, event.clientY - current.clientY) < 4)
            return;
          const location = pointerOnCanvas(event, true);
          if (!location) return;
          if (!suppressClick.current) {
            event.currentTarget.setPointerCapture(event.pointerId);
            event.currentTarget.focus({ preventScroll: true });
            suppressClick.current = true;
          }
          const point = { x: location.x, y: -location.y };
          if (current.track) {
            setDragPreview({ point, track: trackDrag(current, point) });
            return;
          }
          const offset = current.componentId && onMoveComponent?.(current.componentId,
            { x: point.x - current.start.x, y: point.y - current.start.y }, false);
          setDragPreview({ point, offset: offset || undefined });
          return;
        }
        if (event.buttons === 0) hintPad(target);
        const next = event.buttons === 0 && (selectionEnabled || routing) && pointerOnCanvas(event)
          ? selectionTarget(event.target as Element) : undefined;
        setHover((previous) => previous?.componentId === next?.componentId &&
          previous?.padId === next?.padId && previous?.padLayer === next?.padLayer && previous?.routeId === next?.routeId ? previous : next);
      }}
      onPointerUp={(event) => {
        if (resizePointer.current === event.pointerId) {
          const point = pointerOnCanvas(event, true);
          cancelGesture();
          if (point && corner) {
            viewport.current?.hold();
            onResizeBoard?.(snapShape(point.x, point.y));
          }
          return;
        }
        const shape = shapeDrag.current;
        if (shape?.pointer === event.pointerId && event.button === 0) {
          const location = suppressClick.current && pointerOnCanvas(event, true);
          cancelGesture();
          if (!location) return;
          const p = snapShape(location.x, location.y);
          const offset = { x: p.x - shape.start.x, y: p.y - shape.start.y };
          if (shape.drawing) copperDrawing?.finish([shape.start, p]);
          else if (shape.area) {
            const next = editBoardShape(shape.area, shape.handle, p, offset);
            if (next !== shape.area) onReshapeArea(shape.target, next);
          }
          else if (shape.hole) {
            const next = editOpening(shape.hole, shape.handle, p, offset);
            if (next !== shape.hole) onReshapeHole(next);
          }
          else if (shape.graphic && (offset.x || offset.y)) onMoveGraphic(shape.graphic, offset);
          return;
        }
        const current = gesture.current;
        if (current?.pointer !== event.pointerId || event.button !== 0) return;
        const location = suppressClick.current && selectionEnabled && pointerOnCanvas(event, true);
        cancelGesture();
        if (!location) return;
        const point = { x: location.x, y: -location.y };
        if (current.track) {
          const action = trackDrag(current, point);
          if (action) {
            onRouteObject(current.track.id, current.track.netId, current.start);
            onMoveTrack(action);
          }
        } else if (current.componentId) {
          onMoveComponent?.(current.componentId,
            { x: point.x - current.start.x, y: point.y - current.start.y }, true);
        } else {
          const box = marqueeBounds(current.start, point);
          const inside = ([, bounds]: [string, CanvasBounds]) => bounds.left >= box.left &&
            bounds.right <= box.right && bounds.top >= box.top && bounds.bottom <= box.bottom;
          onSelectArea([...selectionBounds.components].filter(inside).map(([id]) => id),
            [...selectionBounds.routes].filter(inside).map(([id]) => id), current.append);
        }
      }}
      onPointerCancel={cancelGesture}
      onLostPointerCapture={cancelGesture}
      onFocus={event => hintPad(event.target)}
      onBlur={() => onPadHint?.('')}
      onPointerLeave={() => { onPadHint?.(''); setHover(undefined); setCanvasCopperHover(undefined); setCanvasArtworkHover(undefined); }}
      onClickCapture={(event) => {
        if (suppressClick.current) {
          suppressClick.current = false;
          event.stopPropagation();
          return;
        }
        if (routing && event.button === 0) {
          const hit = padAt(event.target as Element);
          if (hit) {
            event.stopPropagation();
            // A transformed copper land can be offset from its logical pad origin.
            const point = pointerOnCanvas(event);
            const snap = point && routeSnapAt(point.x, point.y, point.unitsPerPixel);
            const padKey = `${hit.feature.placement.id}:${hit.pad.id}:${routingSnap.layer}`;
            onPad(hit.feature.id, hit.pad.id, snap?.id === padKey ? snap.snap.position : hit.pad.position);
            return;
          }
        }
        if (picking) {
          pickAt(event);
          return;
        }
        if (textDrawing && event.button === 0) {
          const location = pointerOnCanvas(event);
          if (location) {
            event.stopPropagation();
            onLocation(location.x, location.y);
          }
          return;
        }
        if (copperDrawing && event.button === 0) {
          const location = pointerOnCanvas(event);
          if (!location) return;
          event.stopPropagation();
          if (copperDrawing.shape === 'round-hole') {
            const p = copperDrawing.snap(location.x, location.y);
            copperDrawing.finish([p, { x: p.x + 1500000, y: p.y }]);
          } else if (copperDrawing.shape !== 'rectangle' && copperDrawing.shape !== 'ellipse') {
            copperDrawing.add(copperDrawing.snap(location.x, location.y), event.detail > 1);
          }
          return;
        }
        if (selectionEnabled && event.button === 0) {
          const hit = copperHit(event.target);
          if (hit) {
            event.stopPropagation();
            onSelectCopper(hit);
            return;
          }
        }
        if (!placementActive) return;
        if (event.button !== 0 || event.shiftKey) return;
        const location = pointerOnCanvas(event);
        if (!location) return;
        event.stopPropagation();
        onLocation(location.x, location.y);
      }}
      tabIndex={0}
      aria-label="Board drawing"
      onKeyDown={(event) => {
        if ((selectionEnabled || routing) && (event.key === 'Enter' || event.key === ' ')) {
          const hit = padAt(event.target as Element);
          if (hit) {
            event.preventDefault();
            onPad(hit.feature.id, hit.pad.id, hit.pad.position);
            return;
          }
        }
        if (event.key === 'Escape' && (gesture.current || shapeDrag.current || resizePointer.current !== undefined)) {
          cancelGesture();
          event.preventDefault();
          return;
        }
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        const point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        if (areaEditing?.kind === 'polygon' && selectedCopper && canPickOnLayers(pickableLayers, selectedCopper)) {
          const [a, b] = areaEditing.vertices;
          onContextCommand(point, { copper: selectedCopper, at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } });
        } else onContextCommand(point);
      }}
      onContextMenu={(event) => {
        if (event.detail === 0 && !event.clientX && !event.clientY) return;
        event.preventDefault();
        event.stopPropagation();
        if (gesture.current || shapeDrag.current) {
          cancelGesture();
          return;
        }
        const element = event.target as Element;
        const hit = element.closest('[data-component], [data-track], [data-via]');
        const handle = element.closest('[data-pcb-shape-handle]')?.getAttribute('data-pcb-shape-handle');
        const artworkIndex = element.closest('[data-board-artwork-index]')?.getAttribute('data-board-artwork-index');
        const graphic = board.annotations?.graphics?.[Number(artworkIndex)];
        const location = pointerOnCanvas(event);
        const at = location && { x: Math.round(location.x), y: Math.round(-location.y) };
        const pad = element.closest('[data-board-pad]');
        const padId = pad?.getAttribute('data-board-pad');
        const padLayer = pad?.getAttribute('data-board-pad-layer');
        const componentId = hit?.getAttribute('data-component') ?? undefined;
        const feature = padId && geometry.features.find(({ id }) => id === componentId);
        let routeStart: BoardContextTarget['routeStart'];
        if (!routing && at && feature && (padLayer === 'top' || padLayer === 'bottom') &&
          canPickOnLayers(pickableLayers, { kind: 'pad', layer: padLayer })) {
          const target = snapRouteTarget(
            routingSnapTargets(board).filter(({ id }) => id === `${feature.placement.id}:${padId}:${padLayer}`),
            at, 0, padLayer,
          );
          if (target) routeStart = { ...target.snap, label: routeStartLabels.get(target.id) };
        }
        let copper = handle === undefined ? copperHit(event.target) : selectedCopper;
        let shapeHandle = handle === undefined ? undefined : Number(handle);
        if (!hit && at && areaEditing?.kind === 'polygon' && selectedCopper && canPickOnLayers(pickableLayers, selectedCopper) &&
            (!copper || copper.kind === selectedCopper.kind && copper.id === selectedCopper.id)) {
          const matrix = svgDrawingMatrix(event.currentTarget.querySelector('svg'));
          const context = polygonContextHit(areaEditing, at, 5 / Math.hypot(matrix.a, matrix.b));
          if (context.near) {
            copper = selectedCopper;
            shapeHandle ??= context.handle;
          }
        }
        onContextCommand({ x: event.clientX, y: event.clientY }, {
          componentId,
          routeId: hit?.getAttribute('data-track') ?? hit?.getAttribute('data-via') ?? undefined,
          copper, artwork: graphic && boardArtworkTarget(graphic, Number(artworkIndex)), at, handle: shapeHandle, routeStart,
        });
      }}
      onDragOver={onDropComponent && ((event) => {
        if (!event.dataTransfer.types.includes(boardPlacementDragType)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      })}
      onDrop={onDropComponent && ((event) => {
        const id = event.dataTransfer.getData(boardPlacementDragType);
        const location = id && pointerOnCanvas(event);
        if (!location) return;
        event.preventDefault();
        onDropComponent(id, location.x, location.y);
      })}
    >
      <SvgViewport
        label="Board layout"
        renderSheetBar={point => renderSheetBar(point && [point[0] / 1e6, -point[1] / 1e6],
          profileBounds.right - profileBounds.left, profileBounds.bottom - profileBounds.top)}
        editorWheel
        scrollbars
        gridSpacing={gridSpacing}
        gridOverBoard
        cameraKey={cameraKey}
        rulerUnits={showRulers ? { unitsPerMillimeter: 1_000_000, yUp: true } : undefined}
        viewportRef={viewport}
        fit={[
          area.left - margin,
          area.top - margin,
          area.right - area.left + 2 * margin,
          area.bottom - area.top + 2 * margin,
        ]}
        onLocation={(x, y, unitsPerPixel) => {
          const routeTarget = routeSnapAt(x, y, unitsPerPixel);
          if (routeTarget) {
            routingSnap.connect(routeTarget.snap, routeStartLabels.get(routeTarget.id));
            return;
          }
          if (onMeasure) {
            const vertices = board.profile
              ? [board.profile.outline, ...board.profile.cutouts]
                  .flatMap((loop) => loop.map(({ start }) => start))
              : board.outline ?? [];
            const snapped = snapMeasurementPoint({ x, y: -y }, [
              ...vertices,
              ...(board.tracks ?? []).filter(({ layerId }) => visible(layerId))
                .flatMap(({ start, end }) => [start, end]),
              ...(board.vias ?? []).map(({ positionNm }) => positionNm),
              ...(board.mechanicalHoles ?? []).flatMap(({ start, end }) => [start, end]),
              ...(board.jumpers ?? []).flatMap(({ start, end }) => [start, end]),
              ...(datum ? [datum] : []),
              ...geometry.features.filter(({ placement }) => visible(placement.side))
                .flatMap(({ pads }) => pads.map(({ position }) => position)),
            ], 10 * unitsPerPixel);
            if (snapped) {
              onMeasure(snapped);
              return;
            }
          }
          onLocation(x, y);
        }}
        renderUnderlay={(project, scale) => {
          const [left, top] = project(profileBounds.left, profileBounds.top);
          const [right, bottom] = project(corner?.x ?? profileBounds.right, corner ? -corner.y : profileBounds.bottom);
          return <>
          {/* Rasterize the outline in display pixels so large board coordinates cannot clip its edges. */}
          <path data-board-profile=""
            d={[geometry.profile.outer, ...geometry.profile.holes].map((contour) =>
              'M' + contour.map(({ x, y }) => project(x, -y).join(',')).join(' L') + ' Z',
            ).join(' ')}
            fill={'#104f48'}
            fillOpacity={0.96}
            fillRule="evenodd"
            stroke={hiddenLayers.has('Edge.Cuts') ? 'none' : '#445464'}
            strokeWidth={Math.max(1, margin * 0.065 * scale)}
            pointerEvents="none"
          />
          {onResizeBoard && <>
            {corner && <g pointerEvents="none">
              <path d={'M' + left + ' ' + top + 'H' + right + 'V' + bottom + 'H' + left + 'Z'}
                fill="none" stroke="#f6ac42" strokeDasharray="6 4" strokeWidth={2} />
              <text x={right - 12} y={bottom - 12} textAnchor="end" fill="#112d37" stroke="white" strokeWidth={3} paintOrder="stroke">
                {(corner.x - profileBounds.left) / 1e6} × {(-corner.y - profileBounds.top) / 1e6} mm
              </text>
            </g>}
            <rect data-resize-board="" x={right - 8} y={bottom - 8} width={16} height={16} rx={3}
              pointerEvents="all" cursor="nwse-resize" stroke="#09554e" strokeWidth={2} fill="white" />
          </>}
          </>;
        }}
        renderDrawingOverlay={textEditor || copperDrawing || selectionEnabled && (areaEditing || holeEditing || handleTrack || referenceHandles.length) ? (units, visible) => {
          if (textEditor) return <BoardInlineTextEditor {...textEditor} units={units} visible={visible} />;
          if (copperDrawing) return drawPoint && shapeDrag.current && drawingPreview(shapeDrag.current.start, drawPoint);
          const area = shapePreview ?? areaEditing;
          const hole = holePreview ?? holeEditing;
          const handles = (area ? boardShapeHandles(area) : hole ? openingHandles(hole) : [])
            .map(({ position: p, cursor }, index) => ({ p, index, cursor }));
          return <g data-pcb-shape-handles="">
            {handleTrack && (['start', 'end'] as const).map(endpoint =>
              <SelectionHandle key={endpoint} data-track-endpoint={endpoint}
                x={svgLength(handleTrack[endpoint].x)} y={svgLength(-handleTrack[endpoint].y)}
                size={svgLength(units * 8)} offset={svgLength(units * 4)}
                transform={svgLengthTransform} vectorEffect="non-scaling-stroke" pointerEvents="all"
                style={{ cursor: 'move' }} onClick={event => event.stopPropagation()} />)}
            {referenceHandles.map(({ target, placement, graphic }) => {
              const bounds = boundsOf(artworkBounds(graphic));
              const corner = placeFootprintPoint({ x: Math.round(bounds.left), y: Math.round(-bounds.top) }, placement);
              const position = previewArtworkPoint(corner, target);
              return <TextMoveHandle key={target.id} data-footprint-reference-handle={target.id}
                x={svgLength(position.x)} y={svgLength(-position.y)} size={svgLength(units * 12)}
                transform={svgLengthTransform} vectorEffect="non-scaling-stroke" pointerEvents="all"
                style={{ cursor: 'move' }} onClick={(event) => event.stopPropagation()} />;
            })}
            {handles.map(({ p, index, cursor }) => <SelectionHandle key={index} data-pcb-shape-handle={index}
              x={svgLength(p.x)} y={svgLength(-p.y)} size={svgLength(units * 5)} offset={svgLength(units * 2)}
              transform={svgLengthTransform} vectorEffect="non-scaling-stroke" pointerEvents="all" style={{ cursor }} />)}
          </g>;
        } : undefined}
        renderLocationPreview={textDrawing ? (pointer) => pointer && pickableLayers.has(textDrawing.layer) &&
          <g pointerEvents="none" opacity={0.65} data-pcb-text-preview="">
            <FootprintArtwork item={{ ...textDrawing, at: snapShape(pointer[0], pointer[1]) }}
              layerColor={boardLayerById.get(textDrawing.layer).color} />
          </g> : copperDrawing ? (pointer) => {
          const first = copperDrawing.points[0];
          if (pointer && first) return drawingPreview(first, copperDrawing.snap(pointer[0], pointer[1]));
        } : routing ? (pointer) => {
          if (!pointer) return;
          const snap = routeSnapAt(...pointer)?.snap;
          const leg = routingSnap.preview(pointer[0], pointer[1], snap?.position);
          const width = svgLength(Math.max(180_000, trackWidthNm));
          const obstruction = leg?.obstruction;
          const markerSize = 3 * pointer[2];
          return <g pointerEvents="none">
            {leg && <path
              data-route-preview={obstruction ? 'blocked' : 'clear'}
              transform={svgLengthTransform} d={'M' + leg.points.map(point).join(' L')}
              fill="none"
              stroke={obstruction ? '#b72525' : '#1765db'}
              strokeWidth={width}
              strokeDasharray={obstruction ? `${3 * width} ${2 * width}` : undefined}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity="0.8"
            />}
            {snap && <circle
              data-route-snap=""
              {...svgCircle(snap.position.x, -snap.position.y, 5 * pointer[2])}
              fill="none"
              stroke="#163f92"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />}
            {obstruction && <g data-route-blocked-marker=""
              transform={svgTranslation(obstruction.point.x, -obstruction.point.y)}>
              <circle {...svgCircle(0, 0, markerSize * 1.8)} fill="white" />
              <path d={`M${-markerSize},${-markerSize} L${markerSize},${markerSize} M${markerSize},${-markerSize} L${-markerSize},${markerSize}`}
                fill="none" stroke="#b72525" strokeWidth={2}
                strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </g>}
          </g>;
        } : offsets && ((pointer) => previewAt(pointer && [pointer[0], pointer[1]]))}
      >
        {!hiddenLayers.has('Edge.Cuts') && geometry.profile.holes.map((outline, index) => {
          const id = String(index);
          const shape = board.profile?.cutoutShapes?.[index] ?? { kind: 'polygon' as const, vertices: outline };
          return <BoardShapeDrawing key={id} shape={visibleArea('cutout', id, shape)} attributes={{
            ...copperAttributes({ kind: 'cutout', id, label: `Cutout ${index + 1}`, layer: 'both' }),
            fill: 'transparent', ...copperHighlight('cutout', id, '#465b52'),
            vectorEffect: 'non-scaling-stroke', pointerEvents: copperPointerEvents({ kind: 'cutout', id, label: '', layer: 'both' }),
          }} />;
        })}
        {board.placementAreas
          ?.filter(({ side }) => side === 'both' || visible(side))
          .map(({ id, kind, outline, name, side, shape }) => (
            <BoardShapeDrawing key={id} shape={visibleArea('area', id, shape ?? { kind: 'polygon', vertices: outline })} attributes={{
              ...copperAttributes({ kind: 'area', id, label: name, layer: side }), 'data-placement-area': id,
              fill: kind === 'keep-out' ? '#a32957' : '#177a64', fillOpacity: 0.12,
              ...copperHighlight('area', id, kind === 'keep-out' ? '#a32957' : '#177a64'),
              vectorEffect: 'non-scaling-stroke', pointerEvents: copperPointerEvents({ kind: 'area', id, label: name, layer: side }),
            }} />
          ))}
        {board.routingRegions
          ?.filter(({ side }) => side === 'both' || visible(side))
          .map(({ id, outline, name, side, shape }) => (
            <BoardShapeDrawing key={id} shape={visibleArea('region', id, shape ?? { kind: 'polygon', vertices: outline })} attributes={{
              ...copperAttributes({ kind: 'region', id, label: name, layer: side }), 'data-routing-region': id,
              fill: '#785193', fillOpacity: 0.12, ...copperHighlight('region', id, '#785193'),
              vectorEffect: 'non-scaling-stroke', pointerEvents: copperPointerEvents({ kind: 'region', id, label: name, layer: side }),
            }} />
          ))}
        <ZoneCopper fills={zoneFills} visibleCopper={visibleCopper} selectedNet={selectedNet} />
        {board.zones?.filter(({ layerId }) => visible(layerId)).map((zone) => {
          const style = {
            ...copperAttributes({
              kind: 'zone', id: zone.id, layer: zone.layerId,
              label: board.nets?.find(({ id }) => id === zone.netId)?.name ?? 'Unassigned',
            }), fill: 'none', ...copperHighlight('zone', zone.id, '#785193'),
            vectorEffect: 'non-scaling-stroke',
            pointerEvents: copperPointerEvents({ kind: 'zone', id: zone.id, label: '', layer: zone.layerId }),
          };
          return <React.Fragment key={zone.id}>
            <BoardShapeDrawing shape={visibleArea('zone', zone.id, zone.shape ?? { kind: 'polygon', vertices: zone.outline })} attributes={style} />
            {zone.cutouts.map(({ outline }, index) =>
              <BoardShapeDrawing key={index} shape={{ kind: 'polygon', vertices: outline }} attributes={style} />)}
          </React.Fragment>;
        })}
        {board.mechanicalHoles?.map(
          ({ id, start, end, widthNm, landWidthNm, screwHeadDiameterNm, screwHeadSide, bodyClearanceNm }, index) => (
            <g key={id} data-hole={id} pointerEvents="none">
              {screwHeadDiameterNm !== undefined &&
                (screwHeadSide === 'both' || visible(screwHeadSide)) && (
                  <g fill="none" stroke="#9e6813" strokeDasharray="4 3">
                    <circle
                      data-screw-head={screwHeadSide}
                      {...svgCircle(start.x, -start.y, screwHeadDiameterNm / 2)}
                      vectorEffect="non-scaling-stroke"
                    />
                    {!!bodyClearanceNm && (
                      <circle
                        data-screw-body-clearance={screwHeadSide}
                        {...svgCircle(start.x, -start.y, screwHeadDiameterNm / 2 + bodyClearanceNm)}
                        vectorEffect="non-scaling-stroke"
                      />
                    )}
                  </g>
                )}
              {landWidthNm && (
                <path
                  transform={svgLengthTransform} d={`M${point(start)} L${point(end)}`}
                  stroke="#b17a2d"
                  strokeLinecap="round"
                  strokeWidth={svgLength(landWidthNm)}
                />
              )}
              <BoardOpeningDrawing opening={holePreview?.id === id ? holePreview : { start, end, widthNm }} attributes={{
                'data-board-opening': '',
                ...copperAttributes({ kind: 'hole', id, label: `${samePoint(start, end) ? 'Hole' : 'Slot'} ${index + 1}`, layer: 'both' }),
                pointerEvents: copperPointerEvents({ kind: 'hole', id, label: '', layer: 'both' }),
                fill: '#fff', ...copperHighlight('hole', id, 'none'),
              }} />
            </g>
          ),
        )}
        {visible('top') &&
          board.jumpers?.map(
            ({
              id,
              reference,
              fitted,
              start,
              end,
              landWidthNm,
              drillNm,
              netId,
            }) => (
              <g key={id} data-wire-jumper={id} {...copperAttributes({ kind: 'jumper', id, label: reference, layer: 'top' })}
                transform={graphicDrag?.id === id ? svgTranslation(graphicDrag.offset.x, -graphicDrag.offset.y) : undefined}
                pointerEvents={copperPointerEvents({ kind: 'jumper', id, label: reference, layer: 'top' }, 'visiblePainted')}>
                <BoardLineDrawing points={[start, end]} selected={selectedCopper?.kind === 'jumper' && selectedCopper.id === id}
                  hover={copperHovered('jumper', id)}
                  attributes={{ ...copperHighlight('jumper', id, fitted ? '#744501' : '#777'), vectorEffect: 'non-scaling-stroke' }} />
                {[start, end].map((position, index) => (
                  <g key={index}>
                    <PadShapeDrawing shape={{ kind: 'capsule', start: position, end: position, widthNm: landWidthNm }}
                      attributes={{ 'data-jumper-end': index === 0 ? 'A' : 'B' }}
                      colour={netId === selectedNet ? netHighlight : '#b17a2d'} hovered={copperHovered('jumper', id)} />
                    <circle
                      data-board-opening=""
                      {...svgCircle(position.x, -position.y, drillNm / 2)}
                      fill="white"
                      pointerEvents="none"
                    />
                  </g>
                ))}
                <ScaledSvgText
                  x={(start.x + end.x) / 2}
                  y={-(start.y + end.y) / 2 - margin * 0.12}
                  fontSize={margin * 0.24}
                  pointerEvents="none"
                >
                  {reference}
                  {fitted ? '' : ' (DNP)'}
                </ScaledSvgText>
              </g>
            ),
          )}
        <g onClick={selectRoute}>
          <RoutedCopper tracks={trackPreview ?? board.tracks}
            selectedIds={dragPreview?.track ? new Set([dragPreview.track.trackId]) : selectedRoutes} vias={board.vias} nets={board.nets}
            visibleCopper={visibleCopper} selectedNet={selectedNet} picking={picking} pickableLayers={pickableLayers} hoveredId={hoveredRouteId} />
        </g>
        {(
          airwires ??
          [...netAnchors].flatMap(([netId, [start, ...anchors]]) =>
            anchors.map((end) => ({ netId, start, end })),
          )
        ).map(({ netId, start, end }, index) => (
          <path
            key={netId + ':' + index} data-airwire={netId}
            onClick={onAirwire && (event => { event.stopPropagation(); onAirwire({ start, end, netId }); })}
            transform={svgLengthTransform} d={'M' + point(start) + ' L' + point(end)}
            stroke={netId === selectedNet ? netHighlight : '#daffef'}
            fill="none"
            strokeWidth={1.25}
            strokeDasharray="4 4"
            vectorEffect="non-scaling-stroke"
            pointerEvents={onAirwire ? 'stroke' : 'none'}
          />
        ))}
        <g onClick={selectPlacement}>
          {geometry.features.map((feature) => {
            const lands = feature.copper.length ? feature.copper : feature.pads;
            const highlightedNet = selectedNet && lands.some(({ netId }) => netId === selectedNet)
              ? selectedNet : '';
            const footprint = <PlacedFootprint key={feature.id} feature={feature} margin={margin}
              definition={partDefinitions.get(feature.placement.deviceId)}
              selected={feature.id === selected} inGroup={group.has(feature.id)}
              selectedPad={feature.id === selected ? selectedPad : undefined}
              selectedNet={highlightedNet} visibleCopper={visibleCopper} picking={picking} pickableLayers={pickableLayers}
              hovered={hoveredComponentId === feature.id} hoveredPad={hoveredPadId} hoveredPadLayer={hoveredPadLayer} />;
            return feature.id === movingId ? <g key={feature.id} opacity={0.7} data-footprint-move-preview=""
              transform={svgTranslation(dragPreview.offset.x, -dragPreview.offset.y)}>{footprint}</g> : footprint;
          })}
        </g>
        {apertures.map(({ id, kind, side, polygon }) => {
          const layerId = (side === 'top' ? 'F.' : 'B.') + (kind === 'mask' ? 'Mask' : 'Paste') as BoardLayerId;
          if (hiddenLayers.has(layerId)) return null;
          const color = boardLayerById.get(layerId).color;
          return <path key={id} data-pcb-layer={layerId} transform={svgLengthTransform} d={ring(polygon)}
            fill={color} fillOpacity={0.25} stroke={color} strokeWidth={1.1}
            vectorEffect="non-scaling-stroke" pointerEvents="none" />;
        })}
        {artwork.filter(({ artworkLayer }) => !hiddenLayers.has(artworkLayer)).map(({ target, placement, graphic, artworkLayer }) => (
          <g key={target.id} data-pcb-layer={artworkLayer} data-board-artwork-target={target.id} data-artwork-component={target.componentId}
            data-footprint-reference={target.reference ? target.componentId : undefined}
            {...pickingAttributes?.(target)} onClick={artworkClick(target)}
            data-picked-silk={selectedSilk === target.id || undefined}
            transform={placementTransform(previewArtworkPoint(placement.positionNm, target), placement.rotationMicrodegree, placement.side)}
            pointerEvents={canPickOnLayers(pickableLayers, target) && (picking || selectionEnabled) ? 'visiblePainted' : 'none'}>
            <FootprintArtwork item={graphic} highlighted={selectedSilk === target.id}
              layerColor={artworkLayer.endsWith('SilkS') ? '#f0fff5' : boardLayerById.get(artworkLayer).color} />
            {(hoveredObject?.id === target.id || canvasArtworkHover === target.id) && <FootprintArtwork item={graphic} hoverOutline />}
          </g>
        ))}
        {board.annotations?.graphics?.map((item, index) => {
          if (textEditor?.index === index || hiddenLayers.has(item.layer) || item.kind === 'text' && !item.visible) return null;
          const target = boardArtworkTarget(item, index);
          return <g key={target.id} data-pcb-layer={item.layer} data-board-artwork-target={target.id} data-board-artwork-index={index}
            transform={graphicDrag?.id === target.id ? svgTranslation(graphicDrag.offset.x, -graphicDrag.offset.y) : undefined}
            {...pickingAttributes?.(target)} onClick={artworkClick(target)}
            onDoubleClick={item.kind === 'text' && selectionEnabled && pickableLayers.has(item.layer) ? (event) => {
              event.stopPropagation();
              onEditText(index);
            } : undefined}
            pointerEvents={canPickOnLayers(pickableLayers, target) && (picking || selectionEnabled) ? 'visiblePainted' : 'none'}>
            <FootprintArtwork item={item} layerColor={boardLayerById.get(item.layer).color}
              highlighted={selectedSilk === target.id} />
            {(hoveredObject?.id === target.id || canvasArtworkHover === target.id) && <FootprintArtwork item={item} hoverOutline />}
          </g>;
        })}
        {!hiddenLayers.has('Dwgs.User') && dimensions.map(({ dimension, line }) => {
          const tick = margin * 0.08;
          const dx = line.end.x - line.start.x;
          const dy = line.end.y - line.start.y;
          const length = Math.hypot(dx, dy);
          const tickX = tick * (dx - dy) / length;
          const tickY = tick * (dx + dy) / length;
          const ticks = [line.start, line.end].map(({ x, y }) =>
            `M${svgLength(x - tickX)},${svgLength(-y + tickY)} L${svgLength(x + tickX)},${svgLength(-y - tickY)}`).join(' ');
          return (
            <g key={dimension.id} data-dimension={dimension.id} pointerEvents="none">
              <path
                transform={svgLengthTransform} d={`M${point(dimension.start)} L${point(line.start)} L${point(line.end)} L${point(dimension.end)} ${ticks}`}
                fill="none"
                stroke="#455c73"
                strokeWidth={1.2}
                vectorEffect="non-scaling-stroke"
              />
              <ScaledSvgText
                x={(line.start.x + line.end.x) / 2}
                y={-(line.start.y + line.end.y) / 2 - margin * 0.1}
                fill="#29445e"
                fontSize={margin * 0.28}
                textAnchor="middle"
                paintOrder="stroke" stroke="white" strokeWidth={margin * 0.045}
              >
                {dimensionText(dimension)}
              </ScaledSvgText>
            </g>
          );
        })}
        {datum && !hiddenLayers.has('Dwgs.User') && (
          <g data-measurement-datum pointerEvents="none" transform={svgTranslation(datum.x, -datum.y)}>
            <path
              d={`M${-margin * 0.13},0 H${margin * 0.13} M0,${-margin * 0.13} V${margin * 0.13}`}
              stroke="#455c73"
              strokeWidth={1.5}
              vectorEffect="non-scaling-stroke"
            />
            <ScaledSvgText x={margin * 0.15} y={-margin * 0.15} fill="#29445e" fontSize={margin * 0.24}>Datum</ScaledSvgText>
          </g>
        )}
        {measurement.length === 2 && (
          <path
            transform={svgLengthTransform} d={`M${point(measurement[0])} L${point(measurement[1])}`}
            stroke="#845100"
            strokeWidth={svgLength(margin * 0.055)}
            pointerEvents="none"
          />
        )}
        {proposal && <g data-auto-route-preview="" pointerEvents="none" aria-label="Preview">
          {proposal.addedTracks.map(t => <g key={t.id} transform={svgLengthTransform}>
            <path d={'M' + point(t.start) + ' L' + point(t.end)} stroke="#0b3537" strokeLinecap="round"
              strokeWidth={svgLength(t.widthNm + 180000)} />
            <path d={'M' + point(t.start) + ' L' + point(t.end)} stroke={t.layerId === 'top' ? '#ffcb5c' : '#79dbff'}
              strokeWidth={svgLength(t.widthNm)} strokeLinecap="round" />
            <path d={'M' + point(t.start) + ' L' + point(t.end)} stroke="#143532" strokeWidth={2}
              strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />
          </g>)}
          {proposal.addedVias.map(v => <circle key={v.id} {...svgCircle(v.positionNm.x, -v.positionNm.y, v.diameterNm / 2)}
            fill="#113738" stroke="#ffe076" strokeDasharray="3 2" strokeWidth={3} vectorEffect="non-scaling-stroke" />)}
        </g>}
        {route.length > 0 && (
          <g pointerEvents="none">
            {route.slice(1).map(({ position, layer }, index) => (
              <path
                key={index}
                transform={svgLengthTransform} d={`M${point(route[index].position)} L${point(position)}`}
                stroke={layer === 'top' ? '#b17a2d' : '#397188'}
                strokeWidth={svgLength(Math.max(180_000, trackWidthNm))}
                strokeLinecap="round"
                strokeDasharray="250 120"
                opacity="0.8"
              />
            ))}
          </g>
        )}
        {trackEdit && <TrackEditOverlay {...trackEdit} radius={margin * 0.27} />}
        {deletion && <RouteDeletionOverlay tracks={deletion.tracks} vias={deletion.vias} corners={deletion.corners} />}
        {checkMarker && (
          <circle
            data-check-marker=""
            {...svgCircle(checkMarker.x, -checkMarker.y, margin / 3)}
            stroke="#bd2222"
            vectorEffect="non-scaling-stroke"
            strokeWidth={2}
            fill="none"
            pointerEvents="none"
          />
        )}
        {!movingId && selectedOutlines.map(({ id, bounds }) => bounds &&
          <SelectionOutline key={id} bounds={bounds} />)}
        {marquee && <g transform={svgLengthTransform}>
          <SelectionMarquee x={svgLength(marquee.left)} y={svgLength(marquee.top)}
            width={svgLength(marquee.right - marquee.left)} height={svgLength(marquee.bottom - marquee.top)} />
        </g>}
      </SvgViewport>
    </div>
  );
}
