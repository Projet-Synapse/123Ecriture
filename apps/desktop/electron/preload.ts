//////////////////////////////////////////////////////////////////////////////
//                                 preload.ts                               //  
//////////////////////////////////////////////////////////////////////////////

import { contextBridge, ipcRenderer } from 'electron';

import type { VaultEntryKind } from './types';

// Phase 1 : pont contextIsolation-safe (pas de nodeIntegration) vers le
// vault local — la logique fichier réelle vit dans vault.js (accès fs
// natif dans le process principal), exposée ici via IPC.
contextBridge.exposeInMainWorld('electronBridge', {
  platform: process.platform,
});

contextBridge.exposeInMainWorld('vault', {
  chooseFolder: () => ipcRenderer.invoke('vault:choose-folder'),
  getCurrentPath: () => ipcRenderer.invoke('vault:get-current-path'),
  listTree: () => ipcRenderer.invoke('vault:list-tree'),
  readNote: (relPath: string) => ipcRenderer.invoke('vault:read-note', relPath),
  writeNote: (relPath: string, content: string) => ipcRenderer.invoke('vault:write-note', relPath, content),
  // v0.4.66 — pièces jointes synchronisées (transport binaire base64).
  readNoteBinary: (relPath: string) => ipcRenderer.invoke('vault:read-note-binary', relPath),
  writeNoteBinary: (relPath: string, base64: string) =>
    ipcRenderer.invoke('vault:write-note-binary', relPath, base64),
  createNote: (name: string, parentRelPath?: string, kind?: VaultEntryKind) =>
    ipcRenderer.invoke('vault:create-note', name, parentRelPath, kind),
  createFolder: (name: string, parentRelPath?: string) =>
    ipcRenderer.invoke('vault:create-folder', name, parentRelPath),
  rename: (relPath: string, newName: string) => ipcRenderer.invoke('vault:rename', relPath, newName),
  move: (relPath: string, destinationParentRelPath?: string) =>
    ipcRenderer.invoke('vault:move', relPath, destinationParentRelPath),
  setPath: (relPath: string, newRelPath: string) => ipcRenderer.invoke('vault:set-path', relPath, newRelPath),
  delete: (relPath: string, options?: { silent?: boolean; permanent?: boolean }) =>
    ipcRenderer.invoke('vault:delete', relPath, options),
  // Corbeille du coffre actif (v0.4.26) — liste plate pour Paramètres →
  // Corbeille (l'explorateur masque les dossiers cachés).
  listTrash: () => ipcRenderer.invoke('vault:list-trash'),
  getLastOpened: () => ipcRenderer.invoke('vault:get-last-opened'),
  setLastOpened: (relPath: string | null) => ipcRenderer.invoke('vault:set-last-opened', relPath),
  getCollapsedPaths: () => ipcRenderer.invoke('vault:get-collapsed-paths'),
  setCollapsedPaths: (relPaths: string[]) => ipcRenderer.invoke('vault:set-collapsed-paths', relPaths),
  getOpenTabs: () => ipcRenderer.invoke('vault:get-open-tabs'),
  setOpenTabs: (relPaths: string[]) => ipcRenderer.invoke('vault:set-open-tabs', relPaths),
  ensureDailyNote: (dateIso: string) => ipcRenderer.invoke('vault:ensure-daily-note', dateIso),
  reorder: (parentRelPath: string | undefined, orderedNames: string[]) =>
    ipcRenderer.invoke('vault:reorder', parentRelPath, orderedNames),
  importAttachment: (format?: string) => ipcRenderer.invoke('vault:import-attachment', format),
  importAttachmentData: (name: string, base64: string, mimeType?: string) =>
    ipcRenderer.invoke('vault:import-attachment-data', name, base64, mimeType),
  readAttachmentDataUrl: (relPath: string) => ipcRenderer.invoke('vault:read-attachment-data-url', relPath),
  openAttachment: (relPath: string) => ipcRenderer.invoke('vault:open-attachment', relPath),
  duplicate: (relPath: string) => ipcRenderer.invoke('vault:duplicate', relPath),
  listTags: () => ipcRenderer.invoke('vault:list-tags'),
  getTimestamps: (relPath: string) => ipcRenderer.invoke('vault:get-timestamps', relPath),
});

