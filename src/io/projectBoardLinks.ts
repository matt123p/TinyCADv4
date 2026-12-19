import { isBoardFile, isDrawingFile } from '../../shared/drawingFiles';
import { isProjectFile } from '../../shared/projectFiles';
import { decodeProjectSettings } from '../pcb/projectSettings';
import { projectRequest } from './projects';
import type { ProjectItem } from './projectStorage';

export type ProjectBoardLink = { boardId: string; source: string | undefined };
export type ProjectTreeEntry = { item: ProjectItem; parent: string; ancestors: string[] };
type SavedBoard = { version: string; source?: string; documentId?: string; sourcePath?: string };
type ProjectMarker = { version: string; boards: Map<string, string> };
export type ProjectBoardLinkIndex = {
  entries: Map<string, ProjectTreeEntry>;
  boards: Map<string, SavedBoard>;
  markers: Map<string, ProjectMarker>;
};

export async function scanProjectBoardLinks(root: string, previous?: ProjectBoardLinkIndex): Promise<ProjectBoardLinkIndex> {
  const entries = new Map<string, ProjectTreeEntry>();
  const boards = new Map<string, SavedBoard>();
  const markers = new Map<string, ProjectMarker>();

  async function visit(folder: string, ancestors: string[]) {
    const items = await projectRequest({ operation: 'list', folder, tree: true }).catch((): ProjectItem[] => []);
    for (const item of items) {
      if (item.unsupported || item.name === '.git' || entries.has(item.id)) continue;
      entries.set(item.id, { item, parent: folder, ancestors });
      if (item.folder) {
        await visit(item.id, [...ancestors, item.id]);
      } else if (isBoardFile(item.name)) {
        const old = previous?.boards.get(item.id);
        const version = old && await projectRequest({ operation: 'fingerprint', id: item.id }).catch((): undefined => undefined);
        if (version === old?.version && old) {
          boards.set(item.id, old);
          continue;
        }
        try {
          const saved = await projectRequest({ operation: 'read', id: item.id });
          // The link is XML metadata. Geometry and embedded assets are decoded when opening the board.
          const xml = new DOMParser().parseFromString(new TextDecoder().decode(saved.data), 'application/xml');
          const source = xml.documentElement.querySelector(':scope > CIRCUITLINK')?.textContent;
          const documentId = xml.documentElement.querySelector(':scope > SOURCECIRCUIT')?.getAttribute('document_id');
          const sourcePath = Array.from(xml.getElementsByTagName('SOURCE'))
            .find(s => s.getAttribute('document_id') === documentId)?.getAttribute('document_path');
          boards.set(item.id, { version: saved.version, source, documentId, sourcePath });
        } catch {
          // A board that is temporarily unavailable can still appear as a regular file.
        }
      } else if (folder === root && isProjectFile(item.name)) {
        const old = previous?.markers.get(item.id);
        const version = old && await projectRequest({ operation: 'fingerprint', id: item.id }).catch((): undefined => undefined);
        if (version === old?.version && old) {
          markers.set(item.id, old);
          continue;
        }
        try {
          const saved = await projectRequest({ operation: 'read', id: item.id });
          const associations = new Map<string, string>();
          if (/<SETTINGS[\s>]/.test(new TextDecoder().decode(saved.data))) {
            const { entries, associations: links } = decodeProjectSettings(saved.data);
            for (const { board, schematic } of links ?? []) {
              const child = entries.find(({ kind, id }) => kind === 'board' && id === board);
              const parent = entries.find(({ kind, id }) => kind === 'schematic' && id === schematic);
              if (child && parent) associations.set(child.path, parent.path);
            }
          }
          markers.set(item.id, { version: saved.version, boards: associations });
        } catch {
          // Folders without readable legacy settings can use links stored in the PCB itself.
        }
      }
    }
  }

  await visit(root, [root]);
  return { entries, boards, markers };
}

export function projectTreeLinks(root: string, index: ProjectBoardLinkIndex | undefined,
  openBoards: readonly ProjectBoardLink[]) {
  const children = new Map<string, { entry: ProjectTreeEntry; direction: 'both' | 'to-board' }[]>();
  const nested = new Set<string>();
  if (!index) return { children, nested };
  const separator = root.includes('\\') ? '\\' : '/';
  const prefix = root.replace(/[\\/]$/, '') + separator;
  const relative = (id: string) => id.slice(prefix.length).replaceAll('\\', '/');
  const byPath = new Map([...index.entries.values()].map((entry) => [relative(entry.item.id), entry]));
  const open = new Map(openBoards.map(({ boardId, source }) => [boardId, source]));
  for (const entry of index.entries.values()) {
    if (entry.item.folder || !isBoardFile(entry.item.name)) continue;
    const id = entry.item.id;
    const saved = index.boards.get(id)?.source ??
      [...index.markers.values()].map(({ boards }) => boards.get(relative(id))).find(Boolean);
    const source = open.has(id) ? open.get(id) : saved;
    const sourceEntry = source && byPath.get(source);
    if (!sourceEntry || sourceEntry.item.folder) continue;
    const schematic = isDrawingFile(sourceEntry.item.name);
    if (!schematic && !/\.net$/i.test(sourceEntry.item.name)) continue;
    const parent = schematic ? sourceEntry : entry;
    const child = schematic ? entry : sourceEntry;
    const siblings = children.get(parent.item.id) ?? [];
    children.set(parent.item.id, [...siblings, { entry: child, direction: schematic ? 'both' : 'to-board' }]);
    nested.add(child.item.id);
  }
  return { children, nested };
}
