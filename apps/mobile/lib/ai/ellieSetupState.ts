// ✒️ 123ECRITURE — lib/ai/ellieSetupState.ts — instance unique des réglages de l'Assistant
//////////////////////////////////////////////////////////////////////////////
//
// Lit/écrit `.123ecriture/ellie-setup.json` via le pont du coffre actif
// (window.vault : desktop, Android et web), comme supertags.json. Rechargé au
// changement de coffre et après une synchro qui a rapatrié des fichiers
// (SyncStatusContext → reloadEllieSetup).
//
//////////////////////////////////////////////////////////////////////////////

import { useEffect, useSyncExternalStore } from 'react';

import { useVaults } from '../sync/VaultsContext';
import { createEllieSetupStore, type EllieSetupSnapshot } from './ellieSetupFile';

function vaultBridge() {
  const vault = typeof window === 'undefined' ? undefined : window.vault;
  if (!vault) throw new Error('coffre indisponible');
  return vault;
}

export const ellieSetupStore = createEllieSetupStore({
  readText: (relPath) => vaultBridge().readNote(relPath),
  writeText: (relPath, content) => vaultBridge().writeNote(relPath, content),
});

export function reloadEllieSetup(): void {
  void ellieSetupStore.reload().catch((error: unknown) => console.error('[assistant] relecture des réglages impossible :', error));
}

export function useEllieSetupFile(): EllieSetupSnapshot {
  const { activeVaultId } = useVaults();
  useEffect(() => {
    void ellieSetupStore.load(activeVaultId).catch((error: unknown) => console.error('[assistant] lecture des réglages impossible :', error));
  }, [activeVaultId]);
  return useSyncExternalStore(ellieSetupStore.subscribe, ellieSetupStore.getSnapshot, ellieSetupStore.getSnapshot);
}
