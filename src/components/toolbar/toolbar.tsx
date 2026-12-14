import { uiText } from "../../i18n/uiText";
import { useUiTextLanguage } from "../../i18n/useUiTextLanguage";
import { RecentDrawingMenu } from './recentDrawingMenu';
import { WorkspaceDocumentMenus, WorkspaceFileItems, WorkspaceSettingsItems } from './workspaceMenus';
import { browserProjectHost } from '../../io/projects';
import { isLocalDesignExport } from '../../io/designExports';
import React, { Dispatch } from 'react';
import { useTranslation } from 'react-i18next';
import { useSelector } from 'react-redux';
import {
  actionCommand,
  actionBomClose,
  actionCommandWithDefault,
  actionMenuBrowserClose,
  actionSelectDialog,
} from '../../state/dispatcher/AppDispatcher';
import {
  Toolbar as FluentToolbar,
  ToolbarButton,
  ToolbarDivider,
  Menu,
  MenuTrigger,
  MenuPopover,
  MenuList,
  MenuItem,
  MenuItemRadio,
  makeStyles,
  tokens,
  mergeClasses,
  MenuDivider,
} from '@fluentui/react-components';
import {
  ChatSparkleRegular,
  ArrowUndoRegular,
  ArrowRedoRegular,
  ZoomInRegular,
  ZoomOutRegular,
  ArrowRotateClockwiseRegular,
  ArrowRotateCounterclockwiseRegular,
  FlipHorizontalRegular,
  FlipVerticalRegular,
  SaveRegular,
  DismissRegular,
  ArrowDownloadRegular,
  ChevronDownRegular,
  ChevronLeftRegular,
  ChevronRightRegular,
  DocumentAddRegular,
  ImageRegular,
  SettingsRegular,
  DataAreaRegular,
  ShareRegular,
  LibraryRegular,
  FolderOpenRegular,
  SaveCopyRegular,
  QuestionCircleRegular,
  ColorRegular,
  DocumentRegular,
  RulerRegular,
  GlobeRegular,
  PulseRegular,
  DataLineRegular,
  TargetRegular,
  PulseSquareRegular,
  ArrowBidirectionalUpDownRegular,
  ArrowRightRegular,
  OptionsRegular,
  DesktopPulseRegular,
  GaugeRegular,
  BatteryChargeRegular,
  ArrowAutofitContentRegular,
} from '@fluentui/react-icons';
import { ActionCreators } from 'redux-undo';
import { SPICE_COMPONENTS, insertSpiceComponent, showSpiceLibrary } from '../../io/spiceComponents';
import {
  saveBom,
  fileSave,
  librarySave,
  fileNew,
  fileOpen,
  fileSaveAs,
  fileSaveWithoutResults,
  librarySaveAs,
  exportPdf,
  exportSvg,
  importSymbolsFromFile,
  importImageFromFile,
  handleMenuCommand,
  usesLocalDownloads,
} from '../../io/files';
import { CurrentFile, ToolbarDefaults } from '../../state/stores/altStoreReducer';
import { tclib, tclibLibraryEntry } from '../../model/tclib';
import { WireMode } from '../../model/dsnView';
import { Coordinate } from '../../model/dsnItem';
import { actionToggleRulers, actionSetWireMode } from '../../state/actions/appActions';
import {
  normalizeLanguageCode,
  persistLanguagePreference,
  SUPPORTED_LANGUAGES,
} from '../../i18n/languages';
import { openCurrentAppUrl, openExternalUrl } from '../../util/navigation';
import { useDesignExportDestination } from '../controls/useDesignExportDestination';
import { helpLinks, manualLinks } from '../../../shared/helpLinks';
import { LanguageFlag } from '../controls/LanguageFlag';


// Images (ES module imports)
import wireImage from 'url:../../../images/wire.png';
import noConnectImage from 'url:../../../images/no_connect.png';
import power1Image from 'url:../../../images/power0.png';
import power2Image from 'url:../../../images/power1.png';
import power3Image from 'url:../../../images/power2.png';
import power4Image from 'url:../../../images/power3.png';
import power5Image from 'url:../../../images/power4.png';
import label0Image from 'url:../../../images/label0.png';
import label1Image from 'url:../../../images/label1.png';
import label2Image from 'url:../../../images/label2.png';
import label3Image from 'url:../../../images/label3.png';
import textImage from 'url:../../../images/text.png';
import rectangleImage from 'url:../../../images/rectangle.png';
import ellipseImage from 'url:../../../images/ellipse.png';
import lineImage from 'url:../../../images/line.png';
import busImage from 'url:../../../images/bus.png';
import busJunctionImage from 'url:../../../images/bus_junction.png';
import busLabelImage from 'url:../../../images/bus_label.png';
import rulerHImage from 'url:../../../images/ruler_h.png';
import rulerVImage from 'url:../../../images/ruler_v.png';
import pinImage from 'url:../../../images/pin.png';
import discordImage from 'url:../../../images/Discord-Logo-Black.png';

