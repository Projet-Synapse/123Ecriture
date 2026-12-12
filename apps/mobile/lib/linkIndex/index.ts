// ✒️ 123ECRITURE — lib/linkIndex/index.ts — l'index des liens de l'app (instance unique)
//////////////////////////////////////////////////////////////////////////////
//
// Instance PARTAGÉE de vaultLinkIndex.ts pour toute l'app : tenue à jour par
// components/vault/VaultLinkIndexLoader.tsx (monté une fois dans App.tsx)
// et par l'éditeur (NotesScreen), lue par le graphe complet et le graphe
// local (useVaultLinkIndex).
//
//////////////////////////////////////////////////////////////////////////////

import { useSyncExternalStore } from 'react';

import { createLinkIndexStorage } from './linkIndexStorage';
import { createVaultLinkIndex, type LinkIndexSnapshot } from './vaultLinkIndex';
import { noteTagsKey } from './noteTagsKey';

export { NOTE_TAGS_SEPARATOR, noteTagsKey } from './noteTagsKey';

export const vaultLinkIndex = createVaultLinkIndex({
  readNote: (relPath) => {
    const vault = typeof window === 'undefined' ? undefined : window.vault;
    if (!vault) return Promise.reject(new Error('coffre indisponible'));
    return vault.readNote(relPath);
  },
  storage: createLinkIndexStorage(),
});

export function useVaultLinkIndex(): LinkIndexSnapshot {
  return useSyncExternalStore(vaultLinkIndex.subscribe, vaultLinkIndex.getSnapshot, vaultLinkIndex.getSnapshot);
}

// Abonnement ÉTROIT aux tags d'UNE note (voir noteTagsKey.ts) : l'écran ne
// se redessine que quand CES tags changent, pas à chaque publication.
export function useNoteTagsKey(relPath: string | null | undefined): string {
  const get = () => noteTagsKey(vaultLinkIndex.getSnapshot(), relPath);
  return useSyncExternalStore(vaultLinkIndex.subscribe, get, get);
}

// Nombre de rétroliens d'une note pour les formules (`liens_entrants()`,
// lib/properties/formulas) — null tant que l'index n'est pas complet (la
// formule signale alors « index non disponible » au lieu d'un compte faux).
export function backlinkCountFor(relPath: string): number | null {
  const snap = vaultLinkIndex.getSnapshot();
  if (snap.files.length === 0 || snap.progress.running || snap.fromCache) return null;
  return vaultLinkIndex.backlinks(relPath).length;
}
