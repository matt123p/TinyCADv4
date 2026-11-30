import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Spinner, tokens } from '@fluentui/react-components';
import { useTranslation } from 'react-i18next';
import { cloudActivityPending, subscribeCloudActivity } from '../../io/cloud/cloudActivity';

export function CloudActivityIndicator() {
  const { t } = useTranslation();
  const busy = useSyncExternalStore(subscribeCloudActivity, cloudActivityPending);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!busy) { setVisible(false); return; }
    const timer = setTimeout(() => setVisible(true), 250);
    return () => clearTimeout(timer);
  }, [busy]);
  return <span style={{ display: 'inline-flex', alignItems: 'center', minWidth: 20, color: tokens.colorNeutralForeground2 }}>
    {visible && <Spinner size="tiny" aria-label={t('cloudStorage.working')} title={t('cloudStorage.working')} />}
  </span>;
}
