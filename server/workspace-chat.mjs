import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import lockfile from 'proper-lockfile';
import { ChatSecretStore } from '../electron/chat-secrets.js';
import { ChatGPTRuntime } from '../chatgpt/runtime.js';
import { createChatGPTHandler } from '../chatgpt/server.js';

function secretTool(args, input = '') {
  return new Promise((resolve) => {
    const child = spawn('secret-tool', args, {
      stdio: ['pipe', 'pipe', 'ignore'],
      signal: AbortSignal.timeout(3000),
    });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (text) => {
      output += text;
      if (output.length > 256) child.kill();
    });
    child.stdin.on('error', () => {});
    child.once('error', () => resolve({}));
    child.once('close', (code) => resolve({ code, output: output.trim() }));
    child.stdin.end(input);
  });
}

async function keyringKey(workspace, preferences) {
  if (process.platform !== 'linux') return;
  const scope = createHash('sha256').update(workspace).digest('hex');
  const attributes = ['application', 'TinyCAD', 'workspace', scope];
  // Coordinate the lookup and initial creation across local server processes.
  const release = await lockfile.lock(preferences, {
    retries: { retries: 12, minTimeout: 200, maxTimeout: 500 },
  });
  try {
    const existing = await secretTool(['lookup', ...attributes]);
    if (existing.code === 0) return existing.output;
    if (existing.code !== 1) return;
    const key = randomBytes(32).toString('hex');
    const stored = await secretTool(
      ['store', '--label=TinyCAD workspace chat', ...attributes],
      key,
    );
    if (stored.code === 0) return key;
  } finally {
    await release();
  }
}

async function workspaceEncryption(workspace, preferences) {
  const keyHex = process.env.TINYCAD_CHAT_STORAGE_KEY ??
    await keyringKey(workspace, preferences).catch(() => undefined);
  if (!keyHex || !/^[a-f0-9]{64}$/i.test(keyHex)) return;
  const key = Buffer.from(keyHex, 'hex');
  return {
    encrypt(text) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
    },
    decrypt(text) {
      const data = Buffer.from(text, 'base64');
      const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
      decipher.setAuthTag(data.subarray(12, 28));
      return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
    },
  };
}

export function createWorkspaceChat(workspace, preferences) {
  let services;
  return () => services ??= workspaceEncryption(workspace, preferences).then((encryption) => {
    const runtime = new ChatGPTRuntime({
      storageDir: join(preferences, 'chatgpt'),
      encryption,
      memoryCredentials: !encryption,
      includeIdentityHint: false,
    });
    return {
      secrets: new ChatSecretStore(join(preferences, 'chat'), encryption),
      chatGPT: createChatGPTHandler(runtime, '/workspace-api/chat/chatgpt'),
      close() {
        if (runtime.pending) runtime.cancel(runtime.pending.id);
        runtime.stopRequests();
      },
    };
  });
}

export function isWorkspaceChatRequest(request) {
  const site = request.headers['sec-fetch-site'];
  if (site && site !== 'same-origin') return false;
  try {
    const origin = new URL(request.headers.origin);
    return origin.host === request.headers.host &&
      (origin.protocol === 'https:' ||
        (origin.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)));
  } catch {
    return false;
  }
}
