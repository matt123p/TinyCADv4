import React from 'react';
import { SearchRegular } from '@fluentui/react-icons';
import { SidePanelToggle } from '../panel/SidePanelToggle';
import { Input, makeStyles, Tab, TabList, tokens } from '@fluentui/react-components';

const useStyles = makeStyles({
  searchContainer: {
    position: 'relative',
    display: 'flex',
    marginBottom: '12px',
    gap: '4px',
  },
  searchIcon: {
    position: 'absolute',
    left: '10px',
    top: '50%',
    transform: 'translateY(-50%)',
    color: tokens.colorNeutralForeground3,
    pointerEvents: 'none',
    zIndex: 1,
  },
  searchInput: {
    width: '100%',
    '& input': {
      paddingLeft: '32px',
    },
  },
  tabs: {
    display: 'flex',
    backgroundColor: tokens.colorNeutralBackground3,
    borderRadius: '6px',
  },
  tab: {
    flex: 1,
    minWidth: 0,
    padding: '6px 4px',
    '& .fui-Tab__content': {
      whiteSpace: 'normal',
      overflowWrap: 'anywhere',
      textAlign: 'center',
      fontSize: '12px',
      lineHeight: '16px',
    },
  },
});

export function LibraryBrowserHeader({ children, value, onChange, placeholder, onToggle }: {
  children: React.ReactNode;
  value: string;
  onChange(value: string): void;
  placeholder: string;
  onToggle?(): void;
}) {
  const styles = useStyles();
  return <div className="side-panel-header">
    <div className={styles.searchContainer + (onToggle ? '' : ' editor-side-panel-header')}>
      <div style={{ flex: 1, position: 'relative', minWidth: 0 }}>
        <SearchRegular className={styles.searchIcon} />
        <Input className={styles.searchInput} placeholder={placeholder} aria-label={placeholder}
          value={value} onChange={(_, data) => onChange(data.value)} />
      </div>
      {onToggle && <SidePanelToggle expanded onToggle={onToggle} />}
    </div>
    {children}
  </div>;
}

export function LibrarySourceTabs<Source extends string>({ label, selected, sources, onSelect }: {
  label: string;
  selected: Source;
  sources: { value: Source; id: string; panelId: string; label: string; icon?: React.ReactElement }[];
  onSelect: (source: Source) => void;
}) {
  const styles = useStyles();
  return <TabList className={styles.tabs} size="small" appearance="subtle" selectTabOnFocus
    aria-label={label} selectedValue={selected} onTabSelect={(_, { value }) => onSelect(value as Source)}>
    {sources.map(({ value, id, panelId, label, icon }) => (
      <Tab key={value} className={styles.tab} icon={icon} value={value} id={id} aria-controls={panelId}>
        {label}
      </Tab>
    ))}
  </TabList>;
}
