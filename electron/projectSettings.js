import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import lockfile from 'proper-lockfile';
import {
  encodeProjectSettings,
  isProjectFile,
  MAX_PROJECT_SETTINGS_BYTES,
  parseProjectSettings,
  validProjectName,
} from '../shared/projectFiles.js';

export const removeProjectSetting = Symbol('remove project setting');

export function createProjectSettings({
  readFile,
  pendingWrites,
  linkNewFile,
}) {
  async function projectSettings(root, maxEntries = Infinity) {
    if ((await fs.realpath(root)) !== root)
      throw new Error('The project folder has moved.');
    const markers = [];
    let count = 0;
    for await (const entry of await fs.opendir(root)) {
      if (++count > maxEntries)
        throw new Error('The project folder has too many entries.');
      if (!entry.isDirectory() && isProjectFile(entry.name))
        markers.push(entry);
      if (markers.length > 1) break;
    }
    if (markers.length > 1 || (markers.length && !markers[0].isFile()))
      throw new Error('Keep one root settings file in the project folder.');
    const name = path.basename(root) + '.tcproject';
    const target = path.join(
      root,
      markers[0]?.name ?? (validProjectName(name) ? name : 'Project.tcproject'),
    );
    const bytes = markers.length
      ? await readFile(target, MAX_PROJECT_SETTINGS_BYTES)
      : null;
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

  async function updateProjectSettings(root, section, update, maxEntries, create = false) {
    const release = await lockfile.lock(root, {
      lockfilePath: path.join(root, '.tinycad-e070ca7e.tmp'),
      retries: { retries: 5, minTimeout: 30, maxTimeout: 250 },
    });
    try {
      const { target, bytes, settings } = await projectSettings(
        root,
        maxEntries,
      );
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

  async function readProjectSettings(root, section, maxEntries) {
    return (await projectSettings(root, maxEntries)).settings[section];
  }

  const ensureProjectSettings = (root, maxEntries) =>
    updateProjectSettings(root, undefined, () => undefined, maxEntries, true);
  return { readProjectSettings, updateProjectSettings, ensureProjectSettings, projectSettings, writeAtomic };
}
