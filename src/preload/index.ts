import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { AppApi, UpdateStatus } from '../shared/types';

const api: AppApi = {
  getStatus: () => ipcRenderer.invoke('updates:status'),
  onStatus: (listener) => {
    const handler = (_e: IpcRendererEvent, status: UpdateStatus) => listener(status);
    ipcRenderer.on('updates:status', handler);
    return () => { ipcRenderer.removeListener('updates:status', handler); };
  },
  checkForUpdates: () => ipcRenderer.invoke('updates:check'),
  installUpdate: () => ipcRenderer.invoke('updates:install'),
  openLogs: () => ipcRenderer.invoke('updates:logs'),
  loadNotes: () => ipcRenderer.invoke('notes:load'),
  saveNotes: (text) => ipcRenderer.invoke('notes:save', text),
  reportReady: () => ipcRenderer.send('app:ready'),
};

contextBridge.exposeInMainWorld('api', api);
