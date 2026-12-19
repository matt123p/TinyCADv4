import { newProjectBoard } from '../../io/projectMode';
import { drawingFirstEnabled, panelPinned } from '../../io/boardDrawingMode';
import { useOpenBoards } from '../../io/useOpenBoards';
import { boardOpened, circuitOpened, confirmBoardClose, confirmCircuitOpen, editFootprintLibrary, showOpenedBoard } from '../../io/boardWorkspaceEvents';
import { fileOpen } from '../../io/files';
import { actionSelectDialog } from '../../state/dispatcher/AppDispatcher';
import { uiText } from "../../i18n/uiText";
import { useUiTextLanguage } from "../../i18n/useUiTextLanguage";
import type { ProjectWorkspaceLayout } from '../projects/ProjectWorkspace';
import React, {
  FunctionComponent,
  useState,
  useCallback,
  useEffect,
  lazy,
  Suspense,
} from 'react';
import { useDispatch, useStore } from 'react-redux';
import type { docDrawing } from '../../state/undo/undo';
import { makeStyles } from '@fluentui/react-components';
import ToolbarContainer from '../../state/containers/toolbarContainer';
import { EditorToolbarFrame } from '../toolbar/toolbar';
import SidePanelContainer from '../../state/containers/sidePanelContainer';
import SheetContainer from '../../state/containers/sheetContainer';
import BomContainer from '../../state/containers/bomContainer';
import SheetbarContainer from '../../state/containers/sheetbarContainer';
import BottomPanelContainer from '../../state/containers/bottomPanelContainer';
import { ResizeHandle } from '../panel/ResizeHandle';
import { SidePanelToggle } from '../panel/SidePanelToggle';
import { SimulationFailureDialog } from '../simulation/SimulationFailureDialog';
import { Browser } from '../sheets/browser';
import { tclibLibraryEntry } from '../../model/tclib';
import { BrowserSheetData } from '../../model/dsnView';
import type { StandardLibraryNavigation } from '../../state/actions/libraryActions';

// Keep the chatbot dependency graph out of the hosted web build.
const ChatPanel = (process.env.TARGET_SYSTEM === 'electron' || process.env.TARGET_SYSTEM === 'workspace')
  ? lazy(() => import('../chat/ChatPanel').then((m) => ({ default: m.ChatPanel })))
  : null;

const ProjectWorkspace = ['electron', 'workspace', 'web'].includes(process.env.TARGET_SYSTEM)
  ? lazy(() => import('../projects/ProjectWorkspace'))
  : null;

const BoardWorkspace = lazy(() => import('../pcb/BoardWorkspace'));
const FootprintEditor = lazy(() => import('../projects/FootprintEditorDialog'));

const SimulationSheet = lazy(() =>
  import('../simulation/SimulationSheet').then((m) => ({
    default: m.SimulationSheet,
  })),
);
const ChartWorkspace = lazy(() =>
  import('../simulation/ChartWorkspace').then((m) => ({
    default: m.ChartWorkspace,
  })),
);
const ExampleExplanationPanel = lazy(() =>
  import('../examples/ExampleExplanationPanel').then((m) => ({
    default: m.ExampleExplanationPanel,
  })),
);
const InstrumentWindowHost = lazy(() =>
  import('../simulation/InstrumentWindows').then((m) => ({
    default: m.InstrumentWindowHost,
  })),
);

// TODO: These styles seem common, maybe they should be in a common CSS or utility?
// For now, mirroring what was seen in mainAppElectron.tsx
const useStyles = makeStyles({
  rightPanels: {
    display: 'flex',
    minWidth: 0,
    minHeight: 0,
    maxWidth: '60vw',
    flexShrink: 0,
  },
  toggleButton: {
    position: 'absolute',
    top: '8px',
    right: '8px',
    zIndex: 1000,
    minWidth: '32px',
    padding: '6px',
  },
});

export interface DesignAppProps {
  hasExampleExplanation?: boolean;
  standardLibraryNavigation?: StandardLibraryNavigation;
  simulationPanelActivated?: boolean;
  selectedSpiceControl?: boolean;
  simulationSheet: boolean;
  editSymbol: tclibLibraryEntry;
  selected_sheet: number;
  browserSheets: BrowserSheetData[];
  creating: boolean;
  dialogOpen: boolean;
  cancelCreation: () => void;
}

const SIDE_PANEL_WIDTH_STORAGE_KEY = 'tinycad.sidePanelWidth';
const DEFAULT_SIDE_PANEL_WIDTH = 288;
const MIN_SIDE_PANEL_WIDTH = 220;
const MAX_SIDE_PANEL_WIDTH = 600;