const useStyles = makeStyles({
  toolbarContainer: {
    '& .fui-ToolbarButton': {
      fontFamily: tokens.fontFamilyBase,
      fontSize: tokens.fontSizeBase200,
      fontWeight: tokens.fontWeightRegular,
      lineHeight: tokens.lineHeightBase200,
    },
    display: 'flex',
    alignItems: 'center',
    backgroundColor: 'rgb(230, 230, 230)',
    borderBottom: `1px solid ${tokens.colorNeutralStroke1}`,
    borderTop: '1px solid white',
    overflowX: 'auto',
    scrollbarWidth: 'none',
    msOverflowStyle: 'none',
    '&::-webkit-scrollbar': {
      display: 'none',
    },
  },
  toolbarContent: {
    fontFamily: tokens.fontFamilyBase,
    marginLeft: '-8px', // Shifts content left to reduce gap
    flexGrow: 1,
    flexShrink: 0,
    minWidth: 'max-content',
  },
  highlight: {
    backgroundColor: tokens.colorBrandBackground2,
  },
  imageIcon: {
    width: '18px',
    height: '18px',
  },
  splitButton: {
    display: 'inline-flex',
    alignItems: 'center',
  },
  splitButtonMain: {
    borderTopRightRadius: 0,
    borderBottomRightRadius: 0,
  },
  splitButtonMainHighlighted: {
    borderTopRightRadius: 0,
    borderBottomRightRadius: 0,
    backgroundColor: tokens.colorBrandBackground2,
  },
  splitButtonMenu: {
    borderTopLeftRadius: 0,
    borderBottomLeftRadius: 0,
    minWidth: '24px',
    paddingLeft: '2px',
    paddingRight: '2px',
  },
  spacer: {
    flexGrow: 1,
  },
  divider: {
    backgroundColor: 'transparent',
    border: 'none',
    borderLeft: '2px solid #abbb',
    width: 0,
    height: '24px',
    margin: '0 10px',
    alignSelf: 'center',
    padding: 0,
  }
});

interface ToolbarProps {
  projectOpen?: boolean;
  hierarchicalSymbolSheet?: boolean;
  simulationPanelVisible?: boolean;
  simulationToolbarRef?: React.Ref<HTMLSpanElement>;
  simulationSheet?: boolean;
  chatOpen?: boolean;
  onToggleChat?: () => void;
  saveBlocked?: boolean;
  menu_command: string;
  wireMode: WireMode;
  can_undo: boolean;
  can_redo: boolean;
  hover_point?: Coordinate;
  showRulers: boolean;
  can_zoom_out: boolean;
  can_zoom_in: boolean;
  can_paste: boolean;
  can_cut: boolean;
  can_copy: boolean;
  can_rotate: boolean;
  can_flip: boolean;
  selected_sheet: number;
  toolbarDefaults: ToolbarDefaults;
  saveInProgress: boolean;
  saveNeeded: boolean;
  editLibrary: tclib;
  editSymbol: tclibLibraryEntry;
  recentFiles: CurrentFile[];
  dispatch: Dispatch<any>;
}

interface MenuItemConfig {
  key: string;
  text: string;
  image: string;
  command: string;
}

const ImageIcon: React.FC<{ src: string; className?: string }> = ({ src, className }) => (
  <img src={src} width={18} height={18} className={className} alt="" />
);

const AutorouteWireIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
    <circle cx="3.5" cy="4" r="2" fill="currentColor" />
    <circle cx="14.5" cy="14" r="2" fill="currentColor" />
    <path
      d="M5.5 4 H10 V14 H12.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

// Split button with dropdown menu
const SplitMenuButton: React.FC<{
  text: string;
  optionsSuffix: string;
  mainImage: string;
  highlighted: boolean;
  onMainClick: () => void;
  menuItems: MenuItemConfig[];
  onMenuItemClick: (item: MenuItemConfig) => void;
  styles: ReturnType<typeof useStyles>;
}> = ({ text, optionsSuffix, mainImage, highlighted, onMainClick, menuItems, onMenuItemClick, styles }) => {
  useUiTextLanguage();
  return (
    <div className={styles.splitButton}>
      <ToolbarButton
        aria-label={text}
        title={text}
        icon={<ImageIcon src={mainImage} />}
        onClick={onMainClick}
        className={highlighted ? styles.splitButtonMainHighlighted : styles.splitButtonMain}
      />
      <Menu>
        <MenuTrigger disableButtonEnhancement>
          <ToolbarButton
            aria-label={String((text)) + " " + String((optionsSuffix))}
            icon={<ChevronDownRegular />}
            className={styles.splitButtonMenu}
          />
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            {menuItems.map((item) => (
              <MenuItem
                key={item.key}
                icon={<ImageIcon src={item.image} />}
                onClick={() => onMenuItemClick(item)}
              >
                {item.text}
              </MenuItem>
            ))}
          </MenuList>
        </MenuPopover>
      </Menu>
    </div>
  );
};

