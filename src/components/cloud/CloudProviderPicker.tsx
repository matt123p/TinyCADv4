import React, { useEffect, useState } from 'react';
import { Button, Field, makeStyles, shorthands, tokens } from '@fluentui/react-components';
import { DocumentRegular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { CloudProviderIcon } from './CloudProviderIcon';
import { providerName, remoteProviders, type RemoteProvider } from '../../io/cloud/cloudSession';

import { connectStorage, restoreStorage } from '../../io/cloud/storageProvider';
import { connectGoogleDrive, restoreGoogleDrive } from '../../io/google/driveConnection';

const useStyles = makeStyles({
  providers: { display: 'flex', flexWrap: 'wrap', gap: '8px' },
  selected: { ...shorthands.borderColor(tokens.colorBrandStroke1), backgroundColor: tokens.colorBrandBackground2 },
});

type ProviderPickerProps = {
  provider?: RemoteProvider;
  onChange(provider: RemoteProvider): void;
  selectLocal?(): void;
  disabled?: boolean;
};

export function CloudProviderPicker({ provider, onChange, selectLocal, disabled }: ProviderPickerProps) {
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

export function useCloudPickerConnection(provider: RemoteProvider, enabled = true) {
  const [status, setStatus] = useState<{
    provider: RemoteProvider;
    connected?: boolean;
    error?: string;
  }>();
  const [connecting, setConnecting] = useState(false);
  const currentStatus = status?.provider === provider ? status : undefined;

  function reportError(error: unknown) {
    setStatus({ provider, connected: false, error: error instanceof Error ? error.message : String(error) });
  }

  useEffect(() => {
    setStatus(undefined);
    if (!enabled) return;
    let current = true;
    const restore = provider === 'google' ? restoreGoogleDrive() : restoreStorage(provider);
    void restore.then((connection) => {
      if (current) setStatus({ provider, connected: Boolean(connection) });
    }).catch((error) => {
      if (current) reportError(error);
    });
    return () => { current = false; };
  }, [provider, enabled]);

  async function connect() {
    setConnecting(true);
    setStatus({ provider, connected: false });
    try {
      const connection = provider === 'google' ? await connectGoogleDrive() : await connectStorage(provider);
      setStatus({ provider, connected: Boolean(connection) });
    } catch (error) {
      reportError(error);
    } finally {
      setConnecting(false);
    }
  }

  return {
    connected: !enabled || Boolean(currentStatus?.connected),
    restoring: enabled && !currentStatus,
    connecting,
    error: enabled ? currentStatus?.error : undefined,
    connect,
  };
}

export function CloudPickerHeader({ provider, connection, disabled, ...picker }: ProviderPickerProps & {
  provider: RemoteProvider;
  connection: ReturnType<typeof useCloudPickerConnection>;
}) {
  const { t } = useTranslation();
  return (
    <>
      <CloudProviderPicker {...picker} provider={provider} disabled={disabled || connection.connecting} />
      {!connection.connected && (
        <Button disabled={disabled || connection.connecting || connection.restoring} onClick={connection.connect}>
          {t('cloudStorage.connect', { provider: providerName(provider) })}
        </Button>
      )}
      {connection.error && <p role="alert">{connection.error}</p>}
    </>
  );
}
