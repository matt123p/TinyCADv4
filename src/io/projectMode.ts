import { serverStorage } from './workspace/serverStorage';

export type StartupMode = 'single' | 'project';

const startupKey = 'tinycad.startupMode';
let serverPreference: StartupMode | undefined;

export const confirmProjectClose = 'tinycad:confirm-project-close';
export const saveActiveProjectFile = 'tinycad:save-project-file';
export const saveProjectTabs = 'tinycad:save-project-tabs';
export const editProjectHistory = 'tinycad:edit-project-history';
export const closeProjectMode = 'tinycad:close-project';
export const newProjectDesign = 'tinycad:new-project-design';
export const newProjectBoard = 'tinycad:new-project-board';

export function startupMode(): StartupMode {
  try {
    return (serverPreference ?? localStorage.getItem(startupKey)) === 'project'
      ? 'project'
      : 'single';
  } catch {
    return 'single';
  }
}

export function saveStartupMode(mode: StartupMode) {
  try {
    localStorage.setItem(startupKey, mode);
  } catch {
    // Editing still works when browser preferences cannot be stored.
  }
}

export async function loadWorkspaceStartupMode() {
  if (process.env.TARGET_SYSTEM === 'workspace')
    serverPreference = await serverStorage({ operation: 'load-startup-mode' });
}

export async function setWorkspaceStartupMode(mode: StartupMode) {
  if (process.env.TARGET_SYSTEM === 'workspace') {
    const request = { operation: 'save-startup-mode', mode };
    await serverStorage(request);
    serverPreference = mode;
  }
}
