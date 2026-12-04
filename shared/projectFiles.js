export const PROJECT_FILE_EXTENSION = '.tcproject';
export const MAX_PROJECT_SETTINGS_BYTES = 4 * 1024 * 1024;
export const MAX_PROJECT_FILE_BYTES = 256 * 1024 * 1024;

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
  return (
    typeof name === 'string' &&
    name.toLowerCase().endsWith(PROJECT_FILE_EXTENSION)
  );
}

export function projectFileTitle(name) {
  return isProjectFile(name)
    ? name.slice(0, -PROJECT_FILE_EXTENSION.length)
    : name;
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
  return /^\.(?:git$|tinycad-)/i.test(name);
}

export function validWorkspaceName(name) {
  return validProjectName(name) && !reservedWorkspaceName(name);
}

export function isWorkspaceProjectId(id) {
  return typeof id === 'string' && id.startsWith('/') && validWorkspaceName(id.slice(1));
}
