// ✒️ 123ECRITURE — lib/storage/nativeSearchAdapter.ts — pont window.search (Android)
//////////////////////////////////////////////////////////////////////////////
//
// Recherche globale Android (v0.4.100) : jusque-là AUCUN pont n'était
// installé, la boîte de recherche répondait « Aucun résultat » à tout.
// Délègue à lib/search/vaultSearch.ts en lisant le coffre ACTIF au moment
// de l'appel (window.vault peut changer : SAF, local, cloud).
//
//////////////////////////////////////////////////////////////////////////////

import { searchVault } from '../search/vaultSearch';
import { SearchAbortedError } from '../search/yieldToEventLoop';

// Une seule recherche de contenu à la fois : une nouvelle requête annule la
// précédente (la lecture d'un coffre SAF est coûteuse — inutile de continuer
// une recherche périmée).
let activeController: AbortController | null = null;

export const nativeSearchAdapter = {
  run: async (query: string, options?: SearchOptions): Promise<SearchResult[]> => {
    const vault = typeof window !== 'undefined' ? window.vault : undefined;
    if (!vault) return [];
    const tasks = window.tasks;
    const calendar = window.calendar;
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    try {
      return await searchVault(
        {
          listTree: () => vault.listTree(),
          readNote: (relPath) => vault.readNote(relPath),
          listTasks: tasks ? () => tasks.list() : undefined,
          listEvents: calendar ? () => calendar.listEvents() : undefined,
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
} satisfies SearchBridge;
