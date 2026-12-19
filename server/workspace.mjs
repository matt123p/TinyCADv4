import { createServer } from 'node:http';
import { createReadStream, constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { repositoryExampleSources } from '../shared/exampleSources.js';
import { createProjectFiles } from '../electron/projectFiles.js';
import { createWorkspaceChat, isWorkspaceChatRequest } from './workspace-chat.mjs';
import {
  MAX_PROJECT_FILE_BYTES,
  validWorkspaceName,
  isWorkspaceProjectId,
} from '../shared/projectFiles.js';

import { workspaceSolver } from './workspace-simulation.mjs';
import { workspaceGit, cloneWorkspaceGit, gitChangesFiles } from './workspace-git.mjs';

const apiName = 'workspace-api';
const internal = '.tinycad-workspace';
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

// Each operation declares the fields that can carry workspace locations.
const changedOperations = new Set([
  'write',
  'chat-create-design',
  'copy',
  'mkdir',
  'create-entry',
  'trash',
  'rename',
  'move',
  'save-project-library-config',
  'install-project-example',
  'delete-project-folder',
]);
const operations = {
  root: [],
  list: ['folder'],
  read: ['id'],
  fingerprint: ['id'],
  'folder-identity': ['id'],
  mkdir: ['folder'],
  copy: ['id', 'folder'],
  'create-entry': ['folder'],
  trash: ['id'],
  rename: ['id', 'from', 'folder'],
  move: ['id', 'from', 'folder'],
  write: ['id', 'folder'],
  'choose-project-folder': [],
  'open-project-folder': ['id'],
  'recent-project-folder': [],
  'recent-project-folders': [],
  'delete-project-folder': ['id'],
  'open-recent-project-folder': ['id'],
  'chat-list': ['project'],
  'chat-read': ['project'],
  'chat-search': ['project'],
  'chat-open-design': ['project'],
  'chat-create-design': ['project'],
  'chat-history': ['project'],
  'chat-transcript': ['project'],
  'save-chat-history': ['project'],
  'chat-remember': ['project'],
  'chat-recall': ['project'],
  'chat-forget': ['project'],
  'chat-clear-memories': ['project'],
  'chat-project-brief': ['project'],
  'project-local-preference': ['project'],
  'read-hierarchical-drawing': ['project', 'owner'],
  'choose-hierarchical-drawing': ['project'],
  'choose-hierarchical-save': ['project', 'owner'],
  'rebase-hierarchical-links': ['project', 'owner'],
  'scan-project-hierarchy': ['project'],
  'project-library-config': ['project'],
  'save-project-library-config': ['project'],
  'choose-project-libraries': ['project', 'id'],
  'install-project-example': [],
};

class RequestError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function body(request, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      request.resume();
      throw new RequestError(
        413,
        'The upload exceeds the workspace size limit.',
      );
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function json(response, value) {
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify(value ?? null));
}

export async function createWorkspaceServer({
  workspace,
  assets,
  exampleSources,
  nativeEngine,
  git = false,
}) {
  await fs.mkdir(workspace, { recursive: true });
  const root = await fs.realpath(workspace);
  const simulate = nativeEngine && await workspaceSolver(path.resolve(nativeEngine));
  const publicRoot = assets === undefined ? undefined : await fs.realpath(assets);
  const overlap = (parent, child) => {
    const relative = path.relative(parent, child);
    return (
      relative !== '..' &&
      !relative.startsWith('..' + path.sep) &&
      !path.isAbsolute(relative)
    );
  };
  if (publicRoot && (overlap(root, publicRoot) || overlap(publicRoot, root)))
    throw new Error(
      'The workspace and application assets must use separate directories.',
    );

  const preferences = path.join(root, internal);
  let revision = randomUUID();
  await fs.mkdir(preferences, { mode: 0o700 }).catch((error) => {
    if (error.code !== 'EEXIST') throw error;
  });
  if (!(await fs.lstat(preferences)).isDirectory())
    throw new Error('Invalid workspace preferences directory.');
  const getChat = createWorkspaceChat(root, preferences);
  const settingsFile = path.join(preferences, 'settings.json');
  let settings = Object.create(null);
  try {
    const file = await fs.open(
      settingsFile,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > 4 * 1024 * 1024)
        throw new Error('Invalid workspace preferences.');
      settings = Object.assign(
        settings,
        JSON.parse(await file.readFile('utf8')),
      );
    } finally {
      await file.close();
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const store = {
    get(key, fallback) {
      if (key === 'recentProjectFolders') {
        return (
          Array.isArray(settings.recentProjectFolders)
            ? settings.recentProjectFolders
            : []
        )
          .filter(isWorkspaceProjectId)
          .map((id) => path.join(root, id.slice(1)));
      }
      if (key === 'projectFolder' || key === 'recentProjectFolder')
        return fallback;
      if (key === 'libraries')
        return (settings.config?.libraries ?? []).map((entry) => ({
          ...entry,
          id: path.join(root, ...pathParts(entry.id)),
        }));
      if (key === 'libraryFolders')
        return settings.config?.libraryFolders ?? fallback;
      return settings[key] ?? fallback;
    },
    set(key, value) {
      settings[key] =
        key === 'recentProjectFolders'
          ? value.map(clientId).filter(Boolean)
          : value;
    },
  };

  async function flushSettings(previous) {
    const next = JSON.stringify(settings);
    if (next === previous) return;
    const temporary = path.join(preferences, randomUUID());
    try {
      const file = await fs.open(temporary, 'wx', 0o600);
      try {
        await file.writeFile(next);
        await file.sync();
      } finally {
        await file.close();
      }
      await fs.rename(temporary, settingsFile);
    } catch (error) {
      settings = Object.assign(Object.create(null), JSON.parse(previous));
      throw error;
    } finally {
      await fs.unlink(temporary).catch(() => {});
    }
  }

  // IDs use a leading slash as the workspace root and never contain host paths.
  function pathParts(id) {
    if (typeof id !== 'string' || !id.startsWith('/'))
      throw new RequestError(400, 'Invalid workspace location.');
    const parts = id === '/' ? [] : id.slice(1).split('/');
    if (parts.some((part) => !validWorkspaceName(part)))
      throw new RequestError(400, 'Invalid workspace location.');
    return parts;
  }

  async function location(id, missing = false) {
    let target = root;
    const parts = pathParts(id);
    for (const [index, part] of parts.entries()) {
      target = path.join(target, part);
      const entry = await fs.lstat(target).catch((error) => {
        if (missing && index === parts.length - 1 && error.code === 'ENOENT')
          return null;
        throw error;
      });
      if (
        entry &&
        !(index === parts.length - 1
          ? entry.isFile() || entry.isDirectory()
          : entry.isDirectory())
      )
        throw new RequestError(
          400,
          'Choose a regular file or directory in the workspace.',
        );
    }
    return target;
  }

  function clientId(target) {
    if (typeof target !== 'string' || !overlap(root, target)) return undefined;
    const relative = path.relative(root, target).split(path.sep);
    if (relative[0] && relative.some((part) => !validWorkspaceName(part)))
      return undefined;
    return '/' + relative.join('/');
  }
  function clientLocation(value) {
    const id = clientId(value.id);
    if (id === undefined)
      throw new Error('The location is outside the workspace.');
    return {
      ...value,
      id,
      name: id === '/' ? 'Workspace' : value.name,
      ...(value.folder && typeof value.folder === 'string'
        ? { folder: clientId(value.folder) }
        : {}),
      ...(value.initialDrawing
        ? { initialDrawing: clientLocation(value.initialDrawing) }
        : {}),
    };
  }
  const libraryConfig = (config, toServer) => ({
    libraries: (Array.isArray(config?.libraries)
      ? config.libraries
      : []
    ).flatMap((entry) => {
      if (!entry || typeof entry.id !== 'string') return [];
      const id = toServer
        ? path.join(root, ...pathParts(entry.id))
        : clientId(entry.id);
      return id ? [{ ...entry, id }] : [];
    }),
    libraryFolders: Array.isArray(config?.libraryFolders)
      ? config.libraryFolders
      : [],
  });

  async function trashItem(target) {
    const trash = path.join(preferences, 'trash');
    await fs.mkdir(trash, { mode: 0o700 }).catch((error) => {
      if (error.code !== 'EEXIST') throw error;
    });
    if (!(await fs.lstat(trash)).isDirectory())
      throw new Error('Invalid workspace trash.');
    const slot = await fs.mkdtemp(path.join(trash, 'item-'));
    try {
      await fs.rename(target, path.join(slot, path.basename(target)));
    } catch (error) {
      await fs.rmdir(slot);
      throw error;
    }
  }

  const { handle, forgetProjectFolder } = createProjectFiles({
    documents: root,
    store,
    regularEntriesOnly: true,
    installIntoSelectedFolder: true,
    includeEntry: validWorkspaceName,
    exampleSources:
      exampleSources ??
      (publicRoot && [
        { directory: path.join(publicRoot, 'bundled-examples') },
      ]),
    dialog: {
      showOpenDialog: async ({ selection }) => ({
        canceled: false,
        filePaths: [selection],
      }),
      showSaveDialog: async ({ selection }) => ({
        canceled: false,
        filePath: selection,
      }),
    },
    shell: {
      trashItem,
    },
  });

  async function run(request, bytes) {
    const { operation } = request;
    if (git && operation === 'git') {
      if (!isWorkspaceProjectId(request.folder)) throw new RequestError(400, 'Choose a project.');
      return workspaceGit(root, await location(request.folder), request.request);
    }
    if (git && operation === 'git-clone') {
      const folder = await cloneWorkspaceGit(root, request.source, request.name);
      return clientLocation(await handle({ selection: folder.id }, { operation: 'choose-project-folder' }));
    }
    if (operation === 'load-config') return store.get('config', {});
    if (operation === 'workspace-revision') return revision;
    if (operation === 'load-startup-mode')
      return store.get('startup-mode', null);
    if (operation === 'save-startup-mode') {
      if (!['single', 'project'].includes(request.mode))
        throw new RequestError(400, 'Invalid startup mode.');
      store.set('startup-mode', request.mode);
      return;
    }
    if (operation === 'save-config') {
      const config = libraryConfig(request.config, true);
      store.set('config', libraryConfig(config, false));
      return;
    }
    if (!Object.hasOwn(operations, operation))
      throw new RequestError(400, 'Unsupported workspace operation.');
    if (request.name !== undefined && !validWorkspaceName(request.name))
      throw new RequestError(400, 'Invalid file or folder name.');
    if (
      [
        'open-project-folder',
        'open-recent-project-folder',
        'delete-project-folder',
      ].includes(operation) &&
      !isWorkspaceProjectId(request.id)
    )
      throw new RequestError(
        400,
        'Choose a folder directly inside the workspace.',
      );
    if (
      operations[operation].includes('project') &&
      !isWorkspaceProjectId(request.project)
    )
      throw new RequestError(
        400,
        'Projects are folders directly inside the workspace.',
      );
    for (const field of operations[operation]) {
      if (request[field] !== undefined)
        request[field] = await location(
          request[field],
          operation === 'rebase-hierarchical-links' && field === 'owner',
        );
    }
    delete request.containProject;
    if (operation === 'rebase-hierarchical-links') {
      if (!Array.isArray(request.links) || request.links.length > 1000)
        throw new RequestError(400, 'Invalid schematic links.');
      request.links = await Promise.all(
        request.links.map(async ({ owner, filename }) => ({
          owner: owner === undefined ? undefined : await location(owner, true),
          filename: linkedName(filename),
        })),
      );
    }
    function linkedName(filename) {
      if (
        typeof filename !== 'string' ||
        /^[\\/]|^[a-z]:/i.test(filename) ||
        filename
          .split(/[\\/]/)
          .some(
            (part) =>
              part !== '..' && part !== '.' && !validWorkspaceName(part),
          )
      )
        throw new RequestError(400, 'Invalid workspace schematic link.');
      return filename;
    }
    if (operation === 'read-hierarchical-drawing')
      request.filename = linkedName(request.filename);
    if (operation === 'save-project-library-config')
      request.config = libraryConfig(request.config, true);
    if (['write', 'create-entry', 'save-chat-history', 'chat-create-design'].includes(operation)) request.data = bytes;
    if (operation === 'delete-project-folder') {
      if (request.name !== path.basename(request.id))
        throw new RequestError(
          400,
          'Type the project name exactly as shown.',
          'PROJECT_NAME_MISMATCH',
        );
      const identity = await handle(
        {},
        { operation: 'folder-identity', id: request.id },
      );
      if (identity !== request.identity)
        throw new RequestError(
          409,
          'The project folder changed. Select it again.',
          'PROJECT_FOLDER_CHANGED',
        );
      await trashItem(request.id);
      forgetProjectFolder(request.id);
      return;
    }
    // Native dialog choices are replaced by validated paths chosen in the browser.
    let selection;
    if (
      [
        'choose-project-folder',
        'choose-hierarchical-drawing',
        'choose-hierarchical-save',
        'choose-project-libraries',
        'install-project-example',
      ].includes(operation) &&
      (operation !== 'choose-project-libraries' || request.id === undefined)
    ) {
      if (request.selection === undefined)
        throw new RequestError(400, 'Choose a workspace location.');
      if (
        ['choose-project-folder', 'install-project-example'].includes(operation) &&
        !isWorkspaceProjectId(request.selection)
      )
        throw new RequestError(
          400,
          'Choose a folder directly inside the workspace.',
        );
      selection = await location(
        request.selection,
        operation === 'choose-hierarchical-save',
      );
      if (
        ['choose-project-folder', 'install-project-example'].includes(
          operation,
        ) &&
        !(await fs.lstat(selection)).isDirectory()
      )
        throw new RequestError(400, 'Choose a workspace folder.');
      if (
        operation === 'choose-project-libraries' &&
        !(await fs.lstat(selection)).isFile()
      )
        throw new RequestError(400, 'Choose a workspace library.');
    }
    if (operation === 'open-project-folder') {
      if (!(await fs.lstat(request.id)).isDirectory())
        throw new RequestError(400, 'Choose a workspace folder.');
      return clientLocation(
        await handle(
          { selection: request.id },
          { operation: 'choose-project-folder' },
        ),
      );
    }
    if (
      operation === 'trash' &&
      isWorkspaceProjectId(clientId(request.id)) &&
      (await fs.lstat(request.id)).isDirectory()
    )
      throw new RequestError(
        400,
        'Delete workspace project folders from the Open Project dialog.',
        'DELETE_PROJECT_IN_PICKER',
      );
    if (
      operation === 'rename' &&
      request.version !== undefined &&
      (await handle({}, { operation: 'fingerprint', id: request.id })) !==
        request.version
    )
      throw new RequestError(
        409,
        'The file changed. Reopen it before renaming.',
      );
    const result = await handle({ selection }, request);
    if (operation === 'chat-read') return { data: result };
    if (operation === 'chat-remember' || operation === 'chat-transcript') return result;
    if (operation === 'project-library-config')
      return { ...result, config: libraryConfig(result.config, false) };
    if (
      operation === 'choose-hierarchical-save' &&
      result?.version !== (request.expectedVersion ?? undefined)
    )
      throw new RequestError(409, 'The destination changed. Choose it again.');
    if (result?.id) return clientLocation(result);
    if (
      Array.isArray(result) &&
      ['list', 'recent-project-folders', 'choose-project-libraries'].includes(
        operation,
      )
    )
      return result.map(clientLocation);
    return result;
  }

  let queue = Promise.resolve();
  async function api(request, response) {
    if (
      request.method !== 'POST' ||
      request.headers['x-tinycad-workspace'] !== '1' ||
      request.headers['sec-fetch-site'] === 'cross-site'
    )
      throw new RequestError(
        403,
        'Use the workspace editor to access this API.',
      );
    const metadata = request.headers['x-tinycad-request'];
    const binary =
      request.headers['content-type'] === 'application/octet-stream';
    if (
      (binary && !metadata) ||
      (!binary && request.headers['content-type'] !== 'application/json')
    )
      throw new RequestError(415, 'Invalid workspace request type.');

    const bytes = await body(
      request,
      binary ? MAX_PROJECT_FILE_BYTES : 1024 * 1024,
    );
    let input;
    try {
      input = JSON.parse(
        binary
          ? Buffer.from(metadata, 'base64').toString('utf8')
          : bytes.toString('utf8'),
      );
    } catch {
      throw new RequestError(400, 'Invalid workspace request.');
    }
    if (
      !input ||
      typeof input !== 'object' ||
      typeof input.operation !== 'string' ||
      (input.operation !== 'create-entry' && ['write', 'save-chat-history', 'chat-create-design'].includes(input.operation) !== binary)
    )
      throw new RequestError(400, 'Invalid workspace operation.');

    const job = queue.then(async () => {
      const previous = JSON.stringify(settings);
      try {
        const result = await run(input, binary ? bytes : undefined);
        await flushSettings(previous);
        if (changedOperations.has(input.operation) || input.operation === 'git-clone' ||
            (input.operation === 'git' && gitChangesFiles(input.request))) revision = randomUUID();
        return result;
      } catch (error) {
        settings = Object.assign(Object.create(null), JSON.parse(previous));
        throw error;
      }
    });
    queue = job.catch(() => {});
    const result = await job;
    if (result?.data instanceof Uint8Array) {
      const { data, ...rest } = result;
      response.setHeader('Content-Type', 'application/octet-stream');
      response.setHeader(
        'X-TinyCAD-Result',
        Buffer.from(JSON.stringify(rest)).toString('base64'),
      );
      response.end(data);
    } else json(response, result);
  }

  async function chatSecret(request, response) {
    if (
      request.method !== 'POST' ||
      request.headers['x-tinycad-workspace'] !== '1' ||
      request.headers['content-type'] !== 'application/json' ||
      !isWorkspaceChatRequest(request)
    ) throw new RequestError(403, 'Use the workspace editor to access chat credentials.');
    const bytes = await body(request, 128 * 1024);
    try {
      const { operation, value } = JSON.parse(bytes.toString('utf8'));
      const { secrets } = await getChat();
      json(response, { result: await secrets.command(operation, value) });
    } catch {
      response.statusCode = 400;
      json(response, { error: 'Could not access protected API-key storage. Check your system keyring and try again.' });
    }
  }

  let activeChat;
  const server = createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'no-store');
    try {
      const pathname = decodeURIComponent(
        new URL(request.url, 'http://localhost').pathname,
      );
      if (pathname === '/' + apiName) return await api(request, response);
      if (pathname === '/workspace-api/simulation' && simulate) {
        if (request.method !== 'POST' || request.headers['x-tinycad-workspace'] !== '1' ||
            request.headers['content-type'] !== 'application/json' ||
            request.headers['sec-fetch-site'] === 'cross-site')
          throw new RequestError(403, 'Use the workspace editor to run simulations.');
        const input = JSON.parse((await body(request, 32 * 1024 * 1024)).toString('utf8'));
        if (!response.destroyed) await simulate(input, response);
        return;
      }
      if (pathname === '/workspace-api/chat/secret')
        return await chatSecret(request, response);
      if (['/workspace-api/chat/chatgpt/account', '/workspace-api/chat/chatgpt/responses'].includes(pathname)) {
        activeChat = await getChat();
        return await activeChat.chatGPT(request, response);
      }
      if (pathname === '/healthz') return json(response, { status: 'ok' });
      if (!publicRoot)
        throw new RequestError(
          404,
          'Use the Parcel URL for the development editor.',
        );
      if (!['GET', 'HEAD'].includes(request.method))
        throw new RequestError(405, 'Method not allowed.');
      const symbolPath = pathname.toLowerCase();
      if (['/api/search/search', '/api/search/copy', '/api/search/thumbnail'].includes(symbolPath)) {
        const upstream = new URL('https://www.tinycad.net' + pathname);
        upstream.search = new URL(request.url, 'http://localhost').search;
        const controller = new AbortController();
        const abort = () => controller.abort();
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
        response.once('close', abort);
        try {
          const result = await fetch(upstream, { method: request.method, redirect: 'error', signal });
          response.statusCode = result.status;
          response.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
          response.setHeader('Content-Type', result.headers.get('content-type') || 'application/octet-stream');
          if (!result.body) return response.end();
          return await pipeline(result.body, response, { signal });
        } finally {
          response.removeListener('close', abort);
        }
      }
      const target = path.resolve(
        publicRoot,
        '.' + (pathname === '/' ? '/index.html' : pathname),
      );
      const canonical = await fs.realpath(target);
      if (!overlap(publicRoot, canonical) || canonical !== target)
        throw new RequestError(404, 'File not found.');
      const item = await fs.stat(target);
      if (!item.isFile()) throw new RequestError(404, 'File not found.');
      response.setHeader(
        'Content-Type',
        types[path.extname(target)] ?? 'application/octet-stream',
      );
      // Discover server capabilities before the editor (including its model
      // catalogue) loads. Static and development builds retain the WASM path.
      if ((git || simulate) && target === path.join(publicRoot, 'index.html')) {
        const html = (await fs.readFile(target, 'utf8')).replace(/<script\b/i,
          '<meta name="tinycad-workspace" content="' +
          [git && 'git', simulate && 'native'].filter(Boolean).join(' ') + '"><script');
        response.setHeader('Content-Length', Buffer.byteLength(html));
        return response.end(request.method === 'HEAD' ? undefined : html);
      }
      response.setHeader('Content-Length', item.size);
      if (request.method === 'HEAD') return response.end();
      await pipeline(createReadStream(target), response);
    } catch (error) {
      if (response.headersSent || response.destroyed) return response.destroy();
      const status =
        error.status ??
        (/changed on disk|save is in progress/i.test(error.message)
          ? 409
          : undefined) ??
        { ENOENT: 404, EEXIST: 409, ENOTDIR: 400 }[error.code] ??
        (error.code ? 500 : 400);
      response.statusCode = status;
      const message =
        error.code === 'ENOENT'
          ? 'File or folder not found.'
          : error.code === 'EEXIST'
          ? 'A file or folder already has that name.'
          : status === 500
          ? 'The workspace operation failed.'
          : error.message.split(root).join('[workspace]');
      if (status === 500) console.error(error);
      json(response, {
        message,
        code: error instanceof RequestError || ['EEXIST', 'PROJECT_FOLDER_NOT_EMPTY'].includes(error.code)
          ? error.code
          : undefined,
      });
    }
  });
  server.on('close', () => activeChat?.close());
  return server;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const development = process.argv.includes('--dev');
  const repository = fileURLToPath(new URL('../', import.meta.url));
  const workspace =
    process.env.TINYCAD_WORKSPACE ??
    (development ? path.join(repository, '.workspace') : './workspace');
  const assets = development
    ? undefined
    : process.env.TINYCAD_ASSETS ?? 'build/workspace-web';
  const host = development
    ? '127.0.0.1'
    : process.env.TINYCAD_HOST ?? '127.0.0.1';
  const port = Number(
    (development ? process.env.TINYCAD_WORKSPACE_PORT : process.env.PORT) ??
      8080,
  );
  const exampleSources = development
    ? repositoryExampleSources(repository)
    : undefined;
  const server = await createWorkspaceServer({
    workspace,
    assets,
    exampleSources,
    git: process.env.TINYCAD_GIT === '1',
    nativeEngine: process.env.TINYCAD_NATIVE_ENGINE_DIR,
  });
  server.listen(port, host);
  await once(server, 'listening');
  console.log(
    `TinyCAD workspace ${
      development ? 'development API' : 'server'
    } listening on`,
    server.address(),
  );
}
