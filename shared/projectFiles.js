export const PROJECT_FILE_NAME = '.tcproject';
export const MAX_PROJECT_SETTINGS_BYTES = 4 * 1024 * 1024;
export const MAX_PROJECT_FILE_BYTES = 256 * 1024 * 1024;
export const MAX_PROJECT_CHAT_BYTES = MAX_PROJECT_FILE_BYTES;
export const MAX_PROJECT_BRIEF_CHARS = 600;
export const PROJECT_LOCAL_DIRECTORY = '.tc';
export const isProjectLocalDirectory = (name) => name.toLowerCase() === PROJECT_LOCAL_DIRECTORY;

export function normalizeProjectBrief(value) {
  if (typeof value !== 'string' || value.length > MAX_PROJECT_BRIEF_CHARS) return '';
  return value.replace(/\s+/g, ' ').trim();
}

export function parseProjectSettings(data) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  const settings = JSON.parse(text);
  if (!settings || typeof settings !== 'object' || Array.isArray(settings))
    throw new Error('The project settings file must contain a JSON object.');
  return settings;
}

export function encodeProjectSettings(settings) {
  return new TextEncoder().encode(JSON.stringify(settings, null, 2) + '\n');
}

export function isProjectFile(name) {
  return typeof name === 'string' && name.split(/[\\/]/).at(-1) === PROJECT_FILE_NAME;
}

export function validProjectName(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 240 &&
    !/[\/\\<>:"|?*\x00-\x1f]|[. ]$/.test(name) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)
  );
}

export function reservedWorkspaceName(name) {
  return isProjectLocalDirectory(name) || /^\.(?:git$|tinycad-)/i.test(name);
}

export function validWorkspaceName(name) {
  return validProjectName(name) && !reservedWorkspaceName(name);
}

export function projectRelativePath(value, rootAllowed = false) {
  if (typeof value !== 'string' || value.length > 4096)
    throw new Error('Choose a path inside the current project, relative to its root.');
  const normalized = value.replaceAll('\\', '/');
  if (rootAllowed && (normalized === '' || normalized === '.' || normalized === './')) return '';
  const parts = normalized.replace(/^(?:\.\/)+/, '').split('/');
  if (!parts.every(validWorkspaceName))
    throw new Error('Choose a path inside the current project, relative to its root.');
  return parts.join('/');
}

export function isWorkspaceProjectId(id) {
  return typeof id === 'string' && id.startsWith('/') && validWorkspaceName(id.slice(1));
}
