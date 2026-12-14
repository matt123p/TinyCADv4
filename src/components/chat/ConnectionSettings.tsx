import { uiText } from "../../i18n/uiText";
import { useUiTextLanguage } from "../../i18n/useUiTextLanguage";
import React, { useEffect, useRef, useState } from 'react';
import { ModelPicker } from './ModelPicker';
import { providerLabels } from './ConnectionWizard';
import { ProviderSettings } from '../../chat/types';

// This view receives no API key or credential object. Secrets cannot be revealed here.
export function ConnectionSettings({
  settings,
  models,
  method,
  email,
  project,
  onSave,
  onDisconnect,
  onClose,
}: {
  settings: ProviderSettings;
  models: string[];
  method: 'api-key' | 'chatgpt' | 'google' | 'local';
  email?: string;
  project?: string;
  onSave: (settings: ProviderSettings) => Promise<void>;
  onDisconnect: () => Promise<void>;
  onClose: () => void;
}) {
  useUiTextLanguage();
  const [draft, setDraft] = useState(settings),
    [pending, setPending] = useState(false),
    [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current,
      previous = document.activeElement as HTMLElement;
    element?.showModal();
    return () => {
      element?.close();
      previous?.focus();
    };
  }, []);
  const run = async (action: () => Promise<void>) => {
    setPending(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setPending(false);
      setError(e instanceof Error ? e.message : uiText("Could not update settings."));
    }
  };
  return (
    <dialog
      ref={dialog}
      className="chat-connection-dialog"
      aria-labelledby="chat-settings-title"
      onCancel={(event) => {
        if (pending) event.preventDefault();
        else onClose();
      }}
    >
      <div className="chat-wizard-heading">
        <h2 id="chat-settings-title">{uiText("AI settings")}</h2>
        <button
          type="button"
          aria-label={uiText("Close AI settings")}
          disabled={pending}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <section
        className="chat-current-connection"
        aria-label={uiText("Current connection")}
      >
        <h3>{providerLabels[settings.provider]}</h3>
        <p>{method === 'local'
            ? uiText("Connected to local Ollama (no API key)")
            : method === 'api-key'
            ? uiText("Connected using an API key")
            : method === 'chatgpt'
            ? uiText("Signed in with ChatGPT")
            : uiText("Signed in with Google")}</p>
        {email && <strong>{email}</strong>}
        {project && <p>{uiText("Project:")} {project}</p>}
        {['compatible', 'ollama'].includes(settings.provider) && (
          <p>{settings.endpoint}</p>
        )}
        <button
          type="button"
          className="chat-disconnect"
          disabled={pending}
          onClick={() => run(onDisconnect)}
        >{method === 'local'
            ? uiText("Disconnect Ollama")
            : method === 'api-key'
            ? uiText("Clear API key")
            : uiText("Sign out")}</button>
      </section>
      <ModelPicker
        inline
        settings={draft}
        models={models}
        disabled={pending}
        onChange={(model, thinkingLevel) =>
          setDraft({ ...draft, model, thinkingLevel })
        }
      />
      {error && (
        <p className="chat-account-error" role="alert">{uiText(error)}</p>
      )}
      <div className="chat-wizard-footer">
        <button type="button" disabled={pending} onClick={onClose}>{uiText("Cancel")}</button>
        <button
          type="button"
          disabled={pending || !draft.model}
          onClick={() => run(() => onSave(draft))}
        >{uiText("Save")}</button>
      </div>
    </dialog>
  );
}