const ScrollableToolbarWrapper: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const [showLeftArrow, setShowLeftArrow] = React.useState(false);
  const [showRightArrow, setShowRightArrow] = React.useState(false);

  const updateScrollButtons = React.useCallback(() => {
    const el = containerRef.current;
    if (el) {
      const { scrollLeft, scrollWidth, clientWidth } = el;
      setShowLeftArrow(scrollLeft > 2);
      setShowRightArrow(scrollLeft < scrollWidth - clientWidth - 2);
    }
  }, []);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    // Check initial scroll state
    updateScrollButtons();

    // Set up ResizeObserver to track container resizing
    const resizeObserver = new ResizeObserver(() => {
      updateScrollButtons();
    });
    resizeObserver.observe(el);

    // Also observe the child (FluentToolbar) resize to handle dynamic content loading
    const child = el.firstElementChild;
    if (child) {
      resizeObserver.observe(child);
    }

    window.addEventListener('resize', updateScrollButtons);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('resize', updateScrollButtons);
    };
  }, [updateScrollButtons]);

  const scroll = (direction: 'left' | 'right') => {
    const el = containerRef.current;
    if (el) {
      const amount = direction === 'left' ? -200 : 200;
      el.scrollBy({ left: amount, behavior: 'smooth' });
    }
  };

  return (
    <div style={{ position: 'relative', width: '100%', overflow: 'hidden', flexShrink: 0 }}>
      <div
        ref={containerRef}
        onScroll={updateScrollButtons}
        className={className}
      >
        {children}
      </div>
      
      {showLeftArrow && (
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            width: '48px',
            background: 'linear-gradient(to right, rgb(230, 230, 230) 40%, rgba(230, 230, 230, 0) 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-start',
            paddingLeft: '6px',
            pointerEvents: 'none',
            zIndex: 10,
          }}
        >
          <button
            onClick={() => scroll('left')}
            style={{
              width: '28px',
              height: '28px',
              borderRadius: '50%',
              backgroundColor: 'rgba(255, 255, 255, 0.75)',
              border: '1px solid rgba(0, 0, 0, 0.15)',
              boxShadow: '0 2px 4px rgba(0, 0, 0, 0.08)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              pointerEvents: 'all',
              padding: 0,
              color: '#333',
              transition: 'background-color 0.2s, box-shadow 0.2s',
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.95)';
              e.currentTarget.style.boxShadow = '0 2px 6px rgba(0, 0, 0, 0.15)';
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.75)';
              e.currentTarget.style.boxShadow = '0 2px 4px rgba(0, 0, 0, 0.08)';
            }}
          >
            <ChevronLeftRegular style={{ fontSize: '16px' }} />
          </button>
        </div>
      )}

      {showRightArrow && (
        <div
          style={{
            position: 'absolute',
            right: 0,
            top: 0,
            bottom: 0,
            width: '48px',
            background: 'linear-gradient(to left, rgb(230, 230, 230) 40%, rgba(230, 230, 230, 0) 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            paddingRight: '6px',
            pointerEvents: 'none',
            zIndex: 10,
          }}
        >
          <button
            onClick={() => scroll('right')}
            style={{
              width: '28px',
              height: '28px',
              borderRadius: '50%',
              backgroundColor: 'rgba(255, 255, 255, 0.75)',
              border: '1px solid rgba(0, 0, 0, 0.15)',
              boxShadow: '0 2px 4px rgba(0, 0, 0, 0.08)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              pointerEvents: 'all',
              padding: 0,
              color: '#333',
              transition: 'background-color 0.2s, box-shadow 0.2s',
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.95)';
              e.currentTarget.style.boxShadow = '0 2px 6px rgba(0, 0, 0, 0.15)';
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.75)';
              e.currentTarget.style.boxShadow = '0 2px 4px rgba(0, 0, 0, 0.08)';
            }}
          >
            <ChevronRightRegular style={{ fontSize: '16px' }} />
          </button>
        </div>
      )}
    </div>
  );
};

function ToolbarSurface({ children, label }: { children: React.ReactNode; label?: string }) {
  const styles = useStyles();
  return (
    <ScrollableToolbarWrapper className={mergeClasses('toolbar-container', styles.toolbarContainer)}>
      <FluentToolbar className={styles.toolbarContent} aria-label={label}>
        {children}
      </FluentToolbar>
    </ScrollableToolbarWrapper>
  );
}

export function EditorToolbarFrame({
  children,
  label,
  chatOpen,
  onToggleChat,
  onAbout,
}: Pick<ToolbarProps, 'chatOpen' | 'onToggleChat'> & {
  children: React.ReactNode;
  label?: string;
  onAbout?: () => void;
}) {
  const styles = useStyles();
  const { t, i18n } = useTranslation();
  const currentLanguage = normalizeLanguageCode(i18n.language);
  return (
    <ToolbarSurface label={label}>
        {children}
        <div className={styles.spacer} />
        {(process.env.TARGET_SYSTEM === 'electron' || process.env.TARGET_SYSTEM === 'workspace') && onToggleChat && (
          <ToolbarButton
            aria-label={uiText("Chat")}
            title={uiText("Chat")}
            icon={<ChatSparkleRegular />}
            aria-expanded={!!chatOpen}
            aria-controls="tinycad-chat"
            className={chatOpen ? styles.highlight : undefined}
            onClick={onToggleChat}
          >{uiText("Chat")}</ToolbarButton>
        )}
        {process.env.TARGET_SYSTEM === 'web' && (
          <ToolbarButton
            aria-label="ChatGPT"
            title="ChatGPT"
            icon={<ChatSparkleRegular />}
            onClick={() => openExternalUrl('https://chatgpt.com/plugins/plugin_asdk_app_6afaa00040cc819194e19167c9b05694')}
          >ChatGPT</ToolbarButton>
        )}
        <Menu checkedValues={{ language: [currentLanguage] }} hasCheckmarks hasIcons>
          <MenuTrigger disableButtonEnhancement>
            <ToolbarButton
              aria-label={t('toolbar.languageMenu')}
              title={t('toolbar.language')}
              icon={<GlobeRegular />}
            >
              {currentLanguage.slice(0, 2).toLowerCase()}
            </ToolbarButton>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItem onClick={() => openExternalUrl(manualLinks(currentLanguage).languageTranslation)}>
                {t('toolbar.aboutTranslations')}
              </MenuItem>
              <MenuDivider />
              {SUPPORTED_LANGUAGES.map((language) => (
                <MenuItemRadio
                  key={language.code}
                  name="language"
                  value={language.code}
                  lang={language.code}
                  icon={{
                    children: <LanguageFlag language={language.code} />,
                    style: { width: 24 },
                  }}
                  onClick={() => {
                    persistLanguagePreference(language.code);
                    void i18n.changeLanguage(language.code);
                  }}
                >
                  {language.label}
                </MenuItemRadio>
              ))}
            </MenuList>
          </MenuPopover>
        </Menu>
        {process.env.TARGET_SYSTEM !== 'electron' && onAbout && (
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <ToolbarButton
                aria-label={t('toolbar.help')}
                title={t('toolbar.help')}
                icon={<QuestionCircleRegular />}
              />
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem
                  icon={<ImageIcon src={discordImage} />}
                  onClick={() => openExternalUrl(helpLinks.discord)}
                >
                  {t('toolbar.discord')}
                </MenuItem>
                <MenuItem
                  icon={<DocumentRegular />}
                  onClick={() => openExternalUrl(manualLinks(currentLanguage).home)}
                >
                  {t('toolbar.manual')}
                </MenuItem>
                <MenuItem onClick={() => openExternalUrl(helpLinks.issues)}>
                  {t('toolbar.reportIssue')}
                </MenuItem>
                <MenuDivider />
                <MenuItem onClick={onAbout}>{t('toolbar.aboutTinyCAD')}</MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>
        )}
    </ToolbarSurface>
  );
}