function loadSidePanelWidth(): number {
  try {
    const parsed = parseInt(
      window.localStorage?.getItem(SIDE_PANEL_WIDTH_STORAGE_KEY) || '',
      10,
    );
    if (isNaN(parsed)) {
      return DEFAULT_SIDE_PANEL_WIDTH;
    }

    return Math.max(
      MIN_SIDE_PANEL_WIDTH,
      Math.min(MAX_SIDE_PANEL_WIDTH, parsed),
    );
  } catch {
    return DEFAULT_SIDE_PANEL_WIDTH;
  }
}

function saveSidePanelWidth(width: number) {
  try {
    window.localStorage?.setItem(SIDE_PANEL_WIDTH_STORAGE_KEY, String(width));
  } catch {
    return;
  }
}

export const DesignApp: FunctionComponent<DesignAppProps> = (props) => {
  useUiTextLanguage();
  const dispatch = useDispatch();
  const boards = useOpenBoards();
  const [drawingFirst, setDrawingFirst] = useState(drawingFirstEnabled);
  const [showBrowser, setShowBrowser] = useState(() => panelPinned('files'));
  useEffect(() => {
    const reveal = () => setShowBrowser(true);
    window.addEventListener(newProjectBoard, reveal);
    return () => window.removeEventListener(newProjectBoard, reveal);
  }, []);
  const store = useStore<docDrawing>();
  const { openOrActivate, get, remove, deactivate } = boards;
  const activeBoard = boards.tabs.find(({ id }) => id === boards.activeId);
  const [footprintsHost, setFootprintsHost] = useState<HTMLDivElement>(null);
  const [pcbRightPanelHost, setPcbRightPanelHost] = useState<HTMLElement>(null);
  const [footprintEditorOpen, setFootprintEditorOpen] = useState(false);
  useEffect(() => {
    const canReplaceStandalone = () => {
      const active = get().tabs.find(({ id }) => id === get().activeId);
      return !active?.document.session.busy && (!active?.document.session.dirty || window.confirm('Discard unsaved edits to the current PCB?'));
    };
    const warn = (event: BeforeUnloadEvent) => {
      if (get().tabs.some(({ document }) => document.session.busy || document.session.dirty)) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    const open = (event: WindowEventMap[typeof boardOpened]) => {
      if (store.getState().schematicTabs?.projectRoot) return;
      const { fileId, session } = event.detail;
      openOrActivate({ fileId, session }, canReplaceStandalone);
    };
    const confirmCircuit = (event: Event) => {
      if (!store.getState().schematicTabs?.projectRoot && !canReplaceStandalone()) event.preventDefault();
    };
    const circuit = () => {
      if (store.getState().schematicTabs?.projectRoot) deactivate();
      else remove(get().tabs.map(({ id }) => id));
    };
    const editFootprints = () => setFootprintEditorOpen(true);
    window.addEventListener(boardOpened, open);
    window.addEventListener(confirmCircuitOpen, confirmCircuit);
    window.addEventListener(confirmBoardClose, confirmCircuit);
    window.addEventListener(circuitOpened, circuit);
    window.addEventListener(editFootprintLibrary, editFootprints);
    return () => {
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener(boardOpened, open);
      window.removeEventListener(confirmCircuitOpen, confirmCircuit);
      window.removeEventListener(confirmBoardClose, confirmCircuit);
      window.removeEventListener(circuitOpened, circuit);
      window.removeEventListener(editFootprintLibrary, editFootprints);
    };
  }, [openOrActivate, deactivate, get, remove, store]);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('workspace') === 'pcb' && !get().activeId)
      void import('../../io/boardWorkspace').then(({ newStandaloneBoard }) => showOpenedBoard(newStandaloneBoard()))
        .catch((error) => dispatch(actionSelectDialog('io_failure', { message: String(error) })));
  }, [dispatch, get]);

  useEffect(() => {
    const show = () => dispatch({ type: 'simulation/panel', visible: true });
    window.addEventListener('tinycad:show-charts', show);
    return () => window.removeEventListener('tinycad:show-charts', show);
  }, [dispatch]);
  useEffect(() => {
    if (props.selectedSpiceControl)
      dispatch({ type: 'simulation/panel', visible: true });
  }, [dispatch, props.selectedSpiceControl]);
  const styles = useStyles();
  const [chatOpen, setChatOpen] = useState(false);
  const toggleChat = useCallback(() => setChatOpen(previous => !previous), []);
  const closeChat = useCallback(() => setChatOpen(false), []);
  const chatControls = {
    chatOpen,
    onToggleChat: (process.env.TARGET_SYSTEM === 'electron' || process.env.TARGET_SYSTEM === 'workspace') ? toggleChat : undefined,
  };
  const [sidePanelVisible, setSidePanelVisible] = useState(true);
  const [sidePanelWidth, setSidePanelWidth] = useState(loadSidePanelWidth);
  const [sidePanelResizing, setSidePanelResizing] = useState(false);
  const [bottomPanelHeight, setBottomPanelHeight] = useState(200);
  const [simulationToolbarTarget, setSimulationToolbarTarget] =
    useState<HTMLSpanElement>(null);

  useEffect(() => {
    if (props.standardLibraryNavigation) setSidePanelVisible(true);
  }, [props.standardLibraryNavigation]);

  const toggleSidePanel = useCallback(() => {
    setSidePanelVisible((prev) => !prev);
  }, []);

  const handleSidePanelResize = useCallback((delta: number) => {
    setSidePanelWidth((prev) => {
      const next = Math.max(
        MIN_SIDE_PANEL_WIDTH,
        Math.min(MAX_SIDE_PANEL_WIDTH, prev + delta),
      );
      saveSidePanelWidth(next);
      return next;
    });
  }, []);

  const handleBottomPanelResize = useCallback((delta: number) => {
    setBottomPanelHeight((prev) => Math.max(100, Math.min(500, prev - delta)));
  }, []);

  useEffect(() => {
    if (props.editSymbol) {
      setBottomPanelHeight(350);
    } else if (props.selectedSpiceControl) {
      setBottomPanelHeight(340);
    }
  }, [props.editSymbol, props.selectedSpiceControl]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      event.key !== 'Escape' ||
      event.defaultPrevented ||
      !props.creating ||
      props.dialogOpen
    ) {
      return;
    }
    const target = event.target as HTMLElement;
    if (
      target.closest(
        "input, textarea, [contenteditable=\"true\"], [role=\"dialog\"], [role=\"menu\"]",
      )
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    props.cancelCreation();
  };

  const renderSidebar = (projectSidebar: ProjectWorkspaceLayout['projectSidebar']) => {
    const visible = projectSidebar?.visible ?? sidePanelVisible;
    return (
      <>
        {projectSidebar?.activityBar}
        <div
          className={`side-panel-container${visible ? '' : " side-panel-collapsed"}${sidePanelResizing ? " side-panel-resizing" : ''}${projectSidebar ? " project-side-panel" : ''}`}
          style={visible ? { width: sidePanelWidth } : undefined}
        >
          {visible && (
            <ResizeHandle
              direction="horizontal"
              onResize={handleSidePanelResize}
              onDragStateChange={setSidePanelResizing}
            />
          )}
          {!projectSidebar && !visible && (
            <SidePanelToggle
              className={styles.toggleButton}
              expanded={false}
              onToggle={toggleSidePanel}
            />
          )}
          {projectSidebar ? projectSidebar.content : activeBoard ? (
            <>
            {visible && <SidePanelToggle className="editor-side-panel-toggle" expanded onToggle={toggleSidePanel} />}
            <div className="side-panel-surface project-footprints" role="region" aria-label="Footprints" hidden={!visible} ref={setFootprintsHost} />
          </>
          ) : (
            <SidePanelContainer toggleSidePanel={toggleSidePanel} />
          )}
        </div>
      </>
    );
  };

  const editor = ({ projectSidebar, status, tabs, document, documentToolbar, documentPanel, saveBlocked, chatProject, closeBoard, splitBoard, focusBoard, focusCircuit, boardActive, boardFootprintsRef }: ProjectWorkspaceLayout) => (
    <div
      onKeyDown={handleKeyDown}
      className={`page-container${projectSidebar ? ' project-mode' : ''}${activeBoard && !splitBoard ? ' pcb-window-toolbar' : ''}`}
      style={{ top: process.env.TARGET_SYSTEM === 'electron' ? 0 : undefined }}
    >
      <SimulationFailureDialog />
      {footprintEditorOpen && (
        <Suspense fallback={null}>
          <FootprintEditor onClose={() => setFootprintEditorOpen(false)} />
        </Suspense>
      )}
      {activeBoard && !splitBoard ? null : documentToolbar ? (
        <EditorToolbarFrame label={uiText("Editor toolbar")} {...chatControls}>
          {documentToolbar}
        </EditorToolbarFrame>
      ) : (
        <ToolbarContainer
          saveBlocked={saveBlocked}
          simulationToolbarRef={setSimulationToolbarTarget}
          {...chatControls}
        />
      )}
      {ChatPanel && (
        <Suspense fallback={null}>
          <ChatPanel key={chatProject?.root.id ?? 'single'} open={chatOpen} onClose={closeChat} project={chatProject} />
        </Suspense>
      )}
      <div className="mid-container">
        <div style={{ display: drawingFirst && activeBoard && !showBrowser && !splitBoard ? 'none' : 'contents' }}>
          {renderSidebar(projectSidebar)}
        </div>
        <div className="main-content-area">
          {tabs}
          {status}
          {document}
          <div className={splitBoard ? 'project-design-split' : undefined} style={splitBoard ? undefined : { display: 'contents' }}>
          {(!activeBoard || splitBoard) && <div style={splitBoard ? undefined : { display: 'contents' }} className={splitBoard ? 'project-design-pane' : undefined}
            role={splitBoard ? 'group' : undefined} aria-label={splitBoard ? 'Schematic pane' : undefined}
            data-active-pane={splitBoard && !boardActive || undefined} onFocusCapture={splitBoard ? focusCircuit : undefined}
            onPointerDownCapture={splitBoard ? focusCircuit : undefined}>
          <div
            style={documentToolbar ? { display: 'none' } : undefined}
            className={
              props.editSymbol ? 'circuit-container-es' : 'circuit-container'
            }
          >
            {props.selected_sheet >= 0 ? (
              props.simulationSheet ? (
                <Suspense fallback={null}>
                  <SimulationSheet toolbarTarget={simulationToolbarTarget} />
                </Suspense>
              ) : (
                <SheetContainer />
              )
            ) : null}
            {props.selected_sheet === -1 ? <BomContainer /> : null}
            {props.selected_sheet < -1 ? (
              <Browser
                url={props.browserSheets[-2 - props.selected_sheet].url}
              />
            ) : null}
            <SheetbarContainer />
          </div>
          <div
            className="bottom-panel-wrapper"
            style={documentToolbar && !documentPanel ? { display: 'none' } : { height: bottomPanelHeight }}
          >
            <ResizeHandle
              direction="vertical"
              onResize={handleBottomPanelResize}
            />
            {documentPanel || <BottomPanelContainer />}
          </div>
          </div>}
          {activeBoard && (
            <div className="project-design-pane" role={splitBoard ? 'group' : undefined} aria-label={splitBoard ? 'PCB pane' : undefined} data-active-pane={splitBoard && boardActive || undefined}
              onFocusCapture={splitBoard ? focusBoard : undefined}
              onPointerDownCapture={splitBoard ? focusBoard : undefined}>
              <Suspense fallback={<div role="status">Loading PCB Design…</div>}>
                <BoardWorkspace key={activeBoard.id + ':' + activeBoard.mount} {...activeBoard.document}
                  drawingFirst={drawingFirst}
                  onDrawingFirst={enabled => {
                    const url = new URL(window.location.href);
                    if (enabled) url.searchParams.set('pcb', 'drawing');
                    else url.searchParams.delete('pcb');
                    window.history.replaceState(window.history.state, '', url);
                    setDrawingFirst(enabled);
                  }}
                  browserVisible={showBrowser}
                  onBrowser={setShowBrowser}
                  rightPanelHost={pcbRightPanelHost}
                  footprintsHost={projectSidebar ? boardFootprintsRef : footprintsHost}
                  footprintsVisible={projectSidebar ? projectSidebar.visible && !!boardFootprintsRef : sidePanelVisible}
                  onShowFootprints={projectSidebar ? projectSidebar.showFootprints : () => setSidePanelVisible(true)}
                  onClose={closeBoard ?? (() => remove([activeBoard.id]))}
                  onOpen={() => dispatch(fileOpen() as any)}
                  bottomPanelHeight={bottomPanelHeight}
                  onBottomPanelResize={handleBottomPanelResize}
                  activeCommands={boardActive ?? true}
                  manageClose={!!projectSidebar}
                  saveAllDisabled={saveBlocked} />
              </Suspense>
            </div>
          )}
          </div>
        </div>
        {activeBoard && (
          <div className={styles.rightPanels}>
            <aside className="pcb-right-panel" aria-label="PCB panels" ref={setPcbRightPanelHost} />
          </div>
        )}
        {!activeBoard && !documentToolbar && !props.editSymbol && (props.simulationPanelActivated || props.hasExampleExplanation) && (
          <div className={`${styles.rightPanels} design-right-panels`}>
            {props.simulationPanelActivated && (
              <Suspense fallback={null}>
                <ChartWorkspace />
                <InstrumentWindowHost />
              </Suspense>
            )}
            {props.hasExampleExplanation && (
              <Suspense fallback={null}>
                <ExampleExplanationPanel />
              </Suspense>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return ProjectWorkspace ? (
    <Suspense fallback={null}>
      <ProjectWorkspace boards={boards}>{editor}</ProjectWorkspace>
    </Suspense>
  ) : editor({});
};
