import fs from 'node:fs/promises';
import path from 'node:path';

const [entryStem, distPath = 'dist', target] = process.argv.slice(2);

if (!entryStem) {
  throw new Error('Expected the Parcel entry stem, for example: index-web.');
}

const distDir = path.resolve(distPath);
const sourcePath = path.join(distDir, `${entryStem}.html`);
const targetPath = path.join(distDir, 'index.html');

const removeSourceMaps = async (dirPath) => {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });

  await Promise.all(entries.map(async (entry) => {
    const entryPath = path.join(dirPath, entry.name);

    if (entry.isDirectory()) {
      await removeSourceMaps(entryPath);
      return;
    }

    if (entry.name.endsWith('.map')) {
      await fs.rm(entryPath, { force: true });
    }
  }));
};

await fs.rm(targetPath, { force: true });
await fs.rename(sourcePath, targetPath);
await removeSourceMaps(distDir);

if (target === 'web') {
  // Drive can launch an existing app registration at /ga. Keep its state intact
  // when redirecting to the unified editor, and preserve browser bookmarks at /fs.
  const redirect = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>TinyCAD</title>
    <script>
      const editor = new URL(location.href);
      editor.pathname = editor.pathname.replace(/\\/(?:ga|fs)(?:\\/index\\.html|\\/)?$/, '/');
      location.replace(editor.href);
    </script>
  </head>
  <body><a href="../">Open TinyCAD</a></body>
</html>
`;
  for (const route of ['ga', 'fs']) {
    const directory = path.join(distDir, route);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'index.html'), redirect);
  }
}