export function EditorZoomButtons({
  canZoomIn, canZoomOut, zoomIn, zoomOut,
}: {
  canZoomIn: boolean;
  canZoomOut: boolean;
  zoomIn(): void;
  zoomOut(): void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <ToolbarButton
        aria-label={t('toolbar.zoomIn')}
        title={t('toolbar.zoomIn')}
        icon={<ZoomInRegular />}
        disabled={!canZoomIn}
        onClick={zoomIn}
      />
      <ToolbarButton
        aria-label={t('toolbar.zoomOut')}
        title={t('toolbar.zoomOut')}
        icon={<ZoomOutRegular />}
        disabled={!canZoomOut}
        onClick={zoomOut}
      />
    </>
  );
}

export function EditorToolbarDivider() {
  const styles = useStyles();
  return <ToolbarDivider className={styles.divider} />;
}

function BomExportButtons({ dispatch }: { dispatch: Dispatch<any> }) {
  const { t } = useTranslation();
  const [busy, setBusy] = React.useState(false);
  const destination = useDesignExportDestination('bom');
  const localDesignExport = useSelector(isLocalDesignExport);
  async function save(chooseLocation: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      await dispatch(saveBom(chooseLocation) as any);
    } finally {
      setBusy(false);
    }
  }
  if (localDesignExport) {
    return (
      <ToolbarButton
        aria-label={t('toolbar.downloadBomAria')}
        icon={<ArrowDownloadRegular />}
        disabled={busy}
        onClick={() => { void save(true); }}
      >
        {t('toolbar.downloadBom')}
      </ToolbarButton>
    );
  }
  return (
    <>
      {destination && (
        <ToolbarButton
          aria-label={t('toolbar.save')}
          title={t('toolbar.save') + ' — ' + destination}
          icon={<SaveRegular />}
          disabled={busy}
          onClick={() => { void save(false); }}
        />
      )}
      <ToolbarButton
        aria-label={t('toolbar.saveAs')}
        title={t('toolbar.saveAs')}
        icon={<SaveCopyRegular />}
        disabled={busy}
        onClick={() => { void save(true); }}
      />
    </>
  );
}

