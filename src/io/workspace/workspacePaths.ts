export const workspaceParent = (id: string) => {
  const parent = id.slice(0, id.lastIndexOf('/')) || '/';
  return /^(?:onedrive|dropbox|github):$/.test(parent) ? parent + '/' : parent;
};

export function relativeWorkspacePath(base: string, target: string) {
  const from = base.split('/').filter(Boolean);
  const to = target.split('/').filter(Boolean);
  let shared = 0;
  while (shared < from.length && from[shared] === to[shared]) shared++;
  return [...from.slice(shared).map(() => '..'), ...to.slice(shared)].join('/');
}
