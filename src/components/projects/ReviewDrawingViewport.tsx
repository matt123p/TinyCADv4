import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  Menu,
  MenuTrigger,
  MenuList,
  MenuItem,
  MenuDivider,
  MenuPopover,
  Toolbar,
  ToolbarButton,
} from '@fluentui/react-components';
import {
  ZoomInRegular,
  ZoomOutRegular,
  SearchRegular,
  ArrowFitRegular,
  RulerRegular,
  ChevronLeftRegular,
  ChevronRightRegular,
  LayerRegular,
  SplitHorizontalRegular,
} from '@fluentui/react-icons';
import { MAX_ZOOM, MIN_ZOOM, ZOOM_STEP } from '../../manipulators/updateView';
import { EditorToolbarDivider, EditorZoomButtons } from '../toolbar/toolbar';
import { Ruler } from '../controls/Ruler';

const border = 100;
type Point = { x: number; y: number };
type Props = {
  inline?: boolean;
  toolbar?: HTMLElement;
  width: number;
  height: number;
  labels: string[];
  compare: boolean;
  rulers: boolean;
  overlay: React.ReactNode;
  before: React.ReactNode;
  after: React.ReactNode;
  focus?: Point;
  previous?: () => void;
  next?: () => void;
};

export function ReviewDrawingViewport(props: Props) {
  const { t } = useTranslation();
  const { width, height, labels, toolbar, focus, previous, next } = props;
  const panes = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState(false);
  const [rulers, setRulers] = useState(!props.inline && props.rulers);
  const [zoom, setZoom] = useState(100);
  const [fitPage, setFitPage] = useState(!!props.inline);
  const scale = zoom / 100;
  const [scroll, setScroll] = useState({ x: border, y: border });
  const [size, setSize] = useState({ x: 0, y: 0 });
  const anchor = useRef<Point>();
  const viewports = () =>
    Array.from(
      panes.current.querySelectorAll<HTMLDivElement>('.circuit-drawing'),
    );
  const scrollTo = (x: number, y: number) =>
    viewports().forEach((el) => el.scrollTo(x, y));

  useLayoutEffect(() => {
    const [el] = viewports();
    // Match Sheet's initial page origin. Newly mounted panes share the same scroll offsets.
    scrollTo(scroll.x, scroll.y);
    const observer = new ResizeObserver(() => {
      if (el.clientWidth) setSize({ x: el.clientWidth, y: el.clientHeight });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [split, rulers]);

  const offset = (length: number, available: number, factor: number) =>
    Math.max(border * factor, (available - length * factor) / 2);
  const originX = offset(width, size.x, scale);
  const originY = offset(height, size.y, scale);

  // Keep the same drawing coordinate under the pointer in both panes.
  function changeZoom(percent: number, event?: WheelEvent) {
    setFitPage(false);
    const el =
      (event?.target as Element)?.closest<HTMLElement>('.circuit-drawing') ||
      viewports()[0];
    const box = el.getBoundingClientRect();
    const x = event ? event.clientX - box.left : el.clientWidth / 2;
    const y = event ? event.clientY - box.top : el.clientHeight / 2;
    if (percent < zoom && zoom <= MIN_ZOOM) return;
    const value = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, percent));
    if (value === zoom) return;
    anchor.current = {
      x:
        ((el.scrollLeft + x - originX) * value) / zoom -
        x +
        offset(width, size.x, value / 100),
      y:
        ((el.scrollTop + y - originY) * value) / zoom -
        y +
        offset(height, size.y, value / 100),
    };
    setZoom(value);
  }
  useLayoutEffect(() => {
    if (anchor.current) {
      scrollTo(anchor.current.x, anchor.current.y);
      anchor.current = undefined;
    }
  }, [zoom]);
  useLayoutEffect(() => {
    if (!focus) return;
    setFitPage(false);
    const [el] = viewports();
    const value = Math.max(zoom, 150);
    const x = ((focus.x + border) * value) / 100 - el.clientWidth / 2;
    const y = ((focus.y + border) * value) / 100 - el.clientHeight / 2;
    if (value === zoom) scrollTo(x, y);
    else {
      anchor.current = { x, y };
      setZoom(value);
    }
  }, [focus]);
  // In history the available drawing area changes as the preview is expanded.
  useLayoutEffect(() => {
    if (!fitPage || !size.x || !size.y) return;
    fit();
  }, [size, fitPage, width, height]);
  function fit() {
    setFitPage(true);
    const [el] = viewports();
    // A compact history preview may need to fit below the editing zoom limit.
    const value = Math.max(
      props.inline ? 1 : MIN_ZOOM,
      Math.min(
        MAX_ZOOM,
        (100 * el.clientWidth) / (width + border * 2),
        (100 * el.clientHeight) / (height + border * 2),
      ),
    );
    setZoom(value);
    scrollTo(0, 0);
  }
  const zoomIn = () => changeZoom(zoom * ZOOM_STEP);
  const zoomOut = () => changeZoom(zoom / ZOOM_STEP);
  useEffect(() => {
    const container = panes.current;
    function wheel(event: WheelEvent) {
      if (!event.ctrlKey && !event.shiftKey) return;
      event.preventDefault();
      event.stopPropagation();
      const steps = event.ctrlKey
        ? Math.max(-1, Math.min(1, -event.deltaY / 100))
        : -Math.sign(event.deltaY);
      changeZoom(zoom * Math.pow(ZOOM_STEP, steps), event);
    }
    container.addEventListener('wheel', wheel, { passive: false });
    return () => container.removeEventListener('wheel', wheel);
  }, [zoom, size.x, size.y]);
  function toggleSplit() {
    setSplit(!split);
  }
  const toggleLabel = split ? 'Overlay' : 'Side by side';
  const toggleIcon = split ? <LayerRegular /> : <SplitHorizontalRegular />;
  const actions = [
    {
      title: t('toolbar.contextMenu.zoomIn'),
      icon: <ZoomInRegular />,
      run: zoomIn,
      disabled: zoom >= MAX_ZOOM,
    },
    {
      title: t('toolbar.contextMenu.zoomOut'),
      icon: <ZoomOutRegular />,
      run: zoomOut,
      disabled: zoom <= MIN_ZOOM,
    },
    {
      title: t('toolbar.contextMenu.zoom100'),
      icon: <SearchRegular />,
      run: () => changeZoom(100),
    },
    { title: 'Fit to page', icon: <ArrowFitRegular />, run: fit },
    ...(props.inline
      ? []
      : [
          {
            title: t('toolbar.toggleRulers'),
            icon: <RulerRegular />,
            run: () => setRulers(!rulers),
            pressed: rulers,
          },
        ]),
    ...(props.compare
      ? [
          { title: toggleLabel, icon: toggleIcon, run: toggleSplit },
          {
            title: 'Previous change',
            icon: <ChevronLeftRegular />,
            run: previous,
            disabled: !previous,
          },
          {
            title: 'Next change',
            icon: <ChevronRightRegular />,
            run: next,
            disabled: !next,
          },
        ]
      : []),
  ];
  function canvas(content: React.ReactNode, label?: string) {
    return (
      <div className="git-canvas">
        {label && <div className="git-revision-label">{label}</div>}
        <div className="git-sheet" data-rulers={rulers}>
          {rulers && (
            <Ruler
              orientation="horizontal"
              zoom={zoom}
              scrollOffset={scroll.x}
              zeroOffset={originX}
              mousePosition={null}
              containerSize={size.x}
            />
          )}
          <div
            className="circuit-drawing"
            tabIndex={0}
            onScroll={(e) => {
              const { scrollLeft: x, scrollTop: y } = e.currentTarget;
              setScroll({ x, y });
              if (split)
                for (const el of viewports()) {
                  if (
                    el !== e.currentTarget &&
                    (Math.abs(el.scrollLeft - x) > 1 ||
                      Math.abs(el.scrollTop - y) > 1)
                  )
                    el.scrollTo(x, y);
                }
            }}
            onKeyDown={(e) => {
              if (e.key === '+' || e.key === '=') zoomIn();
              else if (e.key === '-') zoomOut();
              else if (e.key === '0') changeZoom(100);
              else return;
              e.preventDefault();
            }}
            onPointerDown={(e) => {
              if (e.button === 0 || e.button === 1) {
                if (e.target instanceof SVGElement) e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                e.currentTarget.focus();
              }
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId))
                e.currentTarget.scrollBy(-e.movementX, -e.movementY);
            }}
          >
            <svg
              className="circuit-svg"
              width={Math.max(size.x, (width + border * 2) * scale)}
              height={Math.max(size.y, (height + border * 2) * scale)}
            >
              <g
                transform={
                  'translate(' +
                  originX +
                  ' ' +
                  originY +
                  ') scale(' +
                  scale +
                  ')'
                }
              >
                <rect width={width} height={height} fill="white" />
                <rect className="pageRectangle" width={width} height={height} />
                {content}
                {focus && (
                  <circle
                    cx={focus.x}
                    cy={focus.y}
                    r={26}
                    fill="none"
                    stroke="#1674d1"
                    strokeDasharray="4 3"
                  />
                )}
              </g>
            </svg>
          </div>
          {rulers && (
            <Ruler
              orientation="vertical"
              zoom={zoom}
              scrollOffset={scroll.y}
              zeroOffset={originY}
              mousePosition={null}
              containerSize={size.y}
            />
          )}
        </div>
      </div>
    );
  }
  const controls = (
    <>
      {!props.inline && <EditorToolbarDivider />}
      <EditorZoomButtons
        zoomIn={zoomIn}
        zoomOut={zoomOut}
        canZoomIn={zoom < MAX_ZOOM}
        canZoomOut={zoom > MIN_ZOOM}
      />
      {actions.slice(2).map((a) => (
        <React.Fragment key={a.title}>
          {a.run === toggleSplit && <EditorToolbarDivider />}
          <ToolbarButton
            aria-label={a.title}
            title={a.title}
            icon={a.icon}
            disabled={a.disabled}
            aria-pressed={a.pressed}
            onClick={a.run}
          />
        </React.Fragment>
      ))}
    </>
  );
  return (
    <>
      {toolbar &&
        createPortal(
          props.inline ? (
            <Toolbar size="small" aria-label="Drawing comparison">
              {controls}
            </Toolbar>
          ) : (
            controls
          ),
          toolbar,
        )}
      <Menu openOnContext>
        <MenuTrigger disableButtonEnhancement>
          <div className="git-panes" ref={panes}>
            {split ? (
              <>
                {canvas(props.before, labels[0])}
                {canvas(props.after, labels[1])}
              </>
            ) : (
              canvas(props.overlay)
            )}
          </div>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            {actions.map((a) => (
              <React.Fragment key={a.title}>
                {a.run === toggleSplit && <MenuDivider />}
                <MenuItem
                  icon={a.icon}
                  disabled={a.disabled}
                  onClick={() => a.run?.()}
                >
                  {a.title}
                </MenuItem>
              </React.Fragment>
            ))}
          </MenuList>
        </MenuPopover>
      </Menu>
    </>
  );
}