export const Toolbar: React.FC<ToolbarProps> = (props) => {
  const styles = useStyles();
  const localDownloads = useSelector(usesLocalDownloads);
  const { t } = useTranslation();
  const sharedActions = {
    chatOpen: props.chatOpen,
    onToggleChat: props.onToggleChat,
    onAbout: () => { props.dispatch(actionSelectDialog('about', null)); },
  };
  const m = props.menu_command;

  if (m === 'reference_painter') {
    return (
      <ToolbarSurface label={t('dialogues.annotate.title')}>
        <ToolbarButton icon={<DismissRegular />} onClick={() => props.dispatch(actionCommand('escape'))}>
          {t('dialogues.annotate.stopPainter')}
        </ToolbarButton>
        <span role="status" style={{ whiteSpace: 'nowrap' }}>{t('dialogues.annotate.painterHint')}</span>
      </ToolbarSurface>
    );
  }

  // BOM sheet toolbar
  if (props.selected_sheet === -1) {
    return (
      <EditorToolbarFrame {...sharedActions}>
          <ToolbarButton
            aria-label={t('toolbar.closeBomAria')}
            icon={<DismissRegular />}
            onClick={() => props.dispatch(actionBomClose())}
          >
            {t('toolbar.closeBom')}
          </ToolbarButton>
          <EditorToolbarDivider />
          <BomExportButtons dispatch={props.dispatch} />
      </EditorToolbarFrame>
    );
  }

  // Browser sheet toolbar
  if (props.selected_sheet < -1) {
    return (
      <EditorToolbarFrame {...sharedActions}>
          <ToolbarDivider className={styles.divider} />
          <ToolbarButton
            aria-label={t('toolbar.closeHelpAria')}
            icon={<DismissRegular />}
            onClick={() => props.dispatch(actionMenuBrowserClose(-2 - props.selected_sheet))}
          >
            {t('toolbar.close')}
          </ToolbarButton>
      </EditorToolbarFrame>
    );
  }

  // Library editor toolbar (no symbol selected)
  if (props.editLibrary && !props.editSymbol) {
    return (
      <EditorToolbarFrame {...sharedActions}>
          {browserProjectHost && <WorkspaceDocumentMenus />}
          {process.env.TARGET_SYSTEM === 'workspace' && !props.projectOpen && (
            <ToolbarButton
              aria-label={t('toolbar.open')}
              title={t('toolbar.openLibrary')}
              icon={<FolderOpenRegular />}
              onClick={() => props.dispatch(fileOpen())}
            >
              {t('toolbar.open')}
            </ToolbarButton>
          )}
          <ToolbarButton
            aria-label={t('toolbar.save')}
            title={t('toolbar.saveLibrary')}
            icon={<SaveRegular />}
            disabled={props.saveInProgress || !props.saveNeeded}
            onClick={() => props.dispatch(librarySave)}
          >
            {t('toolbar.save')}
          </ToolbarButton>

           {browserProjectHost && !localDownloads && (
             <ToolbarButton
                aria-label={t('toolbar.saveAs')}
                title={t('toolbar.saveLibraryAs')}
                icon={<SaveCopyRegular />}
                onClick={() => props.dispatch(librarySaveAs)}
             >
               {t('toolbar.saveAs')}
             </ToolbarButton>
          )}

          <ToolbarButton
            aria-label={t('toolbar.undo')}
            title={t('toolbar.undo')}
            icon={<ArrowUndoRegular />}
            disabled={!props.can_undo}
            onClick={() => props.dispatch(ActionCreators.undo())}
          />
          <ToolbarButton
            aria-label={t('toolbar.redo')}
            title={t('toolbar.redo')}
            icon={<ArrowRedoRegular />}
            disabled={!props.can_redo}
            onClick={() => props.dispatch(ActionCreators.redo())}
          />
      </EditorToolbarFrame>
    );
  }

  // Normal editor toolbar
  if (props.selected_sheet < 0) {
    return null;
  }

  // Power menu items
  const powerItems: MenuItemConfig[] = [
    { key: 'add_power0', text: t('toolbar.powerBar'), image: power1Image, command: 'add_power0' },
    { key: 'add_power1', text: t('toolbar.powerCircle'), image: power2Image, command: 'add_power1' },
    { key: 'add_power2', text: t('toolbar.powerWave'), image: power3Image, command: 'add_power2' },
    { key: 'add_power3', text: t('toolbar.powerArrow'), image: power4Image, command: 'add_power3' },
    { key: 'add_power4', text: t('toolbar.powerEarth'), image: power5Image, command: 'add_power4' },
  ];

  // Label menu items
  const labelItems: MenuItemConfig[] = [
    { key: 'add_label0', text: t('toolbar.labelStandard'), image: label0Image, command: 'add_label0' },
    { key: 'add_label1', text: t('toolbar.labelInput'), image: label1Image, command: 'add_label1' },
    { key: 'add_label2', text: t('toolbar.labelOutput'), image: label2Image, command: 'add_label2' },
    { key: 'add_label3', text: t('toolbar.labelIO'), image: label3Image, command: 'add_label3' },
  ];

  // Shape menu items
  const shapeItems: MenuItemConfig[] = [
    { key: 'add_rectangle', text: t('toolbar.rectangle'), image: rectangleImage, command: 'add_rectangle' },
    { key: 'add_ellipse', text: t('toolbar.ellipse'), image: ellipseImage, command: 'add_ellipse' },
    { key: 'add_line', text: t('toolbar.line'), image: lineImage, command: 'add_line' },
  ];

  // Bus menu items
  const busItems: MenuItemConfig[] = [
    { key: 'add_bus', text: t('toolbar.bus'), image: busImage, command: 'add_bus' },
    { key: 'add_bus_junction', text: t('toolbar.busConnection'), image: busJunctionImage, command: 'add_bus_junction' },
    { key: 'add_bus_label', text: t('toolbar.label'), image: busLabelImage, command: 'add_bus_label' },
  ];

  // Ruler menu items
  const rulerItems: MenuItemConfig[] = [
    { key: 'add_hruler', text: t('toolbar.horzRuler'), image: rulerHImage, command: 'add_hruler' },
    { key: 'add_vruler', text: t('toolbar.vertRuler'), image: rulerVImage, command: 'add_vruler' },
  ];

  const handleMenuItemClick = (context: string) => (item: MenuItemConfig) => {
    props.dispatch(actionCommandWithDefault(context, { 
      key: item.key,
      iconProps: { imageProps: { src: item.image } }
    }, item.command));
  };

  return (
    <EditorToolbarFrame {...sharedActions}>
        {/* File Menu */}
        {process.env.TARGET_SYSTEM !== 'electron' && (
         <Menu>
          <MenuTrigger disableButtonEnhancement>
            <ToolbarButton icon={<DocumentRegular />} aria-label={t('toolbar.file')} title={t('toolbar.fileMenu')} />
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              {browserProjectHost && <WorkspaceFileItems />}
              <RecentDrawingMenu />
              <MenuDivider />
              {!localDownloads && (
                <MenuItem icon={<SaveCopyRegular />} disabled={props.saveInProgress || props.saveBlocked}
                  onClick={() => props.dispatch(props.editLibrary ? librarySaveAs : fileSaveAs)}>
                  {t('toolbar.saveAs')}…
                </MenuItem>
              )}
              {!props.editLibrary && (
                <MenuItem icon={<SaveCopyRegular />} disabled={props.saveInProgress || props.saveBlocked}
                  onClick={() => props.dispatch(fileSaveWithoutResults)}>
                  {t('toolbar.saveWithoutResults')}
                </MenuItem>
              )}
              <MenuDivider />
              <Menu>
                <MenuTrigger disableButtonEnhancement>
                  <MenuItem icon={<ImageRegular />}>{t('toolbar.export')}</MenuItem>
                </MenuTrigger>
                <MenuPopover><MenuList>
                  <MenuItem onClick={() => props.dispatch(exportSvg)}>
                    {t('toolbar.exportSvg')}
                  </MenuItem>
                  <MenuItem onClick={() => props.dispatch(exportPdf)}>
                    {t('toolbar.exportPdf')}
                  </MenuItem>
                </MenuList></MenuPopover>
              </Menu>
              <Menu>
                <MenuTrigger disableButtonEnhancement>
                  <MenuItem icon={<ArrowDownloadRegular />}>{t('toolbar.import')}</MenuItem>
                </MenuTrigger>
                <MenuPopover><MenuList>
                  <MenuItem icon={<ImageRegular />} onClick={() => props.dispatch(importImageFromFile() as any)}>
                    {t('toolbar.importImage', { defaultValue: 'Image...' })}
                  </MenuItem>
                  <MenuItem icon={<ArrowDownloadRegular />} onClick={() => props.dispatch(importSymbolsFromFile() as any)}>
                    {t('toolbar.importKicad')}
                  </MenuItem>
                </MenuList></MenuPopover>
              </Menu>
              <MenuDivider />
              <MenuItem icon={<SettingsRegular />} onClick={() => props.dispatch(actionSelectDialog('annotate', null))}>
                {t('toolbar.annotateSymbols')}
              </MenuItem>
              <MenuItem icon={<DataAreaRegular />} onClick={() => props.dispatch(handleMenuCommand('tools-bom'))}>
                {t('toolbar.billOfMaterials')}
              </MenuItem>
              <Menu>
                <MenuTrigger disableButtonEnhancement>
                  <MenuItem icon={<ShareRegular />}>{t('toolbar.generate')}</MenuItem>
                </MenuTrigger>
                <MenuPopover><MenuList>
                  <MenuItem onClick={() => props.dispatch(actionSelectDialog('netlist', null))}>
                    {t('toolbar.generateNetlist')}
                  </MenuItem>
                  <MenuItem onClick={() => props.dispatch(handleMenuCommand('tools-spice'))}>
                    {t('toolbar.generateSpiceNetlist')}
                  </MenuItem>
                  {props.projectOpen && (
                    <MenuItem onClick={() => props.dispatch(handleMenuCommand('tools-vhdl'))}>
                      {t('toolbar.createVhdlFile')}
                    </MenuItem>
                  )}
                </MenuList></MenuPopover>
              </Menu>
              <MenuDivider />
              {/* New Custom Library */}
               <MenuItem icon={<LibraryRegular />} onClick={() => {
                  const qp = new URLSearchParams();
                  qp.set('action', 'new-library');
                openCurrentAppUrl(qp);
               }}>
               {t('toolbar.newCustomLibrary')}
              </MenuItem>
              {!props.editLibrary && (
                <>
                  <MenuDivider />
                  <MenuItem onClick={() => props.dispatch(handleMenuCommand('file-print'))}>
                    {t('toolbar.print')}…
                  </MenuItem>
                </>
              )}
            </MenuList>
          </MenuPopover>
        </Menu>
        )}

        { !props.editLibrary && process.env.TARGET_SYSTEM !== 'electron' && <ToolbarButton
          aria-label={t('toolbar.newDesign')}
          title={t('toolbar.newDesign')}
          icon={<DocumentAddRegular />}
          onClick={() => props.dispatch(fileNew())}
        />} 
        
        { !props.editLibrary && process.env.TARGET_SYSTEM === 'electron' && <ToolbarButton
          aria-label={t('toolbar.newDesign')}
          title={t('toolbar.newDesign')}
          icon={<DocumentAddRegular />}
          onClick={() => props.dispatch(fileNew())}
        />} 



        {/* Save buttons */}
        <ToolbarButton
          aria-label={t('toolbar.save')}
          title={props.editLibrary ? t('toolbar.saveLibrary') : t('toolbar.saveDesign')}
          icon={<SaveRegular />}
          disabled={!props.saveNeeded || props.saveInProgress || props.saveBlocked}
          onClick={() => props.dispatch(props.editLibrary ? librarySave : fileSave)}
        >
        </ToolbarButton>

         {browserProjectHost && !localDownloads && (
             <ToolbarButton
               aria-label={t('toolbar.saveAs')}
               title={t('toolbar.saveAs')}
                icon={<SaveCopyRegular />}
                onClick={() => props.dispatch(props.editLibrary ? librarySaveAs : fileSaveAs)}
             />
          )}

        {!props.editSymbol && <>
        <ToolbarDivider className={styles.divider} />
        <Menu>
          <MenuTrigger disableButtonEnhancement>
            <ToolbarButton
              aria-label={t('toolbar.simulation')}
              title={t('toolbar.simulation')}
              icon={<PulseRegular />}
            />
          </MenuTrigger>
          <MenuPopover><MenuList>
            <MenuItem icon={<PulseRegular />} onClick={() => props.dispatch({ type: 'simulation/add', name: 'Simulation' })}>{uiText("Simulate")}</MenuItem>
            <MenuItem icon={<DataLineRegular />} onClick={() => props.dispatch({ type: 'simulation/panel', visible: !props.simulationPanelVisible })}>{props.simulationPanelVisible ? uiText("Hide charts") : uiText("Show charts")}</MenuItem>
            <MenuDivider />
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <MenuItem icon={<LibraryRegular />}>{t('toolbar.spiceComponents.title')}</MenuItem>
              </MenuTrigger>
              <MenuPopover><MenuList>
                {SPICE_COMPONENTS.map(component => <MenuItem key={component.id}
                  onClick={() => props.dispatch(insertSpiceComponent(component.id) as any)}>
                  {t(component.labelKey)}
                </MenuItem>)}
                <MenuDivider />
                <MenuItem icon={<LibraryRegular />} onClick={() => props.dispatch(showSpiceLibrary() as any)}>
                  {t('toolbar.spiceComponents.more')}
                </MenuItem>
              </MenuList></MenuPopover>
            </Menu>
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <MenuItem icon={<PulseRegular />}>SPICE</MenuItem>
              </MenuTrigger>
              <MenuPopover><MenuList>
                <MenuItem icon={<TargetRegular />} onClick={() => props.dispatch({ type: 'simulation/insert-control', tool: 'probe' })}>{uiText("Insert Probe")}</MenuItem>
                <MenuItem icon={<PulseSquareRegular />} onClick={() => props.dispatch({ type: 'simulation/insert-control', tool: 'source' })}>{uiText("Insert Source")}</MenuItem>
                <MenuItem icon={<ImageIcon src={power5Image} />} onClick={() => props.dispatch({ type: 'simulation/insert-control', tool: 'ground' })}>{uiText("Insert Ground")}</MenuItem>
                <MenuDivider />
                <MenuItem icon={<ArrowBidirectionalUpDownRegular />} onClick={() => props.dispatch({ type: 'simulation/insert-control', tool: 'differential-probe' })}>{uiText("Insert Differential Probe")}</MenuItem>
                <MenuItem icon={<ArrowRightRegular />} onClick={() => props.dispatch({ type: 'simulation/insert-control', tool: 'current-probe' })}>{uiText("Insert Current Probe")}</MenuItem>
                <MenuItem icon={<OptionsRegular />} onClick={() => props.dispatch({ type: 'simulation/insert-control', tool: 'controlled' })}>{uiText("Insert Controlled Source")}</MenuItem>
              </MenuList></MenuPopover>
            </Menu>
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <MenuItem icon={<DesktopPulseRegular />}>{uiText("Lab Equipment")}</MenuItem>
              </MenuTrigger>
              <MenuPopover><MenuList>
                <MenuItem icon={<DesktopPulseRegular />} onClick={() => props.dispatch({ type: 'simulation/insert-control', tool: 'scope' })}>{uiText("Insert Oscilloscope")}</MenuItem>
                <MenuItem icon={<GaugeRegular />} onClick={() => props.dispatch({ type: 'simulation/insert-control', tool: 'meter' })}>{uiText("Insert Multimeter")}</MenuItem>
                <MenuItem icon={<PulseSquareRegular />} onClick={() => props.dispatch({ type: 'simulation/insert-control', tool: 'generator' })}>{uiText("Insert Function Generator")}</MenuItem>
                <MenuItem icon={<BatteryChargeRegular />} onClick={() => props.dispatch({ type: 'simulation/insert-control', tool: 'supply' })}>{uiText("Insert Bench Supply")}</MenuItem>
              </MenuList></MenuPopover>
            </Menu>
          </MenuList></MenuPopover>
        </Menu>
        {!props.editLibrary && !props.simulationSheet && (
          <ToolbarButton
            aria-label={t('autoLayout.title')}
            title={t('autoLayout.title')}
            icon={<ArrowAutofitContentRegular />}
            onClick={() => props.dispatch(actionSelectDialog('auto_layout', null))}
          />
        )}
        </>}
        <ToolbarDivider className={styles.divider} />
        {/* Undo/Redo */}
        <ToolbarButton
          aria-label={t('toolbar.undo')}
          title={t('toolbar.undo')}
          icon={<ArrowUndoRegular />}
          disabled={!props.can_undo}
          onClick={() => props.dispatch(ActionCreators.undo())}
        />
        <ToolbarButton
          aria-label={t('toolbar.redo')}
          title={t('toolbar.redo')}
          icon={<ArrowRedoRegular />}
          disabled={!props.can_redo}
          onClick={() => props.dispatch(ActionCreators.redo())}
        />

        <ToolbarDivider className={styles.divider} />
        
        <span ref={props.simulationToolbarRef} style={{ display: 'contents' }} />
        {!props.simulationSheet && <>
        {/* Pin (Only if editing symbol) */}
        {(props.hierarchicalSymbolSheet || (props.editSymbol && process.env.TARGET_SYSTEM !== 'electron')) && (
          <ToolbarButton
            aria-label={t('toolbar.pin')}
            title={t('toolbar.pin')}
            icon={<ImageIcon src={pinImage} />}
            onClick={() => props.dispatch(actionCommand('add_pin'))}
            className={m === 'add_pin' ? styles.highlight : undefined}
          />
        )}


        {/* Wire */}
        <ToolbarButton
          aria-label={t('toolbar.wire')}
          title={t('toolbar.wire')}
          icon={<ImageIcon src={wireImage} />}
          onClick={() => props.dispatch(actionCommand('add_wire'))}
          className={m === 'add_wire' ? styles.highlight : undefined}
        />

        <Menu checkedValues={{ wireMode: [props.wireMode] }}>
          <MenuTrigger disableButtonEnhancement>
            <ToolbarButton
              aria-label={t('toolbar.wireMode')}
              title={t('toolbar.wireMode')}
              appearance="subtle"
              style={{ minWidth: 44, padding: '0 4px', fontSize: 11, color: tokens.colorNeutralForeground2 }}
            >
              {props.wireMode === 'free' ? t('toolbar.wireModeFreeShort') : props.wireMode + '°'}
              <ChevronDownRegular style={{ fontSize: 12 }} />
            </ToolbarButton>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              {(['90', '45', 'free'] as WireMode[]).map(mode => (
                <MenuItemRadio key={mode} name="wireMode" value={mode}
                  onClick={() => props.dispatch(actionSetWireMode(mode))}>
                  {t('toolbar.wireMode' + (mode === 'free' ? 'Free' : mode))}
                </MenuItemRadio>
              ))}
            </MenuList>
          </MenuPopover>
        </Menu>

        <ToolbarButton
          aria-label={t('toolbar.pointToPointWire')}
          title={t('toolbar.pointToPointWire')}
          icon={<AutorouteWireIcon />}
          onClick={() => props.dispatch(actionCommand('add_wire_point_to_point'))}
          className={m === 'add_wire_point_to_point' ? styles.highlight : undefined}
        />

        {/* No Connect */}
        <ToolbarButton
          aria-label={t('toolbar.noConnect')}
          title={t('toolbar.noConnect')}
          icon={<ImageIcon src={noConnectImage} />}
          onClick={() => props.dispatch(actionCommand('add_no_connect'))}
          className={m === 'add_no_connect' ? styles.highlight : undefined}
        />

        {/* Power (split button) */}
        <SplitMenuButton
          text={t('toolbar.power')}
          optionsSuffix={t('toolbar.optionsSuffix')}
          mainImage={props.toolbarDefaults.Power.image}
          highlighted={m === props.toolbarDefaults.Power.command}
          onMainClick={() => props.dispatch(actionCommand(props.toolbarDefaults.Power.command))}
          menuItems={powerItems}
          onMenuItemClick={handleMenuItemClick('Power')}
          styles={styles}
        />

        {/* Label (split button) - only in normal mode */}
        {!props.editSymbol && (
          <SplitMenuButton
            text={t('toolbar.label')}
            optionsSuffix={t('toolbar.optionsSuffix')}
            mainImage={props.toolbarDefaults.Label.image}
            highlighted={m === props.toolbarDefaults.Label.command}
            onMainClick={() => props.dispatch(actionCommand(props.toolbarDefaults.Label.command))}
            menuItems={labelItems}
            onMenuItemClick={handleMenuItemClick('Label')}
            styles={styles}
          />
        )}

        {/* Text */}
        <ToolbarButton
          aria-label={t('toolbar.text')}
          title={t('toolbar.text')}
          icon={<ImageIcon src={textImage} />}
          onClick={() => props.dispatch(actionCommand('add_text'))}
          className={m === 'add_text' ? styles.highlight : undefined}
        />

        {/* Shapes (split button) */}
        <SplitMenuButton
          text={t('toolbar.shapes')}
          optionsSuffix={t('toolbar.optionsSuffix')}
          mainImage={props.toolbarDefaults.Shape.image}
          highlighted={m === props.toolbarDefaults.Shape.command}
          onMainClick={() => props.dispatch(actionCommand(props.toolbarDefaults.Shape.command))}
          menuItems={shapeItems}
          onMenuItemClick={handleMenuItemClick('Shape')}
          styles={styles}
        />

        {/* Bus (split button) */}
        <SplitMenuButton
          text={t('toolbar.bus')}
          optionsSuffix={t('toolbar.optionsSuffix')}
          mainImage={props.toolbarDefaults.Bus.image}
          highlighted={m === props.toolbarDefaults.Bus.command}
          onMainClick={() => props.dispatch(actionCommand(props.toolbarDefaults.Bus.command))}
          menuItems={busItems}
          onMenuItemClick={handleMenuItemClick('Bus')}
          styles={styles}
        />

        {/* Ruler (split button) - only in normal mode */}
        {!props.editSymbol && (
          <SplitMenuButton
            text={t('toolbar.ruler')}
            optionsSuffix={t('toolbar.optionsSuffix')}
            mainImage={props.toolbarDefaults.Ruler.image}
            highlighted={m === props.toolbarDefaults.Ruler.command}
            onMainClick={() => props.dispatch(actionCommand(props.toolbarDefaults.Ruler.command))}
            menuItems={rulerItems}
            onMenuItemClick={handleMenuItemClick('Ruler')}
            styles={styles}
          />
        )}

        <ToolbarDivider className={styles.divider} />

        {/* Rotate/Flip buttons */}

        <ToolbarButton
          aria-label={t('toolbar.rotateCounterClockwise')}
          title={t('toolbar.rotateLeft')}
          icon={<ArrowRotateCounterclockwiseRegular />}
          disabled={!props.can_rotate}
          onClick={() => props.dispatch(actionCommand('rotate_left'))}
        />
        <ToolbarButton
          aria-label={t('toolbar.rotateClockwise')}
          title={t('toolbar.rotateRight')}
          icon={<ArrowRotateClockwiseRegular />}
          disabled={!props.can_rotate}
          onClick={() => props.dispatch(actionCommand('rotate_right'))}
        />
        <ToolbarButton
          aria-label={t('toolbar.flipHorizontal')}
          title={t('toolbar.flipHorizontal')}
          icon={<FlipHorizontalRegular />}
          disabled={!props.can_flip}
          onClick={() => props.dispatch(actionCommand('mirror_h'))}
        />
        <ToolbarButton
          aria-label={t('toolbar.flipVertical')}
          title={t('toolbar.flipVertical')}
          icon={<FlipVerticalRegular />}
          disabled={!props.can_flip}
          onClick={() => props.dispatch(actionCommand('mirror_v'))}
        />

        <ToolbarDivider className={styles.divider} />

        <EditorZoomButtons
          canZoomIn={props.can_zoom_in}
          canZoomOut={props.can_zoom_out}
          zoomIn={() => props.dispatch(actionCommand('zoom_in'))}
          zoomOut={() => props.dispatch(actionCommand('zoom_out'))}
        />

        <ToolbarDivider className={styles.divider} />

        <ToolbarButton
          aria-label={t('toolbar.toggleRulers')}
          title={t('toolbar.toggleRulers')}
          icon={<RulerRegular />}
          disabled={false}
          className={props.showRulers ? styles.highlight : undefined}
          onClick={() => props.dispatch(actionToggleRulers())}
        />

        </>}

        {process.env.TARGET_SYSTEM !== 'electron' && (
          <>
            <ToolbarDivider className={styles.divider} />
             {/* Settings Menu */}
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <ToolbarButton icon={<SettingsRegular />} aria-label={t('toolbar.settings')} title={t('toolbar.settings')} />
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  <MenuItem icon={<DataAreaRegular />} onClick={() => props.dispatch(actionSelectDialog('design_details', null))}>
                    {t('toolbar.designDetails')}
                  </MenuItem>
                  <MenuItem icon={<DataAreaRegular />} onClick={() => props.dispatch(actionSelectDialog('page_size', null))}>
                    {t('toolbar.pageSize')}
                  </MenuItem>
                  <MenuItem icon={<SettingsRegular />} onClick={() => props.dispatch(actionSelectDialog('settings', null))}>
                    {t('toolbar.settings')}
                  </MenuItem>
                  {!props.editLibrary && (
                    <MenuItem onClick={() => props.dispatch(actionSelectDialog('symbol_property_font_defaults', null))}>
                      {t('panel.symbol.fontDefaults')}
                    </MenuItem>
                  )}
                  <MenuItem icon={<ColorRegular />} onClick={() => props.dispatch(actionSelectDialog('colours', null))}>
                    {t('toolbar.colours')}
                  </MenuItem>
                  {process.env.TARGET_SYSTEM === 'workspace' && (
                    <>
                      <MenuDivider />
                      <WorkspaceSettingsItems />
                    </>
                  )}
                </MenuList>
              </MenuPopover>
            </Menu>
          </>
        )}

    </EditorToolbarFrame>
  );
};
