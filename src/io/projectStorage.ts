import type { GitRequest, GitResult, GitWorktree } from './projectGit';
import type { DesktopDesignExport } from './designExports';
import type { NormalizedUserConfig } from './libraryConfig';
import type { tclib } from '../model/tclib';
import type { Coordinate } from '../model/dsnItem';
import type { SavedChat } from '../chat/history';
import type { BomTableSource } from '../model/dsnBomEntry';
export const projectFilesChanged = 'tinycad:project-files-changed';
export const newProjectDocument = 'tinycad:new-project-document';
export const openProjectDrawing = 'tinycad:open-project-drawing';
export const projectFolderOpened = 'tinycad:project-folder-opened';
export const checkProjectOpen = 'tinycad:check-project-open';
export const hierarchyDragType = 'application/x-tinycad-hierarchy';
export const hierarchyDropEvent = 'tinycad:drop-project-hierarchy';
export const hierarchySymbolEvent = 'tinycad:hierarchy-symbol';

export interface ProjectLocation {
  id: string;
  name: string;
}

export interface ProjectOpenLocation extends ProjectLocation {
  initialDrawing?: ProjectLocation;
}

declare global {
  interface WindowEventMap {
    'tinycad:project-folder-opened': CustomEvent<ProjectOpenLocation>;
    [openProjectDrawing]: CustomEvent<ProjectLocation & { folder: string }>;
    [newProjectDocument]: CustomEvent<{ project: string; name: string; text: string; bomSource?: BomTableSource }>;
    [hierarchyDropEvent]: CustomEvent<{ project: string; id: string; point: Coordinate }>;
    [hierarchySymbolEvent]: CustomEvent<{ command: string; symbolId: number }>;
  }
}

export interface ProjectItem extends ProjectLocation {
  folder: boolean;
  unsupported?: boolean;
}

export interface ProjectFile extends ProjectLocation {
  version: string;
}

export interface HierarchyLink {
  filename: string;
  reference: string;
}

export interface HierarchyScan {
  drawings: {
    path: string;
    hasSymbol: boolean;
    hasSymbolSheet?: boolean;
    unreadable?: boolean;
    links: HierarchyLink[];
  }[];
  limited: boolean;
  unreadable: number;
  cacheUnavailable: boolean;
}

export type ProjectSearchCursor = { path: string; line: number };

export type ProjectStorageRequest =
  | { operation: 'root' }
  | { operation: 'git-clone'; source: string; name: string }
  | { operation: 'worktree-list'; folder: string }
  | { operation: 'worktree-open'; folder: string; id: string }
  | {
      operation: 'worktree-add';
      folder: string;
      name: string;
      branch: string;
      createBranch: boolean;
    }
  | { operation: 'git'; folder: string; request: GitRequest }
  | ({ operation: 'export-destination' } & DesktopDesignExport)
  | ({
      operation: 'save-design-export';
      saveAs: boolean;
      text: string;
    } & DesktopDesignExport)
  | ({ operation: 'bind-design-exports' } & Omit<DesktopDesignExport, 'format'>)
  | { operation: 'project-library-config'; project: string }
  | { operation: 'save-project-library-config'; project: string; config: NormalizedUserConfig; initialOnly?: boolean }
  | { operation: 'choose-project-libraries'; project: string; id?: string }
  | { operation: 'read-project-library'; project: string; id: string; name?: string }
  | { operation: 'scan-project-hierarchy'; project: string }
  | { operation: 'choose-project-folder' }
  | { operation: 'open-project-folder'; id: string }
  | { operation: 'install-project-example'; groupId: string; exampleId: string }
  | { operation: 'recent-project-folder' | 'recent-project-folders' }
  | { operation: 'forget-recent-drawing'; id: string }
  | { operation: 'delete-project-folder'; id: string; name: string; identity: string }
  | { operation: 'open-recent-project-folder'; id: string }
  | { operation: 'open-launch' }
  | { operation: 'activate-launch'; ticket: string }
  | { operation: 'choose'; containProject?: string }
  | { operation: 'list'; folder: string; tree?: boolean }
  | { operation: 'chat-list'; project: string; relative?: string; offset?: number }
  | { operation: 'chat-history'; project: string }
  | { operation: 'chat-transcript'; project: string; chatId: string }
  | { operation: 'save-chat-history'; project: string; data: Uint8Array; importing?: boolean }
  | { operation: 'app-chat-history' }
  | { operation: 'app-chat-transcript'; chatId: string }
  | { operation: 'save-app-chat-history'; data: Uint8Array; importing?: boolean }
  | { operation: 'chat-remember'; project: string; note: string }
  | { operation: 'chat-recall'; project: string; query?: string; offset?: number }
  | { operation: 'chat-forget'; project: string; id: number }
  | { operation: 'chat-clear-memories'; project: string }
  | { operation: 'chat-project-brief'; project: string; brief?: string; previousBrief?: string }
  | { operation: 'project-local-preference'; project: string; key: 'tabs' | 'expanded-folders'; value?: unknown }
  | { operation: 'chat-read'; project: string; relative: string }
  | { operation: 'chat-open-design'; project: string; relative: string }
  | { operation: 'chat-create-design'; project: string; relative: string; data: Uint8Array }
  | { operation: 'chat-search'; project: string; relative?: string; query: string;
      mode?: 'content' | 'path'; caseSensitive?: boolean; cursor?: ProjectSearchCursor }
  | { operation: 'read-hierarchical-drawing'; project: string; owner?: string; filename: string }
  | { operation: 'choose-hierarchical-drawing'; project: string }
  | { operation: 'choose-hierarchical-save'; project: string; owner?: string; name: string; compressed: boolean }
  | { operation: 'rebase-hierarchical-links'; project: string; owner: string; links: { owner?: string; filename: string }[] }
  | { operation: 'watch-folders'; folders: string[] }
  | { operation: 'read' | 'fingerprint' | 'folder-identity'; id: string }
  | {
      operation: 'copy';
      id: string;
      folder: string;
      name: string;
      directory?: boolean;
    }
  | {
      operation: 'create-entry';
      folder: string;
      directory: boolean;
      extension?: string;
      data?: Uint8Array;
    }
  | {
      operation: 'reveal';
      id: string;
      directory: boolean;
      openFolder?: boolean;
    }
  | { operation: 'edit-library'; id: string }
  | { operation: 'mkdir'; folder: string; name: string }
  | { operation: 'trash'; id: string; directory: boolean }
  | {
      operation: 'rename' | 'move';
      id: string;
      from: string;
      folder: string;
      name: string;
      directory: boolean;
      version?: string;
    }
  | {
      operation: 'write';
      folder: string;
      name: string;
      data: Uint8Array;
      mediaType?: string;
      id?: string;
      version?: string;
    };

