const { copyFile, mkdir } = require('node:fs/promises');
const path = require('node:path');

// Electron Builder renames LICENSE and moves both notices into Resources on macOS.
module.exports = async ({ appOutDir, electronPlatformName, packager }) => {
  const mac = electronPlatformName === 'darwin' || electronPlatformName === 'mas';
  const resources = mac
    ? path.join(appOutDir, packager.info.framework.distMacOsAppName, 'Contents', 'Resources')
    : path.join(appOutDir, 'resources');
  const source = mac ? resources : appOutDir;
  const destination = path.join(resources, 'electron-licenses');
  await mkdir(destination, { recursive: true });
  await Promise.all([
    copyFile(path.join(source, 'LICENSE.electron.txt'), path.join(destination, 'LICENSE')),
    copyFile(path.join(source, 'LICENSES.chromium.html'), path.join(destination, 'LICENSES.chromium.html')),
  ]);
};