contextBridge.exposeInMainWorld('vaults', {
  list: () => ipcRenderer.invoke('vaults:list'),
  getActive: () => ipcRenderer.invoke('vaults:get-active'),
  addExisting: (title?: string) => ipcRenderer.invoke('vaults:add-existing', title),
  deviceInfo: () => ipcRenderer.invoke('vaults:device-info'),
  createNew: (name: string, title?: string, vaultName?: string) =>
    ipcRenderer.invoke('vaults:create-new', name, title, vaultName),
  switch: (id: string) => ipcRenderer.invoke('vaults:switch', id),
  rename: (id: string, name: string) => ipcRenderer.invoke('vaults:rename', id, name),
  remove: (id: string) => ipcRenderer.invoke('vaults:remove', id),
  setCloudLink: (id: string, payload: { linked: boolean; remoteVaultId?: string | null }) =>
    ipcRenderer.invoke('vaults:set-cloud-link', id, payload),
  clearVaultContent: (id: string) => ipcRenderer.invoke('vaults:clear-content', id),
  checkVaultFolders: () => ipcRenderer.invoke('vaults:check-folders'),
  relocateVault: (id: string) => ipcRenderer.invoke('vaults:relocate', id),
  onChanged: (callback: (vaultList: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, vaultList: unknown) => callback(vaultList);
    ipcRenderer.on('vaults:changed', handler);
    return () => ipcRenderer.removeListener('vaults:changed', handler);
  },
});

contextBridge.exposeInMainWorld('updater', {
  getVersion: () => ipcRenderer.invoke('updater:get-version'),
  getStatus: () => ipcRenderer.invoke('updater:get-status'),
  check: () => ipcRenderer.invoke('updater:check'),
  quitAndInstall: () => ipcRenderer.invoke('updater:quit-and-install'),
  getAutoUpdate: () => ipcRenderer.invoke('updater:get-auto'),
  setAutoUpdate: (enabled: boolean) => ipcRenderer.invoke('updater:set-auto', enabled),
  download: () => ipcRenderer.invoke('updater:download'),
  // Bouton de secours (v0.4.55) : ouvre la page des releases dans le
  // navigateur quand le flux automatique échoue (réseau instable).
  openReleasesPage: () => ipcRenderer.invoke('updater:open-releases-page'),
  onStatusChange: (callback: (status: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: unknown) => callback(status);
    ipcRenderer.on('updater:status', handler);
    return () => ipcRenderer.removeListener('updater:status', handler);
  },
});

contextBridge.exposeInMainWorld('preferences', {
  get: () => ipcRenderer.invoke('preferences:get'),
  set: (partial: unknown) => ipcRenderer.invoke('preferences:set', partial),
  reset: () => ipcRenderer.invoke('preferences:reset'),
  getConfigPath: () => ipcRenderer.invoke('preferences:get-config-path'),
  revealConfigFolder: () => ipcRenderer.invoke('preferences:reveal-config-folder'),
});

contextBridge.exposeInMainWorld('appearance', {
  getWallpapers: () => ipcRenderer.invoke('appearance:get-wallpapers'),
  importWallpaper: (mode: 'light' | 'dark') => ipcRenderer.invoke('appearance:import-wallpaper', mode),
  clearWallpaper: (mode: 'light' | 'dark') => ipcRenderer.invoke('appearance:clear-wallpaper', mode),
});

contextBridge.exposeInMainWorld('contextMenu', {
  show: (items: { id: string; label: string }[]) => ipcRenderer.invoke('context-menu:show', items),
});

contextBridge.exposeInMainWorld('auth', {
  openExternal: (url: string) => ipcRenderer.invoke('auth:open-external', url),
  onCallback: (callback: (url: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, url: string) => callback(url);
    ipcRenderer.on('auth:callback', handler);
    return () => ipcRenderer.removeListener('auth:callback', handler);
  },
  // Callback reçu au démarrage à froid via argv (voir auth.ts) — consommé
  // une seule fois par le renderer au montage.
  takePendingUrl: (): Promise<string | null> => ipcRenderer.invoke('auth:take-pending-url'),
});