export interface ProjectStorageResult {
  root: ProjectLocation;
  'git-clone': ProjectLocation | null;
  'worktree-list': GitWorktree[];
  'worktree-open': ProjectLocation;
  'worktree-add': ProjectLocation | null;
  git: GitResult[keyof GitResult];
  'export-destination': string | null;
  'save-design-export': boolean;
  'bind-design-exports': void;
  'project-library-config': { saved: boolean; config: unknown };
  'save-project-library-config': void;
  'choose-project-libraries': ProjectLocation[];
  'read-project-library': tclib;
  'scan-project-hierarchy': HierarchyScan;
  'open-launch': {
    ticket: string;
    root: ProjectLocation;
    marker: ProjectLocation;
    data: Uint8Array;
  } | null;
  'activate-launch': ProjectLocation;
  'choose-project-folder': ProjectLocation | null;
  'open-project-folder': ProjectLocation;
  'install-project-example': ProjectOpenLocation | null;
  'recent-project-folder': ProjectLocation | null;
  'recent-project-folders': ProjectLocation[];
  'delete-project-folder': void;
  'forget-recent-drawing': void;
  'open-recent-project-folder': ProjectLocation;
  choose: ProjectLocation | null;
  list: ProjectItem[];
  'chat-list': { entries: { path: string; kind: 'file' | 'folder' }[]; nextOffset: number | null };
  'chat-history': SavedChat[];
  'chat-transcript': SavedChat | null;
  'save-chat-history': null;
  'app-chat-history': SavedChat[];
  'app-chat-transcript': SavedChat | null;
  'save-app-chat-history': null;
  'chat-remember': { id: number };
  'chat-recall': { memories: { id: number; note: string }[]; nextOffset?: number };
  'chat-forget': { removed: boolean };
  'chat-clear-memories': { removed: number };
  'chat-project-brief': { brief: string };
  'project-local-preference': unknown;
  'chat-read': Uint8Array;
  'chat-open-design': ProjectFile & { folder: string; data: Uint8Array };
  'chat-create-design': ProjectFile & { folder: string };
  'chat-search': {
    matches: { path: string; kind: 'file' | 'folder'; line?: number; text?: string }[];
    nextCursor: ProjectSearchCursor | null;
    scanned: number;
    skipped: { nonText: number; unreadable: number };
  };
  'read-hierarchical-drawing': { id: string; folder: string; relative: string; data: Uint8Array; version?: string };
  'choose-hierarchical-drawing': ProjectLocation | null;
  'choose-hierarchical-save': (ProjectLocation & { folder: string; version?: string }) | null;
  'rebase-hierarchical-links': string[];
  'watch-folders': void;
  read: { data: Uint8Array; version: string };
  mkdir: ProjectLocation;
  copy: ProjectLocation;
  'create-entry': ProjectLocation;
  reveal: void;
  'edit-library': void;
  fingerprint: string;
  'folder-identity': string;
  trash: boolean;
  rename: ProjectLocation & { version?: string };
  move: ProjectLocation;
  write: ProjectFile;
}
