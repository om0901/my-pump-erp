/**
 * localFileService.js
 * Pure web File System Access API & in-memory export helper for MY PUMP Cloud Web Portal.
 */

let _directoryHandle = null; // in-memory session cache
let _directoryHint = '';
const _memoryFileStore = new Map();

/**
 * Check if File System Access API is supported in this browser.
 */
export function isFileSystemAccessSupported() {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

/**
 * Get the currently cached directory handle (if any).
 */
export function getCachedDirectoryHandle() {
  return _directoryHandle;
}

/**
 * Prompt the user to select an optional export folder.
 */
export async function requestStorageDirectory() {
  if (!isFileSystemAccessSupported()) {
    console.warn('[localFileService] File System Access API not supported.');
    return null;
  }
  try {
    const handle = await window.showDirectoryPicker({
      id: 'mypump-data',
      mode: 'readwrite',
      startIn: 'documents'
    });
    _directoryHandle = handle;
    _directoryHint = handle.name || '';
    return handle;
  } catch (err) {
    if (err.name !== 'AbortError') {
      console.error('[localFileService] Directory picker error:', err);
    }
    return null;
  }
}

/**
 * Re-verify permission on the cached handle.
 */
export async function verifyDirectoryPermission() {
  if (!_directoryHandle) return false;
  try {
    const perm = await _directoryHandle.queryPermission({ mode: 'readwrite' });
    if (perm === 'granted') return true;
    const req = await _directoryHandle.requestPermission({ mode: 'readwrite' });
    return req === 'granted';
  } catch {
    return false;
  }
}

/**
 * Write a text/JSON export file into memory or optional user-chosen export folder.
 */
export async function writeLocalFile(subdir, filename, content) {
  if (_directoryHandle) {
    try {
      const hasPerm = await verifyDirectoryPermission();
      if (hasPerm) {
        let targetDir = _directoryHandle;
        if (subdir) {
          targetDir = await _directoryHandle.getDirectoryHandle(subdir, { create: true });
        }
        const fileHandle = await targetDir.getFileHandle(filename, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(content);
        await writable.close();
        return true;
      }
    } catch (err) {
      console.warn('[localFileService] Directory write warning:', err);
    }
  }

  const key = `${subdir ? `${subdir}/` : ''}${filename}`;
  _memoryFileStore.set(key, content);
  return true;
}

/**
 * Read a file from the optional directory handle or in-memory store.
 */
export async function readLocalFile(subdir, filename) {
  if (_directoryHandle) {
    try {
      const hasPerm = await verifyDirectoryPermission();
      if (hasPerm) {
        let targetDir = _directoryHandle;
        if (subdir) {
          targetDir = await _directoryHandle.getDirectoryHandle(subdir, { create: false });
        }
        const fileHandle = await targetDir.getFileHandle(filename, { create: false });
        const file = await fileHandle.getFile();
        return await file.text();
      }
    } catch {
      // Fall through to memory store
    }
  }

  const key = `${subdir ? `${subdir}/` : ''}${filename}`;
  return _memoryFileStore.has(key) ? _memoryFileStore.get(key) : null;
}

/**
 * List filenames in a subdirectory from optional handle or in-memory store.
 */
export async function listLocalFiles(subdir) {
  if (_directoryHandle) {
    try {
      const hasPerm = await verifyDirectoryPermission();
      if (hasPerm) {
        let targetDir = _directoryHandle;
        if (subdir) {
          targetDir = await _directoryHandle.getDirectoryHandle(subdir, { create: false });
        }
        const names = [];
        for await (const entry of targetDir.values()) {
          if (entry.kind === 'file') names.push(entry.name);
        }
        return names.sort();
      }
    } catch {
      // Fall through to memory store
    }
  }

  const prefix = subdir ? `${subdir}/` : '';
  const names = [];
  for (const key of _memoryFileStore.keys()) {
    if (!prefix || key.startsWith(prefix)) {
      names.push(prefix ? key.slice(prefix.length) : key);
    }
  }
  return names.sort();
}

/**
 * Get display label for storage backend.
 */
export function getStorageLocationLabel() {
  if (_directoryHandle) return _directoryHandle.name;
  if (_directoryHint) return _directoryHint;
  return 'Supabase Cloud (pump_station_data)';
}
