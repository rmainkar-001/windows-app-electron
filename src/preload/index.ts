import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { AppApi, UpdateStatus } from '../shared/types';

const ask = (channel: string) => (value?: unknown) => ipcRenderer.invoke(channel, value) as Promise<never>;

const api: AppApi = {
  call: (method, params) => ipcRenderer.invoke('api:call', { method, params }),
  sync: ask('api:sync'), people: ask('api:people'), logout: ask('api:logout'),
  login: (staffId, pin) => ipcRenderer.invoke('api:login', { staffId, pin }),

  device: ask('device:get'), startMain: ask('device:main'), startDemo: ask('device:demo'), startCounter: ask('device:counter'),
  setUp: ask('device:setup'), saveDevice: ask('device:save'), setSharing: ask('device:share'), sharingDetails: ask('device:sharing'),
  connect: (address, code) => ipcRenderer.invoke('device:connect', { address, code }),

  printBill: ask('print:bill'), printReturn: ask('print:return'), printReceipt: ask('print:receipt'), saveStatement: ask('statement:save'), printStatement: ask('statement:print'), printKitchen: ask('print:kitchen'), saveReport: ask('report:save'),
  saveFile: (name, text) => ipcRenderer.invoke('file:save', { name, text }),
  chooseBackupFolder: ask('backup:folder'), backUpNow: ask('backup:now'), restoreBackup: ask('backup:restore'),
  branches: ask('branches:list'), chooseBranchFolder: ask('branches:folder'), leaveBranchFolder: ask('branches:leave'),

  getStatus: ask('updates:status'), checkForUpdates: ask('updates:check'), installUpdate: ask('updates:install'), openLogs: ask('updates:logs'),
  onStatus: (listener) => {
    const handler = (_e: IpcRendererEvent, status: UpdateStatus) => listener(status);
    ipcRenderer.on('updates:status', handler);
    return () => { ipcRenderer.removeListener('updates:status', handler); };
  },
  reportReady: () => ipcRenderer.send('app:ready'),
};

contextBridge.exposeInMainWorld('api', api);
