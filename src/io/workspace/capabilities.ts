const capabilities = process.env.TARGET_SYSTEM === 'workspace' && typeof document !== 'undefined'
  ? document.querySelector('meta[name="tinycad-workspace"]')?.getAttribute('content')?.split(' ')
  : undefined;

export const workspaceGit = capabilities?.includes('git') ?? false;
export const workspaceNative = capabilities?.includes('native') ?? false;
export function nativeSimulation() {
  return process.env.TARGET_SYSTEM === 'electron' || workspaceNative;
}
