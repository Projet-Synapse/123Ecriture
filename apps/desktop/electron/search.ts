//////////////////////////////////////////////////////////////////////////////
//                                🔍 search.ts                                //
//////////////////////////////////////////////////////////////////////////////

import { ipcMain } from 'electron';
import path from 'path';

import { readEvents } from './calendar';
import { getTaskLists, readTasks } from './tasks';
import * as vaults from './ponts-desktop/vaults';
import type { SearchOptions, SearchResult, TagGroup } from './types';
import { listTags, runContentSearch, walkAll } from './searchEngine';
import { SearchAbortedError } from '../../mobile/lib/search/yieldToEventLoop';

// Handlers IPC de la recherche (le moteur est dans searchEngine.ts, sans
// dépendance à Electron). Trois canaux :
//   • vault:search        — recherche DANS LE CONTENU (avancée : opérateurs,
//                           extraits). Une seule à la fois par fenêtre : une
//                           nouvelle requête ANNULE la précédente (sinon les
//                           recherches périmées s'empilent et saturent le
//                           process main — cause du gel v0.5.5).
//   • vault:search-cancel — annule la recherche en cours (fermeture du champ,
//                           changement de mode, requête effacée).
//   • vault:list-files    — liste des NOMS (dossiers, notes, pièces jointes)
//                           pour l'index de la recherche par lettres : un
//                           simple parcours de dossiers, aucun fichier lu.

function getVaultPath(): string | null {
  return vaults.getActiveVaultPath();
}

// Une recherche de contenu active par fenêtre (webContents.id).
const activeSearches = new Map<number, AbortController>();

function cancelSearch(senderId: number): void {
  activeSearches.get(senderId)?.abort();
  activeSearches.delete(senderId);
}

async function searchContent(senderId: number, vaultPath: string, query: string, options?: SearchOptions): Promise<SearchResult[]> {
  cancelSearch(senderId);
  const controller = new AbortController();
  activeSearches.set(senderId, controller);
  try {
    getTaskLists(vaultPath);
    return await runContentSearch(
      vaultPath,
      query,
      options,
      { tasks: readTasks(vaultPath), events: readEvents(vaultPath) },
      { signal: controller.signal, limit: options?.limit },
    );
  } catch (error) {
    // Annulée par une requête plus récente : le renderer l'ignore déjà.
    if (error instanceof SearchAbortedError) return [];
    throw error;
  } finally {
    if (activeSearches.get(senderId) === controller) activeSearches.delete(senderId);
  }
}

export function registerSearchHandlers(): void {
  ipcMain.handle('vault:search', async (event, query: string, options?: SearchOptions) => {
    const vaultPath = getVaultPath();
    if (!vaultPath) return [];
    return searchContent(event.sender.id, vaultPath, query, options);
  });

  ipcMain.handle('vault:search-cancel', (event) => {
    cancelSearch(event.sender.id);
  });

  ipcMain.handle('vault:list-files', async () => {
    const vaultPath = getVaultPath();
    if (!vaultPath) return [];
    const entries = await walkAll(vaultPath, vaultPath);
    return entries.map((entry) => ({
      relPath: entry.relPath,
      name: entry.name,
      fileName: path.basename(entry.fullPath),
      kind: entry.kind,
    }));
  });

  ipcMain.handle('vault:list-tags', async (): Promise<TagGroup[]> => {
    const vaultPath = getVaultPath();
    if (!vaultPath) return [];
    return listTags(vaultPath);
  });
}