contextBridge.exposeInMainWorld('sync', {
  // Surveille le coffre actif et notifie le renderer à chaque modification
  // de contenu (synchro continue, v0.4.20) — voir sync.ts.
  watchRestart: () => ipcRenderer.invoke('sync:watch-restart'),
  watchPause: () => ipcRenderer.invoke('sync:watch-pause'),
  watchResume: () => ipcRenderer.invoke('sync:watch-resume'),
  onLocalChanged: (callback: (filename: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, filename: string) => callback(filename);
    ipcRenderer.on('sync:local-changed', handler);
    return () => ipcRenderer.removeListener('sync:local-changed', handler);
  },
  hashVaultTree: () => ipcRenderer.invoke('sync:hash-vault'),
  listFolders: () => ipcRenderer.invoke('sync:list-folders'),
  // Verrou anti-bascule (v0.4.54) : posé au début de chaque cycle de
  // synchro, retiré à la fin — refuse le changement de coffre pendant.
  setVaultLock: (active: boolean) => ipcRenderer.invoke('sync:set-vault-lock', active),
});

contextBridge.exposeInMainWorld('tasks', {
  list: () => ipcRenderer.invoke('tasks:list'),
  add: (text: string, listId?: string) => ipcRenderer.invoke('tasks:add', text, listId),
  toggle: (id: string) => ipcRenderer.invoke('tasks:toggle', id),
  remove: (id: string) => ipcRenderer.invoke('tasks:remove', id),
  update: (id: string, patch: { text?: string; description?: string; dueDate?: string | null; listId?: string }) =>
    ipcRenderer.invoke('tasks:update', id, patch),
  addSubtask: (taskId: string, text: string) => ipcRenderer.invoke('tasks:add-subtask', taskId, text),
  renameSubtask: (taskId: string, subtaskId: string, text: string) =>
    ipcRenderer.invoke('tasks:rename-subtask', taskId, subtaskId, text),
  toggleSubtask: (taskId: string, subtaskId: string) =>
    ipcRenderer.invoke('tasks:toggle-subtask', taskId, subtaskId),
  removeSubtask: (taskId: string, subtaskId: string) =>
    ipcRenderer.invoke('tasks:remove-subtask', taskId, subtaskId),
  addAttachment: (taskId: string, attachment: { relPath: string; name: string }) =>
    ipcRenderer.invoke('tasks:add-attachment', taskId, attachment),
  removeAttachment: (taskId: string, relPath: string) =>
    ipcRenderer.invoke('tasks:remove-attachment', taskId, relPath),
});

contextBridge.exposeInMainWorld('calendar', {
  listEvents: () => ipcRenderer.invoke('calendar:list-events'),
  addEvent: (input: unknown) => ipcRenderer.invoke('calendar:add-event', input),
  updateEvent: (id: string, patch: unknown) => ipcRenderer.invoke('calendar:update-event', id, patch),
  removeEvent: (id: string) => ipcRenderer.invoke('calendar:remove-event', id),
});

contextBridge.exposeInMainWorld('properties', {
  list: () => ipcRenderer.invoke('properties:list'),
  scanVault: () => ipcRenderer.invoke('properties:scan-vault'),
  create: (name: string, type: string, options?: string[]) =>
    ipcRenderer.invoke('properties:create', name, type, options),
  update: (id: string, patch: unknown) => ipcRenderer.invoke('properties:update', id, patch),
  remove: (id: string) => ipcRenderer.invoke('properties:remove', id),
});

contextBridge.exposeInMainWorld('occurrences', {
  list: () => ipcRenderer.invoke('occurrences:list'),
  create: (word: string, description?: string) => ipcRenderer.invoke('occurrences:create', word, description),
  update: (id: string, patch: unknown) => ipcRenderer.invoke('occurrences:update', id, patch),
  remove: (id: string) => ipcRenderer.invoke('occurrences:remove', id),
  findNotes: (word: string) => ipcRenderer.invoke('occurrences:find-notes', word),
});

contextBridge.exposeInMainWorld('search', {
  run: (query: string, options?: { propertyId?: string; propertyValue?: string; caseSensitive?: boolean; limit?: number }) =>
    ipcRenderer.invoke('vault:search', query, options),
  cancel: () => ipcRenderer.invoke('vault:search-cancel'),
  listFiles: () => ipcRenderer.invoke('vault:list-files'),
});

