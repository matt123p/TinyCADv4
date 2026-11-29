import { useEffect, useState } from 'react';
import { projectRequest, supportsProjects } from './projects';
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
      void projectRequest({ operation: 'recent-project-folders' })
        .then((projects) => {
          if (current === request) setProjects(projects);
        })
        .catch(() => {});
    };
    load();
    window.addEventListener(projectFolderOpened, load);
    window.addEventListener(driveConnected, load);
    window.addEventListener(projectFilesChanged, load);
    return () => {
      request++;
      window.removeEventListener(projectFolderOpened, load);
      window.removeEventListener(driveConnected, load);
      window.removeEventListener(projectFilesChanged, load);
    };
  }, []);
  return projects;
}
