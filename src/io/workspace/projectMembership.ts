export function isFileInProject(project: string, file: string): boolean {
  const root = project.replace(/\\/g, '/').replace(/\/+$/, '');
  const target = file.replace(/\\/g, '/');
  return !target.split('/').some(part => part === '.' || part === '..') &&
    target.startsWith(root + '/');
}