contextBridge.exposeInMainWorld('taskLists', {
  list: () => ipcRenderer.invoke('tasklists:list'),
  getActive: () => ipcRenderer.invoke('tasklists:get-active'),
  create: (name: string, isFolder?: boolean) => ipcRenderer.invoke('tasklists:create', name, isFolder),
  rename: (id: string, name: string) => ipcRenderer.invoke('tasklists:rename', id, name),
  remove: (id: string) => ipcRenderer.invoke('tasklists:remove', id),
  switch: (id: string) => ipcRenderer.invoke('tasklists:switch', id),
  moveList: (id: string, folderId: string | null) => ipcRenderer.invoke('tasklists:move-list', id, folderId),
  setOrder: (entries: { id: string; order: number }[]) => ipcRenderer.invoke('tasklists:set-order', entries),
  setLinkedNotes: (id: string, relPaths: string[]) => ipcRenderer.invoke('tasklists:set-linked-notes', id, relPaths),
  remapNotePath: (from: string, to: string) => ipcRenderer.invoke('tasklists:remap-note-path', from, to),
  onChanged: (callback: (lists: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, lists: unknown) => callback(lists);
    ipcRenderer.on('tasklists:changed', handler);
    return () => ipcRenderer.removeListener('tasklists:changed', handler);
  },
});


// Le pont contextBridge clone les arguments (Structured Clone) : un
// AbortSignal du renderer arrive ici comme un objet plat `{ aborted }`,
// sans addEventListener — d'où « input.signal.addEventListener is not a
// function » au clic sur l'ampoule (et au chat). L'écoute du signal reste
// donc côté renderer (createElectronAiHttp) ; on n'échange qu'un id.
contextBridge.exposeInMainWorld('aiHttp', {
  request: (input: { id?: string; url: string; method: string; headers: Record<string, string>; body?: string }) =>
    ipcRenderer.invoke('ai-http:request', {
      id: input.id,
      url: input.url,
      method: input.method,
      headers: input.headers,
      body: input.body,
    }),
  streamLines: (
    input: { id: string; url: string; method: string; headers: Record<string, string>; body: string },
    onLine: (line: string) => void,
  ) => {
    const { id } = input;
    const handler = (_event: Electron.IpcRendererEvent, payload: { id: string; line: string }) => {
      if (payload.id === id) onLine(payload.line);
    };
    ipcRenderer.on('ai-http:line', handler);
    return ipcRenderer
      .invoke('ai-http:stream', { id, url: input.url, method: input.method, headers: input.headers, body: input.body })
      .finally(() => {
        ipcRenderer.removeListener('ai-http:line', handler);
      });
  },
  abort: (id: string) => ipcRenderer.send('ai-http:abort', id),
});

contextBridge.exposeInMainWorld('aiGateway', {
  status: () => ipcRenderer.invoke('ai-gateway:status'),
  listPending: () => ipcRenderer.invoke('ai-gateway:list-pending'),
  approve: (id: string) => ipcRenderer.invoke('ai-gateway:approve', id),
  reject: (id: string) => ipcRenderer.invoke('ai-gateway:reject', id),
  callTool: (name: string, args: Record<string, unknown>, client?: string, options?: { inlineConfirm?: boolean; confirmed?: boolean }) =>
    ipcRenderer.invoke('ai-gateway:call-tool', name, args, client, options),
  logEntry: (entry: unknown) => ipcRenderer.invoke('ai-gateway:log-entry', entry),
  onPendingChanged: (callback: (pending: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, pending: unknown) => callback(pending);
    ipcRenderer.on('ai-gateway:pending-changed', handler);
    return () => ipcRenderer.removeListener('ai-gateway:pending-changed', handler);
  },
  listJournal: () => ipcRenderer.invoke('ai-gateway:list-journal'),
  clearJournal: () => ipcRenderer.invoke('ai-gateway:clear-journal'),
  onJournalEntry: (callback: (entry: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, entry: unknown) => callback(entry);
    ipcRenderer.on('ai-gateway:journal-entry', handler);
    return () => ipcRenderer.removeListener('ai-gateway:journal-entry', handler);
  },
  onJournalCleared: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('ai-gateway:journal-cleared', handler);
    return () => ipcRenderer.removeListener('ai-gateway:journal-cleared', handler);
  },
});
