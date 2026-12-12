// ✒️ 123ECRITURE — lib/maps/index.ts — instance unique des cartes de l'app
//////////////////////////////////////////////////////////////////////////////
//
// Lit/écrit `.123ecriture/maps.json` via le pont du coffre actif
// (window.vault : desktop, Android et web), comme supertags.json. Rechargé
// au changement de coffre et après une synchro qui a rapatrié des fichiers
// (SyncStatusContext → reloadMaps).
//
//////////////////////////////////////////////////////////////////////////////

import { useEffect, useSyncExternalStore } from 'react';

import { useVaults } from '../sync/VaultsContext';
import { createMapsStore, type MapsSnapshot } from './mapsStore';

function vaultBridge() {
  const vault = typeof window === 'undefined' ? undefined : window.vault;
  if (!vault) throw new Error('coffre indisponible');
  return vault;
}

export const mapsStore = createMapsStore({
  readText: (relPath) => vaultBridge().readNote(relPath),
  writeText: (relPath, content) => vaultBridge().writeNote(relPath, content),
});

export function reloadMaps(): void {
  void mapsStore.reload().catch((error: unknown) => console.error('[cartes] relecture impossible :', error));
}

export function useMaps(): MapsSnapshot {
  const { activeVaultId } = useVaults();
  useEffect(() => {
    void mapsStore.load(activeVaultId).catch((error: unknown) => console.error('[cartes] lecture impossible :', error));
  }, [activeVaultId]);
  return useSyncExternalStore(mapsStore.subscribe, mapsStore.getSnapshot, mapsStore.getSnapshot);
}

export function newMapId(prefix: 'map' | 'pin' | 'zone' | 'path'): string {
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}
