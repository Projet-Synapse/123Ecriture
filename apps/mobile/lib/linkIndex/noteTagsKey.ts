// ✒️ 123ECRITURE — lib/linkIndex/noteTagsKey.ts — clé des tags d'une note de l'index (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Clé des tags d'UNE note (chaîne : comparée par valeur). Sert aux écrans
// qui n'ont besoin que des tags de la note ouverte (guide de l'Assistant
// dans NotesScreen) : ils ne se redessinent plus à chaque publication de
// l'index (jusqu'à 4 fois par seconde pendant une indexation, par exemple
// après la première synchro), seulement quand CES tags changent.
//
//////////////////////////////////////////////////////////////////////////////

import type { LinkIndexSnapshot } from './vaultLinkIndex';

export const NOTE_TAGS_SEPARATOR = '\u0000';
export function noteTagsKey(snapshot: LinkIndexSnapshot, relPath: string | null | undefined): string {
  if (!relPath) return '';
  const tags = snapshot.entries.get(relPath)?.tags;
  return tags && tags.length > 0 ? tags.join(NOTE_TAGS_SEPARATOR) : '';
}
