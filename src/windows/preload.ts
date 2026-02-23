/**
 * Electron Preload Script
 * 
 * Provides secure IPC communication between renderer and main process
 * This runs in the renderer process before the web page loads
 */

// Electron is an optional dependency
// This module will only work when Electron is installed
let electron: typeof import('electron') | null = null;
try {
  electron = require('electron');
} catch (e) {
  // Electron not installed, preload will be disabled
}

// Only expose API if electron is available
if (electron) {
  const { contextBridge, ipcRenderer } = electron;


// Expose protected methods that allow the renderer process to use
// the ipcRenderer without exposing the entire object
contextBridge.exposeInMainWorld('electronAPI', {
  // Server control
  startServer: () => ipcRenderer.invoke('start-server'),
  stopServer: () => ipcRenderer.invoke('stop-server'),
  restartServer: () => ipcRenderer.invoke('restart-server'),
  
  // Status
  getServerStatus: () => ipcRenderer.invoke('get-server-status'),
  
  // Notifications
  onNotification: (callback: (event: any, data: any) => void) => {
    ipcRenderer.on('notification', callback);
  },
  
  // Platform info
  platform: process.platform,
  version: process.versions.electron,
});

  // Type declarations for the exposed API
  declare global {
    interface Window {
      electronAPI: {
        startServer: () => Promise<{ success: boolean }>;
        stopServer: () => Promise<{ success: boolean }>;
        restartServer: () => Promise<{ success: boolean }>;
        getServerStatus: () => Promise<{ state: string; stats: any }>;
        onNotification: (callback: (event: any, data: any) => void) => void;
        platform: string;
        version: string;
      };
    }
  }
}
