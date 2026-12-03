export { };

interface ElectronLibraryLoadError {
    summary: string;
    details?: string;
}

declare global {
    interface Window {
        electronAPI: {
            projectFiles(request: import('./io/projectStorage').ProjectStorageRequest): Promise<unknown>;
            onProjectFoldersChanged(callback: () => void): () => void;
            preferredSystemLanguages?: string[];
            licenseIndex: () => Promise<import('./io/licenses').LicenseNotice[]>;
            readLicense: (file: string) => Promise<string>;
            openChromiumLicenses: () => Promise<void>;
            onlineLibraryRequest: (resource: string) => Promise<{status: number; statusText: string; contentType: string; body: string}>;
            chatSecret: (operation: string, value?: { provider: string; endpoint: string; key: string }) => Promise<{ result?: { secure?: boolean; provider?: string; endpoint?: string; key?: string }; error?: string }>;
            chatgptAccount: (operation: string, args?: Record<string, unknown>) => Promise<{result?: any; error?: {message: string; code?: string}}>;
            chatgptRequest: (request: {id: string; body: unknown}) => Promise<{streamed?: boolean; error?: {message: string; code?: string}}>;
            cancelChatGPTRequest: (id: string) => void;
            onChatGPTStream: (callback: (event: {id: string; type: string; text?: string; status?: number}) => void) => () => void;
            onMenuCommand: (callback: (command: string) => void) => () => void;
            onMenuCommandWithData: (callback: (command: string, data: any) => void) => () => void;
            // Context menu
            showContextMenu: (menuItems: any[]) => void;
            onContextMenuCommand: (callback: (command: string) => void) => () => void;
            // Send to Electron shell
            minimize: () => void;
            maximize: () => void;
            close: () => void;
            setTitle: (title: string) => void;

            startSimulation: (request: import('./simulation/contracts').EngineRequest) => Promise<void>;
            stopSimulation: (runId: string) => void;
            onSimulation: (callback: (runId: string, event: import('./simulation/contracts').EngineEvent) => void) => () => void;
            // Files
            loadFile: (file?: { name: string, id: string, project?: string }) => void;
            saveFile: (data: {
                name: string;
                id: FileIdType | string;
                folderId: FileIdType | string;
                content: string | Uint8Array;
                expectedVersion?: string;
            }) => void;

            // Bundled examples
            exampleCatalog: () => Promise<unknown>;
            readExampleResource: (path: string) => Promise<Uint8Array>;

            // Libraries
            bundledLibraryCatalog: () => Promise<unknown>;
            readBundledLibrary: (id: string) => Promise<import('./model/tclib').tclib>;
            bundledLibrarySelection: (ids?: string[]) => Promise<unknown>;
            loadLibrary: (file?: { name?: string, id?: string, silent?: boolean, allowEmpty?: boolean, folderId?: string | null }) => void;
            saveLibrary: (data: {
                name: string;
                id: FileIdType | string;
                folderId: FileIdType | string;
                content: ArrayBuffer
            }) => void;
            removeLibrary: (file: string) => void;
            saveLibraryConfig: (config: {
                libraries: { name: string, id: string, folderId?: string | null }[];
                libraryFolders: { id: string, name: string }[];
            }) => void;
            setViewMenuState: (state: { hasExampleExplanation: boolean; exampleExplanationVisible: boolean; simulationPanelVisible: boolean }) => void;
            setMenuMode: (mode: boolean) => void;
            setEditorMenuState: (state: { project: boolean; editor: string }) => void;
            setBoardMenus: (menus: import('./io/boardWorkspaceEvents').BoardMenuState[]) => void;
            setMenuTranslations: (translations: Record<string, string>, language: string) => void;

            // Callbacks
            fileLoaded: (callback: (data: { content: string | Uint8Array, name: string, id: string, folderId?: string }) => void) => () => void;
            fileSaved: (callback: (data: { success: boolean, name: string, id: string, error?: string }) => void) => () => void;
            requestStartupLists?: () => void;
            recentFiles: (callback: (data: { name: string, id: string }[]) => void) => () => void;
            libraryLoaded: (callback: (library: import('./model/tclib').tclib) => void) => () => void;
            libraryLoadFailed: (callback: (data: { id: string, name: string, error: ElectronLibraryLoadError }) => void) => () => void;
            librarySaved: (callback: (data: { success: boolean, name: string, id: string }) => void) => () => void;
            libraries: (callback: (data: {
                libraries: { name: string, id: string, folderId?: string | null, lastModified?: Date | string, bad?: boolean, error?: ElectronLibraryLoadError }[];
                libraryFolders: { id: string, name: string }[];
            }) => void) => () => void;
            refreshLibraries: () => void;
            onAppClosing: (callback: () => void) => () => void;
            sendAppClosingResponse: (saveNeeded: boolean) => void;
            
            // PDF printing and export
            openPrintPdf: (pdfBase64: string) => Promise<boolean | void>;
            getPrinters: () => Promise<{ name: string; displayName: string }[]>;
            printDocument: (options: {
                html: string;
                printerName: string;
                copies: number;
                landscape: boolean;
                pageSize: import('./io/printerSettings').PrinterSettings['paperSize'];
                color?: boolean;
                duplexMode: import('./io/printerSettings').PrinterSettings['duplexMode'];
            }) => Promise<{ success: boolean; failureReason?: string; printerUnavailable?: boolean }>;
            savePdf: (data: { content: string, name: string }) => void;
            saveSvg: (data: { content: string, name: string }) => void;
            onPdfSaved: (callback: (data: { success: boolean, path?: string, error?: string, cancelled?: boolean }) => void) => () => void;
            openKicadImport: () => Promise<import('./io/kicad/importer').SymbolImportFile | null>;
            openImageImport: () => Promise<{ fileName: string, mime: string, content: string } | null>;

            // Window management
            openNewWindow: (arg: string) => void;

            // External links
            openExternal: (url: string) => void;
            openContainingFolder: (filePath: string) => void;
        };
    }
}
