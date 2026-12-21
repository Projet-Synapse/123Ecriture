// ✒️ 123ECRITURE — lib/storage/webSearchAdapter.ts — recherche globale + hash de sync (web)
//////////////////////////////////////////////////////////////////////////////
//
// Port de search.ts (recherche globale) et sync.ts (hashVaultTree) sur le
// coffre web (handles FSA). Deux ponts indépendants dans un même fichier :
// window.search pour trouver, window.sync pour hacher le coffre avant un
// cycle de synchronisation.
//
// Optimisations :
//   • webSearchAdapter.run délègue à lib/search/vaultSearch.ts (cache LRU par
//     chemin + date de modification, concurrence bornée, tranches 8 ms,
//     annulation AbortSignal) au lieu de relire séquentiellement tout le coffre.
//   • webSyncAdapter.hashVaultTree met en cache les empreintes SHA-256 par
//     (racine, relPath, lastModified, size) et hache les seuls fichiers
//     modifiés en parallèle borné (8).
//
// SOMMAIRE :
//   1. Recherche globale (délégation vaultSearch + listFiles)
//   2. Hash de synchronisation (webSyncAdapter.hashVaultTree)
//
//////////////////////////////////////////////////////////////////////////////

import { searchVault } from '../search/vaultSearch';
import { SearchAbortedError } from '../search/yieldToEventLoop';
import { type FsaDirectoryHandleLike, getFileByRelPath, listNoteRelPaths, readFileText } from './webFs';
import { webCalendarAdapter, webTasksAdapter } from './webModulesAdapter';
import { webVaultAdapter } from './webVaultAdapter';
import { webVaultRegistry } from './webVaultRegistry';

const NOTE_EXTENSIONS: Partial<Record<string, VaultEntryKind>> = {
  '.mdx': 'markdown',
  '.md': 'markdown',
  '.canvas': 'canvas',
  '.chart': 'chart',
  '.excalidraw': 'excalidraw',
};

//////// 1. Recherche globale //////////////////////////////////////////////////////////

type WalkedEntry = {
  relPath: string;
  name: string;
  isFolder: boolean;
  kind: SearchResultKind;
};

// Parcours plat de TOUT le coffre (hors cachés) — équivalent walkAll
// (search.ts desktop). Fichiers non-note = 'attachment'.
async function walkAll(root: FsaDirectoryHandleLike): Promise<WalkedEntry[]> {
  const out: WalkedEntry[] = [];
  async function walk(dir: FsaDirectoryHandleLike, prefix: string): Promise<void> {
    for await (const entry of dir.values()) {
      if (entry.name.startsWith('.')) continue;
      const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === 'directory') {
        out.push({ relPath, name: entry.name, isFolder: true, kind: 'folder' });
        await walk(entry as FsaDirectoryHandleLike, relPath);
      } else if (entry.kind === 'file') {
        const dot = entry.name.lastIndexOf('.');
        const extension = dot > 0 ? entry.name.slice(dot) : '';
        const noteKind = NOTE_EXTENSIONS[extension];
        if (noteKind) {
          out.push({ relPath, name: entry.name.slice(0, -extension.length), isFolder: false, kind: noteKind });
        } else {
          out.push({ relPath, name: entry.name, isFolder: false, kind: 'attachment' });
        }
      }
    }
  }
  await walk(root, '');
  return out;
}

let activeController: AbortController | null = null;

export const webSearchAdapter = {
  run: async (query: string, options?: SearchOptions): Promise<SearchResult[]> => {
    const root = await webVaultRegistry.getActiveHandle();
    if (!root) return [];
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    try {
      return await searchVault(
        {
          listTree: () => webVaultAdapter.listTree(),
          readNote: (relPath) => readFileText(root, relPath),
          listTasks: () => webTasksAdapter.list().catch(() => []),
          listEvents: () => webCalendarAdapter.listEvents().catch(() => []),
        },
        query,
        options,
        { signal: controller.signal, limit: options?.limit },
      );
    } catch (error) {
      if (error instanceof SearchAbortedError) return [];
      throw error;
    } finally {
      if (activeController === controller) activeController = null;
    }
  },
  cancel: () => {
    activeController?.abort();
    activeController = null;
  },
  // Noms (dossiers, notes, pièces jointes) pour l'index de la recherche par
  // lettres — parcours de dossiers seulement, aucun fichier lu.
  listFiles: async () => {
    const root = await webVaultRegistry.getActiveHandle();
    if (!root) return [];
    const entries = await walkAll(root);
    return entries.map((entry) => ({
      relPath: entry.relPath,
      name: entry.name,
      fileName: entry.relPath.split('/').pop() ?? entry.name,
      kind: entry.kind,
    }));
  },
} satisfies SearchBridge;

//////// 2. Hash de synchronisation (webSyncAdapter.hashVaultTree) /////////////////////

type CachedHash = { lastModified: number; size: number; hash: string };
let hashCacheRoot: FsaDirectoryHandleLike | null = null;
const hashCache = new Map<string, CachedHash>();
const HASH_CONCURRENCY = 8;

export function clearWebHashCache(): void {
  hashCache.clear();
  hashCacheRoot = null;
}

// Hash SHA-256 du coffre actif (port de sync.ts) — crypto.subtle au lieu de
// node:crypto, même sortie hexadécimale, avec cache (lastModified, size) et
// concurrence bornée pour ne jamais relire les fichiers inchangés.
export const webSyncAdapter = {
  hashVaultTree: async (): Promise<HashedNote[]> => {
    const root = await webVaultRegistry.getActiveHandle();
    if (!root) return [];
    if (hashCacheRoot !== root) {
      hashCache.clear();
      hashCacheRoot = root;
    }

    const relPaths = await listNoteRelPaths(root, ['.mdx', '.md', '.canvas', '.chart', '.excalidraw']);
    const results = new Array<HashedNote | null>(relPaths.length).fill(null);
    const nextCache = new Map<string, CachedHash>();
    let cursor = 0;

    const worker = async () => {
      while (cursor < relPaths.length) {
        const idx = cursor++;
        const relPath = relPaths[idx];
        try {
          const file = await (await getFileByRelPath(root, relPath)).getFile();
          const cached = hashCache.get(relPath);
          if (cached && cached.lastModified === file.lastModified && cached.size === file.size) {
            nextCache.set(relPath, cached);
            results[idx] = {
              relPath,
              contentHash: cached.hash,
              sizeBytes: file.size,
              modifiedAt: file.lastModified,
            };
            continue;
          }
          const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
          const contentHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
          nextCache.set(relPath, { lastModified: file.lastModified, size: file.size, hash: contentHash });
          results[idx] = {
            relPath,
            contentHash,
            sizeBytes: file.size,
            modifiedAt: file.lastModified,
          };
        } catch {
          // Fichier supprimé entre le listage et la lecture : ignoré.
        }
      }
    };

    const workerCount = Math.max(1, Math.min(HASH_CONCURRENCY, relPaths.length));
    await Promise.all(Array.from({ length: workerCount }, worker));

    hashCache.clear();
    for (const [key, value] of nextCache) hashCache.set(key, value);

    return results.filter((item): item is HashedNote => item !== null);
  },
} satisfies SyncBridge;
