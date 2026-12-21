const { contextBridge, ipcRenderer } = require('electron');

const platform = Object.freeze({
  paths: Object.freeze({ get: () => ipcRenderer.invoke('app:paths') }),
  dialog: Object.freeze({
    open: (options) => ipcRenderer.invoke('dialog:open', options),
    save: (options) => ipcRenderer.invoke('dialog:save', options)
  }),
  files: Object.freeze({
    read: (pathOrRequest) => ipcRenderer.invoke('file:operation', typeof pathOrRequest === 'string'
      ? { operation: 'read', absolutePath: pathOrRequest }
      : { ...pathOrRequest, operation: 'read' }),
    write: (pathOrRequest, bytes) => ipcRenderer.invoke('file:operation', typeof pathOrRequest === 'string'
      ? { operation: 'write', absolutePath: pathOrRequest, bytes }
      : { ...pathOrRequest, operation: 'write', bytes }),
    exists: (pathOrRequest) => ipcRenderer.invoke('file:operation', typeof pathOrRequest === 'string'
      ? { operation: 'exists', absolutePath: pathOrRequest }
      : { ...pathOrRequest, operation: 'exists' }),
    remove: (pathOrRequest) => ipcRenderer.invoke('file:operation', typeof pathOrRequest === 'string'
      ? { operation: 'remove', absolutePath: pathOrRequest }
      : { ...pathOrRequest, operation: 'remove' }),
    mkdir: (pathOrRequest, recursive = false) => ipcRenderer.invoke('file:operation', typeof pathOrRequest === 'string'
      ? { operation: 'mkdir', absolutePath: pathOrRequest, recursive }
      : { ...pathOrRequest, operation: 'mkdir', recursive }),
    list: (pathOrRequest) => ipcRenderer.invoke('file:operation', typeof pathOrRequest === 'string'
      ? { operation: 'list', absolutePath: pathOrRequest }
      : { ...pathOrRequest, operation: 'list' }),
    stat: (pathOrRequest) => ipcRenderer.invoke('file:operation', typeof pathOrRequest === 'string'
      ? { operation: 'stat', absolutePath: pathOrRequest }
      : { ...pathOrRequest, operation: 'stat' }),
    copy: (sourcePath, destinationPath) => ipcRenderer.invoke('file:operation', { operation: 'copy', sourcePath, absolutePath: destinationPath }),
    rename: (sourcePath, destinationPath) => ipcRenderer.invoke('file:operation', { operation: 'rename', sourcePath, absolutePath: destinationPath })
  }),
  database: Object.freeze({
    select: (sql, parameters = []) => ipcRenderer.invoke('db:select', sql, parameters),
    execute: (sql, parameters = []) => ipcRenderer.invoke('db:execute', sql, parameters),
    close: () => ipcRenderer.invoke('db:close')
  }),
  http: Object.freeze({
    fetch: (request, signal) => {
      if (signal?.aborted) return Promise.reject(new DOMException('The operation was aborted', 'AbortError'));
      const requestId = crypto.randomUUID();
      const abort = () => ipcRenderer.send('http:abort', requestId);
      signal?.addEventListener('abort', abort, { once: true });
      return ipcRenderer.invoke('http:fetch', { ...request, requestId }).catch((error) => {
        if (signal?.aborted) throw new DOMException('The operation was aborted', 'AbortError');
        throw error;
      }).finally(() => signal?.removeEventListener('abort', abort));
    }
  }),
  window: Object.freeze({
    state: () => ipcRenderer.invoke('window:state'),
    restore: (state) => ipcRenderer.invoke('window:restore', state),
    availableDisplays: () => ipcRenderer.invoke('window:available-displays'),
    subscribeState: () => ipcRenderer.invoke('window:subscribe-state'),
    unsubscribeState: () => ipcRenderer.invoke('window:unsubscribe-state'),
    onStateChanged: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('window:state-changed', listener);
      return () => ipcRenderer.removeListener('window:state-changed', listener);
    }
  }),
  app: Object.freeze({
    openExternal: (target) => ipcRenderer.invoke('app:open-external', target),
    exitAfterSync: () => ipcRenderer.invoke('app:exit-after-sync'),
    checkUpdate: () => ipcRenderer.invoke('app:check-update'),
    downloadUpdate: () => ipcRenderer.invoke('app:download-update'),
    installUpdate: () => ipcRenderer.invoke('app:install-update'),
    openReleasePage: (url) => ipcRenderer.invoke('app:open-release-page', url),
    onShutdownRequested: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('shutdown:requested', listener);
      return () => ipcRenderer.removeListener('shutdown:requested', listener);
    },
    onUpdateProgress: (callback) => {
      const listener = (_event, progress) => callback(progress);
      ipcRenderer.on('update:progress', listener);
      return () => ipcRenderer.removeListener('update:progress', listener);
    },
    onUpdateDownloaded: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('update:downloaded', listener);
      return () => ipcRenderer.removeListener('update:downloaded', listener);
    },
    onUpdateError: (callback) => {
      const listener = (_event, error) => callback(error);
      ipcRenderer.on('update:error', listener);
      return () => ipcRenderer.removeListener('update:error', listener);
    }
  })
});

contextBridge.exposeInMainWorld('canvasCritique', platform);
