import { useSyncExternalStore } from 'react';

import { vaultTreeStore, type VaultTreeEntry } from './vaultTreeStore';

// ✒️ 123ECRITURE — lib/notes/useVaultTree.ts — branche l'arbre partagé sur React
//////////////////////////////////////////////////////////////////////////////
//
// Colle fine entre le magasin (vaultTreeStore.ts, pur) et les écrans :
//   • useVaultTreeEntry(clé) : l'arbre + son statut, re-rendu à chaque
//     changement RÉEL (le magasin garde la même référence si le contenu est
//     identique) ;
//   • loadVaultTree(clé) : relit `window.vault.listTree()` et publie le
//     résultat. Jamais d'appel réseau : le coffre est LOCAL.
//
// La clé est le chemin du coffre actif (VaultsContext.activeVaultPath).
//
//////////////////////////////////////////////////////////////////////////////

export function useVaultTreeEntry(vaultKey: string | null | undefined): VaultTreeEntry {
  return useSyncExternalStore(
    vaultTreeStore.subscribe,
    () => vaultTreeStore.getEntry(vaultKey),
    () => vaultTreeStore.getEntry(vaultKey),
  );
}

function listTreeFetcher(): Promise<VaultTreeNode[]> {
  const vault = typeof window !== 'undefined' ? window.vault : undefined;
  return vault ? vault.listTree() : Promise.resolve([]);
}

// Relit le disque (ou l'index natif) et met l'arbre partagé à jour.
export function loadVaultTree(vaultKey: string): Promise<VaultTreeNode[]> {
  return vaultTreeStore.load(vaultKey, listTreeFetcher);
}

// Arbre fiable sans parcours inutile : déjà chargé → renvoyé tel quel.
export function ensureVaultTreeReady(vaultKey: string): Promise<VaultTreeNode[]> {
  return vaultTreeStore.ensureReady(vaultKey, listTreeFetcher);
}

// Renvoie l'arborescence déjà en mémoire pour le coffre actif (0 parcours
// disque) ; ne lit le disque que si l'arbre n'est pas encore chargé.
export async function getSharedVaultTree(vaultKey?: string | null): Promise<VaultTreeNode[]> {
  const vault = typeof window !== 'undefined' ? window.vault : undefined;
  if (!vault?.listTree) return [];
  const key = vaultKey ?? (await vault.getCurrentPath().catch(() => null));
  if (!key) return vault.listTree();
  return ensureVaultTreeReady(key);
}
