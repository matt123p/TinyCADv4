import React from 'react';
import { Button, Field, makeStyles, shorthands, tokens } from '@fluentui/react-components';
import { DocumentRegular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { CloudProviderIcon } from './CloudProviderIcon';
import { providerName, remoteProviders, type RemoteProvider } from '../../io/cloud/cloudSession';

const useStyles = makeStyles({
  providers: { display: 'flex', flexWrap: 'wrap', gap: '8px' },
  selected: { ...shorthands.borderColor(tokens.colorBrandStroke1), backgroundColor: tokens.colorBrandBackground2 },
});

export function CloudProviderPicker({ provider, onChange, selectLocal, disabled }: {
  provider?: RemoteProvider;
  onChange(provider: RemoteProvider): void;
  selectLocal?(): void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const styles = useStyles();
  return (
    <Field label={t('cloudStorage.storageProvider')}>
      <div role="group" aria-label={t('cloudStorage.storageProvider')} className={styles.providers}>
        {selectLocal && (
          <Button
            icon={<DocumentRegular />}
            aria-pressed={!provider}
            appearance="secondary"
            className={!provider ? styles.selected : undefined}
            disabled={disabled}
            onClick={selectLocal}
          >
            {t('browserStorage.localFile')}
          </Button>
        )}
        {remoteProviders.map((next) => (
          <Button
            key={next}
            icon={<CloudProviderIcon provider={next} />}
            title={t('cloudStorage.useProvider', { provider: providerName(next) })}
            aria-pressed={provider === next}
            appearance="secondary"
            className={provider === next ? styles.selected : undefined}
            disabled={disabled}
            onClick={() => onChange(next)}
          >
            {providerName(next)}
          </Button>
        ))}
      </div>
    </Field>
  );
}
