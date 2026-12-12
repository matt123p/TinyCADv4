import fs from 'node:fs/promises';
import path from 'node:path';
import { devNull } from 'node:os';
import { cloneProjectGit, runProjectGit, withWorkspaceGit } from '../electron/projectGit.js';
import { projectRelativePath, validWorkspaceName } from '../shared/projectFiles.js';

const readOnly = new Set([
  'status', 'review', 'review-file', 'diff', 'conflict', 'history', 'blame',
  'graph', 'branch-graph', 'stash-list', 'remote-list', 'references', 'revision',
  'incoming', 'outgoing', 'compare',
]);

export function gitChangesFiles(request) {
  return !readOnly.has(request.command);
}

function remote(url) {
  if (typeof url !== 'string' || !/^https:\/\//i.test(url) ||
      new URL(url).username || new URL(url).password)
    throw new Error('Use an HTTPS Git URL without embedded credentials.');
}

function environment(root) {
  // Do not pass Coder tokens, chat credentials, SSH or host Git settings to Git.
  const { PATH, SystemRoot, GIT_AUTHOR_NAME, GIT_AUTHOR_EMAIL } = process.env;
  return {
    PATH, SystemRoot, GIT_AUTHOR_NAME, GIT_AUTHOR_EMAIL,
    GIT_COMMITTER_NAME: GIT_AUTHOR_NAME,
    GIT_COMMITTER_EMAIL: GIT_AUTHOR_EMAIL,
    GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1',
    GIT_CEILING_DIRECTORIES: root, GIT_ALLOW_PROTOCOL: 'https',
  };
}

export async function cloneWorkspaceGit(root, source, name) {
  remote(source);
  if (!validWorkspaceName(name)) throw new Error('Choose a project folder name.');
  return withWorkspaceGit(environment(root), () => cloneProjectGit(root, source, name));
}

export async function workspaceGit(root, folder, request) {
  if (path.dirname(folder) !== root || !(await fs.lstat(folder)).isDirectory() ||
      typeof request?.command !== 'string')
    throw new Error('Choose a workspace project.');
  const metadata = path.join(folder, '.git');
  const stat = await fs.lstat(metadata).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!stat) {
    if (request.command === 'status') return null;
    if (request.command !== 'init') throw new Error('Open a Git repository first.');
  } else {
    if (!stat.isDirectory()) throw new Error('Linked Git directories are not supported.');
    for (const name of ['config', 'HEAD', 'objects', 'refs', 'index', 'commondir', 'objects/info/alternates']) {
      const entry = await fs.lstat(path.join(metadata, name)).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (entry && (entry.isSymbolicLink() || name === 'commondir' || name.endsWith('alternates')))
        throw new Error('Linked Git metadata is not supported.');
    }
  }
  if (request.path !== undefined) projectRelativePath(request.path);
  if (['remote-add', 'remote-edit'].includes(request.command)) remote(request.url);
  const result = await withWorkspaceGit(environment(root), () => runProjectGit(folder, request));
  if (result?.root) result.root = '/' + path.basename(folder);
  if (request.command === 'review-file') {
    for (const side of ['before', 'after'])
      if (result[side] != null) result[side] = result[side].toString('base64');
  }
  return result;
}
