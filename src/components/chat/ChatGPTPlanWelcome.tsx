import { uiText } from "../../i18n/uiText";
import { useUiTextLanguage } from "../../i18n/useUiTextLanguage";
import React, { useEffect, useRef } from 'react';
import { openChatGPTUsage } from '../../chat/chatgpt';
export function ChatGPTPlanWelcome({ onClose }: { onClose: () => void }) {
  useUiTextLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    return () => dialog.current?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="chat-plan-welcome"
      aria-label={uiText("Using your ChatGPT plan")}
      onCancel={onClose}
    >
      <strong>{uiText("You're using your ChatGPT plan")}</strong>
      <p>{uiText("Eligible requests in TinyCAD use your ChatGPT plan or available credits. You can review and manage app usage in ChatGPT settings.")}</p>
      <button type="button" onClick={openChatGPTUsage}>{uiText("Manage usage")}</button>{' '}
      <button type="button" autoFocus onClick={onClose}>{uiText("Got it")}</button>
    </dialog>
  );
}
