import { createHash } from 'node:crypto';
import { boardFileName, isBoardFile } from '../shared/drawingFiles.js';
import { isProjectFile } from '../shared/projectFiles.js';
import { isDrawingFile, drawingFileName, isCompressedDrawing } from '../shared/drawingFiles.js';
import { dialog } from "electron";
import fs from "fs";
import path from "path";
import Store from 'electron-store';


const store = new Store();

export function isFileInsideProject(project, file) {
    if (!project) return false;
    try {
        const relative = path.relative(fs.realpathSync(project), fs.realpathSync(file));
        return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
    } catch {
        // Unknown or unavailable paths must never replace an active project's drawing.
        return false;
    }
}

export function loadFile(mainWindow, file, isLibraryMode, openNewWindow, openProject, projectMode = false, projectRoot) {
    if (typeof file === 'string') {
        processLoadFile(mainWindow, file, isLibraryMode, openNewWindow, openProject, projectMode, projectRoot);
    }
    else if (file?.id) {
        processLoadFile(mainWindow, file.id, isLibraryMode, openNewWindow, openProject, projectMode, projectRoot);
    }
    else {
        dialog.showOpenDialog({
            filters: [
                { name: 'TinyCAD Drawings', extensions: ['dsn', 'dzn', 'dpn'] },
                { name: 'TinyCAD Libraries', extensions: ['tclib'] },
                { name: 'TinyCAD Projects', extensions: ['tcproject'] }
            ],
            properties: ['openFile']
        }).then(result => {
            if (!result.canceled && result.filePaths.length > 0) {
                const currentFilePath = result.filePaths[0];
                processLoadFile(mainWindow, currentFilePath, isLibraryMode, openNewWindow, openProject, projectMode, projectRoot);
            }
        });
    }
}

function processLoadFile(mainWindow, filePath, isLibraryMode, openNewWindow, openProject, projectMode, projectRoot) {
    if (projectMode && !isFileInsideProject(projectRoot, filePath)) {
        openNewWindow(filePath);
        return;
    }
    if (isProjectFile(filePath) && openProject) {
        openProject(filePath);
        return;
    }
    const isLib = filePath.toLowerCase().endsWith('.tclib');
    const isDesign = isDrawingFile(filePath) || isBoardFile(filePath);

    if (isLib) {
        // Libraries always open in new instance
        openNewWindow(filePath);
        return;
    }

    if (isDesign && isLibraryMode) {
        // DSN files in library mode open in new instance
        openNewWindow(filePath);
        return;
    }

    // Otherwise load normally
    readFileInternal(mainWindow, filePath, projectMode);
}

function readFileInternal(mainWindow, currentFilePath, projectMode) {
    fs.readFile(currentFilePath, (err, data) => {
        if (!err) {
            if (projectMode) removeRecentFile(mainWindow, currentFilePath);
            else addRecentFile(mainWindow, currentFilePath);
            mainWindow.webContents.send('file-loaded', {
                name: path.basename(currentFilePath),
                id: currentFilePath,
                ...(isBoardFile(currentFilePath) && { folderId: path.dirname(currentFilePath) }),
                content: data,
            });
        }
        else {
            removeRecentFile(mainWindow, currentFilePath);
            error(mainWindow, err);
        }
    });
}

export function saveFile(mainWindow, data, projectMode = false) {
    const pcb = isBoardFile(data.name);
    const compressed = !pcb && isCompressedDrawing(data.content);
    const normalizePath = pcb ? boardFileName : (filename) => drawingFileName(filename, compressed);
    const name = normalizePath(data.name);
    const folder = data.id ? path.dirname(data.id) : typeof data.folderId === 'string' ? ((isDrawingFile(data.folderId) || isBoardFile(data.folderId)) ? path.dirname(data.folderId) : data.folderId) : '';
    if (data.id && path.basename(data.id) === name) {
        saveFileInternal(mainWindow, data.id, data.content, normalizePath, projectMode, pcb ? data.expectedVersion : undefined);
    }
    else {
        dialog.showSaveDialog(mainWindow, {
            filters: [{ name: pcb ? 'TinyCAD PCB boards' : compressed ? 'TinyCAD compressed drawings' : 'TinyCAD drawings', extensions: [pcb ? 'dpn' : compressed ? 'dzn' : 'dsn'] }],
            defaultPath: path.join(folder, name),
        }).then(result => {
            if (!result.canceled && result.filePath) {
                saveFileInternal(mainWindow, result.filePath, data.content, normalizePath, projectMode);
            }
            else {
                mainWindow.webContents.send('file-saved', { success: false });
            }
        }).catch(err => {
            mainWindow.webContents.send('file-saved', { success: false });
            error(mainWindow, err);
        });
    }
}

function saveFileInternal(mainWindow, currentFilePath, content, normalizePath, projectMode, expectedVersion) {
    const normalizedPath = normalizePath(currentFilePath);
    if (normalizedPath !== currentFilePath && fs.existsSync(normalizedPath)) {
        mainWindow.webContents.send('file-saved', { success: false });
        dialog.showErrorBox('Drawing already exists', `Save again using ${normalizedPath} to confirm replacing that file.`);
        return;
    }
    currentFilePath = normalizedPath;

    const temporary = `${currentFilePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFile(temporary, content, { flag: 'wx', flush: true }, err => {
        if (!err) {
            try {
                if (expectedVersion) {
                    const current = fs.readFileSync(currentFilePath);
                    if (createHash('sha256').update(current).digest('hex') !== expectedVersion)
                        throw new Error('This PCB changed on disk. Reopen it or use Save As.');
                }
                fs.renameSync(temporary, currentFilePath);
            } catch (failure) { err = failure; }
        }
        if (err) { try { fs.unlinkSync(temporary); } catch {} }
        if (err) {
            mainWindow.webContents.send('file-saved', { success: false, error: err.message });
            if (!expectedVersion) error(mainWindow, err);
        } else {
            if (projectMode) removeRecentFile(mainWindow, currentFilePath);
            else addRecentFile(mainWindow, currentFilePath);
            mainWindow.webContents.send('file-saved', { success: true, name: path.basename(currentFilePath), id: currentFilePath });
        }
    });
}

function addRecentFile(mainWindow, filePath) {
    let recentFiles = store.get('recentFiles') || [];
    
    // Remove if already exists (so we can move to top)
    recentFiles = recentFiles.filter(file => file !== filePath);
    
    recentFiles.unshift(filePath);
    if (recentFiles.length > 10) {
        recentFiles.pop();
    }
    store.set('recentFiles', recentFiles);
    sendRecentFiles(mainWindow);
}

export function removeRecentFile(mainWindow, filePath) {
    let recentFiles = store.get('recentFiles') || [];
    if (!recentFiles.includes(filePath)) return;
    recentFiles = recentFiles.filter(file => file !== filePath);
    store.set('recentFiles', recentFiles);
    sendRecentFiles(mainWindow);
}

export function sendRecentFiles(mainWindow) {
    const recent_files = store.get('recentFiles');
    if (!!recent_files) {
        mainWindow.webContents.send('recent-files',
            recent_files.map(file => ({ name: path.basename(file), id: file })));
    }
}

export function error(mainWindow, error) {
    dialog.showErrorBox('Error', JSON.stringify(error));

}
