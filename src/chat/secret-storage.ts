import { isElectron } from '../io/apiServer';

export const hasChatSecretStorage =
  isElectron || process.env.TARGET_SYSTEM === 'workspace';

export async function chatSecret(
  operation: string,
  value?: { provider: string; endpoint: string; key: string },
) {
  if (isElectron) {
    if (!window.electronAPI?.chatSecret)
      throw new Error('Restart TinyCAD to enable secure API-key storage.');
    const reply = await window.electronAPI.chatSecret(operation, value);
    if (reply.error) throw new Error(reply.error);
    return reply.result || {};
  }
  if (process.env.TARGET_SYSTEM !== 'workspace') return {};
  const response = await fetch(new URL('workspace-api/chat/secret', document.baseURI), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-TinyCAD-Workspace': '1',
    },
    redirect: 'error',
    body: JSON.stringify({ operation, value }),
    signal: AbortSignal.timeout(15000),
  });
  const reply = await response.json().catch((): null => null);
  if (!response.ok || !reply || reply.error)
    throw new Error(reply?.error || 'Could not access workspace API-key storage.');
  return reply.result || {};
}

export const chatConnectionKey = 'tinycad.chat.connection.v1';
