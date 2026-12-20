import React, { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { wheelZoomFactor, zoomStepFactor } from '../../util/editorZoom';
import { Ruler } from '../controls/Ruler';
import { DrawingViewportFrame } from './DrawingViewportFrame';

export type SvgViewBox = readonly [number, number, number, number];
export interface SvgViewportHandle {
  fit(view?: SvgViewBox): void;
  camera(): SvgViewBox;
  hold(): void;
  clearPointer(): void;
  zoom(direction: 'in' | 'out', point?: { x: number; y: number }): void;
}

export function svgDrawingMatrix(svg?: SVGSVGElement | null) {
  return svg?.querySelector<SVGGElement>(':scope > [data-svg-drawing]')?.getScreenCTM();
}

function localPoint(scene: SVGGElement | null, clientX: number, clientY: number) {
  const matrix = scene?.getScreenCTM()?.inverse();
  return matrix && new DOMPoint(clientX, clientY).matrixTransform(matrix);
}

const cameras = new WeakMap<object, SvgViewBox>();

/** An SVG sheet viewport with independent display coordinates and pointer transforms. */
export function SvgViewport({
  label,
  fit,
  height = '100%',
  rulerUnits,
  editorWheel = false,
  scrollbars = false,
  gridSpacing,
  gridOverBoard,
  cameraKey,
  viewportRef,
  children,
  onLocation,
  renderLocationPreview,
  renderUnderlay,
  renderDrawingOverlay,
  renderSheetBar,
}: {
  label: string;
  fit: SvgViewBox;
  height?: string | number;
  editorWheel?: boolean;
  scrollbars?: boolean;
  gridSpacing?: number;
  gridOverBoard?: boolean;
  cameraKey?: object;
  rulerUnits?: { unitsPerMillimeter: number; yUp: boolean };
  viewportRef?: React.Ref<SvgViewportHandle>;
  children: React.ReactNode;
  onLocation?(x: number, y: number, unitsPerPixel: number): void;
  renderLocationPreview?(position?: readonly [number, number, number]): React.ReactNode;
  renderUnderlay?(project: (x: number, y: number) => readonly [number, number], scale: number): React.ReactNode;
  renderSheetBar?(position?: readonly [number, number]): React.ReactNode;
  renderDrawingOverlay?(unitsPerPixel: number, visible: SvgViewBox): React.ReactNode;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const scene = useRef<SVGGElement>(null);
  const drag = useRef<{ x: number; y: number; pointer: number }>();
  const [view, setView] = useState<SvgViewBox>(() => cameraKey && cameras.get(cameraKey));
  useLayoutEffect(() => {
    if (!cameraKey) return;
    if (view) cameras.set(cameraKey, view);
    else cameras.delete(cameraKey);
  }, [cameraKey, view]);
  const [pointer, setPointer] = useState<readonly [number, number, number]>();
  const [fitX, fitY, fitWidth, fitHeight] = fit;
  const current = view ?? fit;
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [rulerPointer, setRulerPointer] = useState<{ x: number; y: number }>();
  const [x, y, width, viewHeight] = current;
  const scale = Math.min(size.width / width, size.height / viewHeight);
  const zeroX = (size.width - width * scale) / 2 - x * scale;
  const zeroY = (size.height - viewHeight * scale) / 2 - y * scale;
  const gridId = useId();
  const baseGridGap = (gridSpacing ?? 0) * scale;
  // Use a coarser multiple of the snap grid when its points would overlap on screen.
  const decade = baseGridGap > 0 ? 10 ** Math.max(0, Math.floor(Math.log10(6 / baseGridGap))) : 1;
  const scaledGap = baseGridGap * decade;
  const gridGap = scaledGap > 0 ? scaledGap * ([1, 2, 5, 10].find((factor) => scaledGap * factor >= 6) ?? 10) : 0;
  const pixelsPerMillimeter = scale * (rulerUnits?.unitsPerMillimeter ?? 1);
  const yDirection = rulerUnits?.yUp ? -1 : 1;
  const horizontalScroll = useRef<HTMLDivElement>(null);
  const verticalScroll = useRef<HTMLDivElement>(null);
  // Keep a navigable margin around the fitted board at every zoom level.
  // Include the current viewport so fit-to-selection and wheel pan can land outside it.
  const scrollRange = (origin: number, visiblePixels: number, fittedOrigin: number, fittedSpan: number) => {
    const minimum = Math.min(fittedOrigin - fittedSpan, origin);
    const maximum = Math.max(fittedOrigin + 2 * fittedSpan, origin + visiblePixels / scale);
    return { minimum, extent: Math.ceil((maximum - minimum) * scale), offset: (origin - minimum) * scale };
  };
  const horizontal = scrollbars && scale > 0 ? scrollRange(-zeroX / scale, size.width, fitX, fitWidth) : undefined;
  const vertical = scrollbars && scale > 0 ? scrollRange(-zeroY / scale, size.height, fitY, fitHeight) : undefined;

  useLayoutEffect(() => {
    if (horizontal && horizontalScroll.current)
      horizontalScroll.current.scrollLeft = horizontal.offset;
    if (vertical && verticalScroll.current)
      verticalScroll.current.scrollTop = vertical.offset;
  }, [horizontal?.offset, horizontal?.extent, vertical?.offset, vertical?.extent]);

  // A native arrow-key animation can still deliver scroll events after
  // Fit has reset the view. Move the focused scrollbar in one step.
  function stepScroll(event: React.KeyboardEvent<HTMLDivElement>, axis: 'x' | 'y') {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const [back, forward] = axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    if (event.key !== back && event.key !== forward) return;
    event.preventDefault();
    const distance = event.key === forward ? 40 : -40;
    if (axis === 'x') event.currentTarget.scrollLeft += distance;
    else event.currentTarget.scrollTop += distance;
  }

  function scrollCamera(axis: 'x' | 'y', position: number) {
    const range = axis === 'x' ? horizontal : vertical;
    if (!range || Math.abs(position - range.offset) <= 1) return;
    const delta = (position - range.offset) / scale;
    setPointer(undefined);
    setView(([x, y, width, height] = current) =>
      [axis === 'x' ? x + delta : x, axis === 'y' ? y + delta : y, width, height]);
  }

  useLayoutEffect(() => {
    const element = svg.current;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((size) => size.width === width && size.height === height
        ? size : { width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function zoomBy(factor: number, point?: { x: number; y: number }) {
    const anchor = point && localPoint(scene.current, point.x, point.y);
    setPointer(undefined);
    setView((last) => {
      const [x, y, width, height] = last ?? [fitX, fitY, fitWidth, fitHeight];
      const nextWidth = Math.max(fitWidth / 64, Math.min(fitWidth * 8, width / factor));
      const ratio = nextWidth / width;
      const anchorX = anchor?.x ?? x + width / 2;
      const anchorY = anchor?.y ?? y + height / 2;
      return [
        anchorX + (x - anchorX) * ratio,
        anchorY + (y - anchorY) * ratio,
        nextWidth,
        height * ratio,
      ];
    });
  }

  useImperativeHandle(viewportRef, () => ({
    camera() { return view; },
    hold() { setView(last => last ?? current); },
    clearPointer() { setPointer(undefined); },
    fit(next) {
      setPointer(undefined);
      setView(next);
    },
    zoom(direction, point) {
      zoomBy(zoomStepFactor(direction), point);
    },
  }));

  useEffect(() => {
    const element = svg.current;
    function wheel(event: WheelEvent) {
      const factor = wheelZoomFactor(event, !editorWheel);
      if (factor !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        zoomBy(factor, { x: event.clientX, y: event.clientY });
        return;
      }
      if (!editorWheel || event.ctrlKey || event.shiftKey || (!event.deltaX && !event.deltaY)) return;
      event.preventDefault();
      const matrix = scene.current?.getScreenCTM();
      if (!matrix || !matrix.a && !matrix.b) return;
      const deltaScale = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? element.clientHeight : 1;
      const drawingDelta = deltaScale / Math.hypot(matrix.a, matrix.b);
      setPointer(undefined);
      setView(([x, y, width, height] = [fitX, fitY, fitWidth, fitHeight]) => [
        x + event.deltaX * drawingDelta,
        y + event.deltaY * drawingDelta,
        width,
        height,
      ]);
    }
    element?.addEventListener('wheel', wheel, { passive: false });
    return () => element?.removeEventListener('wheel', wheel);
  }, [fitX, fitY, fitWidth, fitHeight, editorWheel]);

  const drawing = (
    <svg
      ref={svg}
      role="img"
      aria-label={label}
      width="100%"
      height="100%"
      viewBox={`0 0 ${size.width || 1} ${size.height || 1}`}
      preserveAspectRatio="none"
      data-view-box={current.join(' ')}
      data-fit-view-box={fit.join(' ')}
      onDoubleClick={(event) => {
        if (event.shiftKey) setView(undefined);
      }}
      onPointerDown={(event) => {
        if (event.button !== 1) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        if (renderLocationPreview) setPointer(undefined);
        drag.current = {
          x: event.clientX,
          y: event.clientY,
          pointer: event.pointerId,
        };
      }}
      onPointerMove={(event) => {
        if ((rulerUnits || renderSheetBar) && event.pointerType !== 'touch') {
          const bounds = event.currentTarget.getBoundingClientRect();
          setRulerPointer({ x: event.clientX - bounds.left, y: event.clientY - bounds.top });
        }
        const previous = drag.current;
        if (previous?.pointer !== event.pointerId) {
          if (renderLocationPreview && event.pointerType !== 'touch') {
            const p = localPoint(
              scene.current,
              event.clientX,
              event.clientY,
            );
            const matrix = scene.current?.getScreenCTM();
            if (p && matrix) setPointer([p.x, p.y, 1 / Math.hypot(matrix.a, matrix.b)]);
          }
          return;
        }
        const a = localPoint(scene.current, previous.x, previous.y);
        const b = localPoint(scene.current, event.clientX, event.clientY);
        drag.current = {
          x: event.clientX,
          y: event.clientY,
          pointer: event.pointerId,
        };
        if (a && b)
          setView(([x, y, width, height] = current) => [
            x + a.x - b.x,
            y + a.y - b.y,
            width,
            height,
          ]);
      }}
      onPointerLeave={() => {
        setPointer(undefined);
        if (rulerUnits || renderSheetBar) setRulerPointer(undefined);
      }}
      onLostPointerCapture={() => {
        drag.current = undefined;
      }}
      onClick={(event) => {
        if (event.button !== 0 || event.shiftKey) return;
        const p = localPoint(scene.current, event.clientX, event.clientY);
        if (!p || !onLocation) return;
        const matrix = scene.current?.getScreenCTM();
        onLocation(p.x, p.y, matrix ? 1 / Math.hypot(matrix.a, matrix.b) : 0);
      }}
    >
      {gridGap > 0 && (
        <defs><pattern id={gridId} x={zeroX % gridGap - 1} y={zeroY % gridGap - 1}
          width={gridGap} height={gridGap} patternUnits="userSpaceOnUse">
          <circle cx={1} cy={1} r={0.75} fill={gridOverBoard ? "#82a5a4" : "#617183"} />
        </pattern></defs>
      )}
      {!gridOverBoard && gridGap > 0 && <rect data-drawing-grid="" width="100%" height="100%" fill={`url(#${gridId})`} pointerEvents="none" />}
      {scale > 0 && renderUnderlay?.((x, y) => [x * scale + zeroX, y * scale + zeroY], scale)}
      {gridOverBoard && gridGap > 0 && <rect data-drawing-grid="" width="100%" height="100%" fill={`url(#${gridId})`} pointerEvents="none" />}
      {/* The root maps display pixels. The drawing group owns the camera transform. */}
      <g ref={scene} data-svg-drawing="" visibility={scale > 0 ? undefined : 'hidden'}
        transform={`matrix(${scale} 0 0 ${scale} ${zeroX} ${zeroY})`}>
        {children}
        {scale > 0 && renderDrawingOverlay?.(1 / scale, [-zeroX / scale, -zeroY / scale, size.width / scale, size.height / scale])}
        {renderLocationPreview?.(pointer)}
      </g>
    </svg>
  );

  return (
    <><DrawingViewportFrame height={height} rulers={rulerUnits && {
      horizontal: scale > 0 && <Ruler orientation="horizontal" unit="mm" zoom={100}
        scaleOrign={pixelsPerMillimeter} scrollOffset={0} zeroOffset={zeroX}
        containerSize={size.width}
        mousePosition={rulerPointer ? (rulerPointer.x - zeroX) / pixelsPerMillimeter : null} />,
      vertical: scale > 0 && <Ruler orientation="vertical" unit="mm" zoom={100}
        scaleOrign={pixelsPerMillimeter} scrollOffset={0} zeroOffset={zeroY}
        direction={yDirection} tickAlignment="start" containerSize={size.height}
        mousePosition={rulerPointer ? (rulerPointer.y - zeroY) / (yDirection * pixelsPerMillimeter) : null} />,
    }} scrollbars={scrollbars && <>
        <div className="svg-viewport-scroll-x" ref={horizontalScroll} tabIndex={0} onKeyDown={e => stepScroll(e, 'x')}
          aria-label={label + ' horizontal scroll'} onScroll={(event) => scrollCamera('x', event.currentTarget.scrollLeft)}>
          <div style={{ width: horizontal?.extent }} />
        </div>
        <div className="svg-viewport-scroll-y" ref={verticalScroll} tabIndex={0} onKeyDown={e => stepScroll(e, 'y')}
          aria-label={label + ' vertical scroll'} onScroll={(event) => scrollCamera('y', event.currentTarget.scrollTop)}>
          <div style={{ height: vertical?.extent }} />
        </div>
      </>}>
      {drawing}
    </DrawingViewportFrame>
    {renderSheetBar?.(rulerPointer && scale > 0
      ? [(rulerPointer.x - zeroX) / scale, (rulerPointer.y - zeroY) / scale] : undefined)}
    </>
  );
}
