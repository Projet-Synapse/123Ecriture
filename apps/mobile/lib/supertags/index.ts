// ✒️ 123ECRITURE — lib/supertags/index.ts — instance unique des supertags de l'app
//////////////////////////////////////////////////////////////////////////////
//
// Lit/écrit `.123ecriture/supertags.json` via le pont du coffre actif
// (window.vault, desktop, Android et web), comme preferences.json.
// Rechargé au changement de coffre (useSupertags) et après une synchro qui
// a rapatrié des fichiers (SyncStatusContext → reloadSupertags).
//
//////////////////////////////////////////////////////////////////////////////

import { useEffect, useSyncExternalStore } from 'react';

import { useVaults } from '../sync/VaultsContext';
import { createSupertagsStore, type SupertagsSnapshot } from './supertagsStore';

function vaultBridge() {
  const vault = typeof window === 'undefined' ? undefined : window.vault;
  if (!vault) throw new Error('coffre indisponible');
  return vault;
}

export const supertagsStore = createSupertagsStore({
  readText: (relPath) => vaultBridge().readNote(relPath),
  writeText: (relPath, content) => vaultBridge().writeNote(relPath, content),
});

export function reloadSupertags(): void {
  void supertagsStore.reload().catch((error: unknown) => console.error('[supertags] relecture impossible :', error));
}

// Snapshot courant ; charge le fichier du coffre actif au premier usage et
// à chaque changement de coffre.
export function useSupertags(): SupertagsSnapshot {
  const { activeVaultId } = useVaults();
  useEffect(() => {
    void supertagsStore.load(activeVaultId).catch((error: unknown) => console.error('[supertags] lecture impossible :', error));
  }, [activeVaultId]);
  return useSyncExternalStore(supertagsStore.subscribe, supertagsStore.getSnapshot, supertagsStore.getSnapshot);
}

export function newSupertagId(): string {
  return `st-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
