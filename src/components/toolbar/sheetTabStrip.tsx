import React from 'react';
import { uiText } from '../../i18n/uiText';
import {
  makeStyles,
  mergeClasses,
  Text,
  tokens,
} from '@fluentui/react-components';

const useStyles = makeStyles({
  readout: {
    display: 'flex',
    alignItems: 'center',
    marginLeft: 'auto',
    padding: '0 4px 0 10px',
    gap: tokens.spacingHorizontalM,
    whiteSpace: 'nowrap',
    userSelect: 'none',
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase100,
    fontFamily: tokens.fontFamilyMonospace,
  },
  bar: {
    display: 'flex',
    alignItems: 'center',
    backgroundColor: tokens.colorNeutralBackground3,
    borderTop: `1px solid ${tokens.colorNeutralStroke1}`,
    padding: '0 4px',
    gap: '0',
    height: '26px',
    minHeight: '26px',
    flexShrink: 0,
  },
  tabs: {
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
    overflowX: 'auto',
    overflowY: 'hidden',
    flexShrink: 1,
    flexGrow: 0,
    scrollbarWidth: 'none',
    '&::-webkit-scrollbar': {
      display: 'none',
    },
  },
  tabsWithActions: {
    maxWidth: 'calc(50% - 20px)',
  },
  tab: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '3px 8px',
    cursor: 'pointer',
    borderRadius: tokens.borderRadiusMedium,
    userSelect: 'none',
    whiteSpace: 'nowrap',
    backgroundColor: 'transparent',
    border: '1px solid transparent',
    transition: 'background-color 0.1s ease, border-color 0.1s ease',
    '&:hover': {
      backgroundColor: tokens.colorNeutralBackground1Hover,
    },
  },
  selected: {
    backgroundColor: tokens.colorNeutralBackground1,
    borderTopColor: tokens.colorNeutralStroke1,
    borderBottomColor: tokens.colorNeutralStroke1,
    borderLeftColor: tokens.colorNeutralStroke1,
    borderRightColor: tokens.colorNeutralStroke1,
    boxShadow: `0 1px 2px ${tokens.colorNeutralShadowAmbient}`,
    '&:hover': {
      backgroundColor: tokens.colorNeutralBackground1,
    },
  },
});

export function DrawingPosition({ position, size }: {
  position?: readonly [number, number];
  size?: string;
}) {
  const styles = useStyles();
  const format = (value: number) => value.toFixed(2).padStart(7, '\u00A0');
  return <div className={styles.readout}>
    {size && <span aria-label="Board size">{size}</span>}
    <span data-drawing-position="">{position
      ? uiText("X: {{value0}} mm  Y: {{value1}} mm", { value0: format(position[0]), value1: format(position[1]) })
      : uiText("X: {{value0}}--- mm  Y: {{value1}}--- mm", { value0: '\u00A0'.repeat(4), value1: '\u00A0'.repeat(4) })}</span>
  </div>;
}

export function SheetTabStrip({
  children,
  actions,
  tabListLabel,
}: {
  children: React.ReactNode;
  actions?: React.ReactNode;
  tabListLabel?: string;
}) {
  const styles = useStyles();
  return (
    <div className={mergeClasses(styles.bar, 'sheetbar')}>
      <div
        className={mergeClasses(styles.tabs, actions && styles.tabsWithActions)}
        role={tabListLabel ? 'tablist' : undefined}
        aria-label={tabListLabel}
      >
        {children}
      </div>
      {actions}
    </div>
  );
}

function selectTabByKey(event: React.KeyboardEvent<HTMLDivElement>) {
  const tab = event.currentTarget;
  const tabs = Array.from(tab.parentElement.querySelectorAll<HTMLElement>('[role="tab"]'));
  const index = tabs.indexOf(tab);
  let next = index;
  switch (event.key) {
    case 'Enter':
    case ' ': break;
    case 'Home': next = 0; break;
    case 'End': next = tabs.length - 1; break;
    case 'ArrowLeft':
    case 'ArrowRight': {
      const rtl = getComputedStyle(tab).direction === 'rtl';
      const step = (event.key === 'ArrowRight') !== rtl ? 1 : -1;
      next = (index + step + tabs.length) % tabs.length;
      break;
    }
    default: return;
  }
  event.preventDefault();
  if (tabs[next].getAttribute('aria-disabled') === 'true') return;
  tabs[next].focus();
  tabs[next].click();
}

export function SheetTabLabel({
  label,
  tabRef,
  selected,
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  label: string;
  tabRef?: React.Ref<HTMLDivElement>;
  selected: boolean;
}) {
  const styles = useStyles();
  return (
    <div
      ref={tabRef}
      onKeyDown={props.role === 'tab' ? selectTabByKey : undefined}
      {...props}
      className={mergeClasses(
        styles.tab,
        selected && styles.selected,
        className,
        'sheet-heading',
        selected && 'sheet-heading-on',
      )}
    >
      <Text size={200}>{label}</Text>
      {children}
    </div>
  );
}
