import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import lockfile from 'proper-lockfile';
import {
  encodeProjectSettings,
  MAX_PROJECT_SETTINGS_BYTES,
  parseProjectSettings,
  PROJECT_FILE_NAME,
} from '../shared/projectFiles.js';

export const removeProjectSetting = Symbol('remove project setting');

export function createProjectSettings({
  readFile,
  pendingWrites,
  linkNewFile,
}) {
  async function projectSettings(root) {
    if ((await fs.realpath(root)) !== root)
      throw new Error('The project folder has moved.');
    const target = path.join(root, PROJECT_FILE_NAME);
    const entry = await fs.lstat(target).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (entry && !entry.isFile())
      throw new Error('The project settings file must be a regular .tcproject file.');
    const bytes = entry ? await readFile(target, MAX_PROJECT_SETTINGS_BYTES) : null;
    return {
      target,
      bytes,
      settings: bytes ? parseProjectSettings(bytes) : {},
    };
  }

  async function writeAtomic(target, data, beforeReplace) {
    if (pendingWrites.has(target))
      throw new Error('A save is already in progress for this file.');
    pendingWrites.add(target);
    const temp = path.join(
      path.dirname(target),
      `.tinycad-${randomUUID()}.tmp`,
    );
    try {
      const file = await fs.open(temp, 'wx');
      try {
        await file.writeFile(data);
        await file.sync();
      } finally {
        await file.close();
      }
      if (await beforeReplace()) await fs.rename(temp, target);
      else await linkNewFile(temp, target);
    } finally {
      pendingWrites.delete(target);
      await fs.unlink(temp).catch((error) => {
        if (error.code !== 'ENOENT')
          console.error('Unable to remove temporary project file', error);
      });
    }
  }

  async function updateProjectSettings(root, section, update, create = false) {
    const release = await lockfile.lock(root, {
      lockfilePath: path.join(root, '.tinycad-e070ca7e.tmp'),
      retries: { retries: 5, minTimeout: 30, maxTimeout: 250 },
    });
    try {
      const { target, bytes, settings } = await projectSettings(root);
      const next = await update(settings[section]);
      if (next === undefined) {
        if (!create || bytes) return;
      } else if (next === removeProjectSetting) {
        delete settings[section];
      } else {
        settings[section] = next;
      }
      const data = encodeProjectSettings(settings);
      if (data.length > MAX_PROJECT_SETTINGS_BYTES)
        throw new Error('The project settings file is too large.');
      await writeAtomic(target, data, async () => {
        if (!bytes) return false;
        if (!bytes.equals(await readFile(target, MAX_PROJECT_SETTINGS_BYTES)))
          throw new Error(
            'The project settings changed on disk. Try saving again.',
          );
        return true;
      });
    } finally {
      await release();
    }
  }

  async function readProjectSettings(root, section) {
    return (await projectSettings(root)).settings[section];
  }

  const ensureProjectSettings = (root) =>
    updateProjectSettings(root, undefined, () => undefined, true);
  return { readProjectSettings, updateProjectSettings, ensureProjectSettings, projectSettings, writeAtomic };
}
