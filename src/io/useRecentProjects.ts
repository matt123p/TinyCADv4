import { useEffect, useState } from 'react';
import { projectRequest, supportsProjects } from './projects';
import { additionalProviders, type BrowserStorageProvider } from './cloud/storageProvider';
import { storageConnectionChanged } from './cloud/cloudPreferences';
import { driveConnected } from './google/driveConnection';
import {
  projectFilesChanged,
  projectFolderOpened,
  type ProjectLocation,
} from './projectStorage';

export function useRecentProjects() {
  const [projects, setProjects] = useState<ProjectLocation[]>([]);
  useEffect(() => {
    if (!supportsProjects) return;
    let request = 0;
    const load = () => {
      const current = ++request;
      const providers: BrowserStorageProvider[] = process.env.TARGET_SYSTEM === 'web' ? ['google', ...additionalProviders] : [undefined];
      void Promise.all(providers.map((provider) =>
        projectRequest({ operation: 'recent-project-folders' }, provider).catch(() => [] as ProjectLocation[]),
      )).then((groups) => {
          const projects = groups.flat();
          if (current === request) setProjects(projects);
        })
        .catch(() => {});
    };
    load();
    window.addEventListener(projectFolderOpened, load);
    window.addEventListener(driveConnected, load);
    window.addEventListener(storageConnectionChanged, load);
    window.addEventListener(projectFilesChanged, load);
    return () => {
      request++;
      window.removeEventListener(projectFolderOpened, load);
      window.removeEventListener(driveConnected, load);
      window.removeEventListener(storageConnectionChanged, load);
      window.removeEventListener(projectFilesChanged, load);
    };
  }, []);
  return projects;
}
