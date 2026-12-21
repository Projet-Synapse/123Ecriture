// ✒️ 123ECRITURE — lib/ai/aiSetupState.ts — instance unique des réglages de l'Assistant
//////////////////////////////////////////////////////////////////////////////
//
// Lit/écrit `.123ecriture/ai-setup.json` via le pont du coffre actif
// (window.vault : desktop, Android et web), comme supertags.json. Rechargé au
// changement de coffre et après une synchro qui a rapatrié des fichiers
// (SyncStatusContext → reloadAiSetup).
//
//////////////////////////////////////////////////////////////////////////////

import { useEffect, useSyncExternalStore } from 'react';

import { useVaults } from '../sync/VaultsContext';
import { LEGACY_SETUP_PATH } from './aiLegacyPaths';
import { AI_SETUP_PATH, createAiSetupStore, type AiSetupSnapshot } from './aiSetupFile';

function vaultBridge() {
  const vault = typeof window === 'undefined' ? undefined : window.vault;
  if (!vault) throw new Error('coffre indisponible');
  return vault;
}

export const aiSetupStore = createAiSetupStore({
  readText: async (relPath) => {
    try {
      return await vaultBridge().readNote(relPath);
    } catch (err) {
      if (relPath === AI_SETUP_PATH) {
        return await vaultBridge().readNote(LEGACY_SETUP_PATH);
      }
      throw err;
    }
  },
  writeText: (relPath, content) => vaultBridge().writeNote(relPath, content),
});

export function reloadAiSetup(): void {
  void aiSetupStore.reload().catch((error: unknown) => console.error('[assistant] relecture des réglages impossible :', error));
}

export function useAiSetupFile(): AiSetupSnapshot {
  const { activeVaultId } = useVaults();
  useEffect(() => {
    void aiSetupStore.load(activeVaultId).catch((error: unknown) => console.error('[assistant] lecture des réglages impossible :', error));
  }, [activeVaultId]);
  return useSyncExternalStore(aiSetupStore.subscribe, aiSetupStore.getSnapshot, aiSetupStore.getSnapshot);
}
