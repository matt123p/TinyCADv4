import i18n from '../i18n';
import {
  isProjectFile,
  MAX_PROJECT_SETTINGS_BYTES,
  parseProjectSettings,
  validWorkspaceName,
} from '../../shared/projectFiles';
import { projectRequest } from './projects';
import { projectFilesChanged, type ProjectItem } from './projectStorage';

function matchingEntry(entries: ProjectItem[], name: string, folder: boolean) {
  const matches = entries.filter((entry) => entry.name.toLowerCase() === name.toLowerCase());
  const [entry] = matches;
  if (matches.length > 1 || (entry && (entry.unsupported || entry.folder !== folder)))
    throw new Error(i18n.t('browserStorage.nameTaken'));
  return entry;
}

export async function saveProjectVhdl(
  project: string,
  drawingName: string,
  generate: () => string | Promise<string>,
  isCurrentProject: () => boolean,
) {
  if (!isCurrentProject()) return false;
  const list = (folder: string) => projectRequest({ operation: 'list', folder, tree: true });
  const entries = await list(project);
  const markers = entries.filter((entry) => !entry.folder && isProjectFile(entry.name));
  const [marker] = markers;
  if (markers.length > 1 || marker?.unsupported)
    throw new Error(i18n.t('browserStorage.oneProjectSettingsFile'));
  const settings = marker && await projectRequest({ operation: 'read', id: marker.id });
  if (settings && settings.data.length > MAX_PROJECT_SETTINGS_BYTES)
    throw new Error(i18n.t('browserStorage.projectFileTooLarge'));
  const configured = settings && parseProjectSettings(settings.data).vhdlOutputFolder;
  const folderName = configured === undefined ? 'output' : configured;
  if (!validWorkspaceName(folderName))
    throw new Error('Set vhdlOutputFolder in the .tcproject file to a folder name inside the project.');

  if (!isCurrentProject()) return false;
  let folder = matchingEntry(entries, folderName, true)?.id;
  if (!folder) {
    try {
      folder = (await projectRequest({ operation: 'mkdir', folder: project, name: folderName })).id;
    } catch (error) {
      // A concurrent export may have created the folder after the first listing.
      folder = matchingEntry(await list(project), folderName, true)?.id;
      if (!folder) throw error;
    }
  }
  const name = drawingName.replace(/\.[^/.]+$/, '') + '.vhdl';
  const existing = matchingEntry(await list(folder), name, false);
  const version = existing && await projectRequest({ operation: 'fingerprint', id: existing.id });
  if (!isCurrentProject() || (existing && !window.confirm(i18n.t('browserStorage.replaceFile', { name: existing.name }))))
    return false;

  const contents = await generate();
  if (!isCurrentProject()) return false;
  const saved = await projectRequest({
    operation: 'write',
    id: existing?.id,
    folder,
    name: existing?.name ?? name,
    version,
    data: new TextEncoder().encode(contents),
    mediaType: 'text/plain',
  });
  window.dispatchEvent(new CustomEvent(projectFilesChanged, { detail: { id: saved.id } }));
  return true;
}
