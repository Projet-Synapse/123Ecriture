// ✒️ 123ECRITURE — lib/ai/aiFileStorage.ts — stockage privé des pièces jointes externes
//////////////////////////////////////////////////////////////////////////////
//
// Les fichiers et images joints à l'Assistant restent dans le stockage PRIVÉ
// de l'application sur cet appareil — JAMAIS dans le coffre, JAMAIS en base64
// dans `.123ecriture/ai-conversations.json` (qui est synchronisé) :
//   • Web / Desktop (Electron) : IndexedDB (`123ecriture-ai-files`), pour
//     ne pas saturer le quota de localStorage avec des captures d'écran ;
//   • Android : dossier privé `documentDirectory/123ecriture-ai-files/` ;
//   • Repli mémoire si aucun support n'est disponible.
//
//////////////////////////////////////////////////////////////////////////////

export type AiStoredExternalFile = {
  id: string;
  kind: 'image' | 'file';
  name: string;
  mimeType: string;
  size: number;
  dataUrl?: string;
  extractedText?: string;
};

export type AiFileStorageBackend = {
  put: (item: AiStoredExternalFile) => Promise<void>;
  get: (id: string) => Promise<AiStoredExternalFile | null>;
  remove: (id: string) => Promise<void>;
};

const IDB_NAME = '123ecriture-ai-files';
const IDB_STORE = 'files';
const NATIVE_DIR_NAME = '123ecriture-ai-files';

// Cache léger en RAM pour éviter les relectures disque / IDB lors du rendu des bulles.
const memCache = new Map<string, AiStoredExternalFile>();

export function newAiFileId(now = Date.now()): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `att_${now.toString(36)}_${rand}`;
}

function memoryBackend(): AiFileStorageBackend {
  const store = new Map<string, AiStoredExternalFile>();
  return {
    put: async (item) => { store.set(item.id, item); },
    get: async (id) => store.get(id) ?? null,
    remove: async (id) => { store.delete(id); },
  };
}

function openIdb(): Promise<IDBDatabase | null> {
  try {
    const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    if (!idb) return Promise.resolve(null);
    return new Promise((resolve) => {
      const req = idb.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
  } catch {
    return Promise.resolve(null);
  }
}

async function idbBackend(): Promise<AiFileStorageBackend | null> {
  const db = await openIdb();
  if (!db) return null;
  return {
    put: (item) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(item);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Erreur IndexedDB'));
      }),
    get: (id) =>
      new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(id);
        req.onsuccess = () => resolve((req.result as AiStoredExternalFile | undefined) ?? null);
        req.onerror = () => resolve(null);
      }),
    remove: (id) =>
      new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      }),
  };
}

async function nativeBackend(): Promise<AiFileStorageBackend | null> {
  try {
    const FileSystem = await import('expo-file-system/legacy');
    const base = FileSystem.documentDirectory;
    if (!base) return null;
    const dir = `${base}${NATIVE_DIR_NAME}/`;
    const ensureDir = async () => {
      const info = await FileSystem.getInfoAsync(dir);
      if (!info.exists) await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
    };
    const pathOf = (id: string) => `${dir}${id.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`;
    return {
      put: async (item) => {
        await ensureDir();
        await FileSystem.writeAsStringAsync(pathOf(item.id), JSON.stringify(item));
      },
      get: async (id) => {
        try {
          const text = await FileSystem.readAsStringAsync(pathOf(id));
          return JSON.parse(text) as AiStoredExternalFile;
        } catch {
          return null;
        }
      },
      remove: async (id) => {
        try {
          await FileSystem.deleteAsync(pathOf(id), { idempotent: true });
        } catch {
          // ignore
        }
      },
    };
  } catch {
    return null;
  }
}

let backendPromise: Promise<AiFileStorageBackend> | null = null;

function getBackend(): Promise<AiFileStorageBackend> {
  if (!backendPromise) {
    backendPromise = (async () => {
      const idb = await idbBackend();
      if (idb) return idb;
      const native = await nativeBackend();
      if (native) return native;
      return memoryBackend();
    })();
  }
  return backendPromise;
}

export function setAiFileStorageBackendForTests(next: AiFileStorageBackend | null): void {
  memCache.clear();
  backendPromise = next ? Promise.resolve(next) : null;
}

export async function saveAiExternalFile(item: AiStoredExternalFile): Promise<void> {
  memCache.set(item.id, item);
  const b = await getBackend();
  await b.put(item);
}

export async function loadAiExternalFile(id: string): Promise<AiStoredExternalFile | null> {
  const cached = memCache.get(id);
  if (cached) return cached;
  const b = await getBackend();
  const loaded = await b.get(id);
  if (loaded) memCache.set(id, loaded);
  return loaded;
}

export function getCachedAiExternalFile(id: string): AiStoredExternalFile | null {
  return memCache.get(id) ?? null;
}

export async function deleteAiExternalFile(id: string): Promise<void> {
  memCache.delete(id);
  const b = await getBackend();
  await b.remove(id);
}
