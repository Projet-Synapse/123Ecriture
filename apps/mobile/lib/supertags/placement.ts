// ✒️ 123ECRITURE — lib/supertags/placement.ts — rangement suggéré (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Un supertag peut avoir un DOSSIER CONSEILLÉ (« Monde/Personnages »),
// hérité par ses enfants. Une note qui porte ce supertag hors de ce
// dossier reçoit une SUGGESTION ; l'appli ne déplace jamais seule : c'est
// un clic sur « Déplacer », qui passe par le déplacement habituel (liens
// mis à jour comme pour un renommage).
// Une note déjà rangée dans le dossier conseillé d'UN de ses supertags
// (ou un sous-dossier) n'a pas de suggestion.
//
//////////////////////////////////////////////////////////////////////////////

import { findSupertag, supertagsForTags, type Supertag } from './supertags';

// Dossier conseillé d'un supertag, ou de son ancêtre le plus proche.
export function folderOf(supertags: readonly Supertag[], id: string): string | null {
  const seen = new Set<string>();
  let t = findSupertag(supertags, id);
  while (t && !seen.has(t.id)) {
    if (t.folder) return t.folder;
    seen.add(t.id);
    t = findSupertag(supertags, t.extends);
  }
  return null;
}

const inFolder = (relPath: string, folder: string) =>
  relPath.toLowerCase().startsWith(folder.toLowerCase() + '/');

export type PlacementSuggestion = { folder: string; tagName: string };

export function suggestedFolder(supertags: readonly Supertag[], tags: readonly string[], relPath: string): PlacementSuggestion | null {
  if (!relPath) return null;
  const folders: PlacementSuggestion[] = [];
  for (const t of supertagsForTags(supertags, [...tags])) {
    const folder = folderOf(supertags, t.id);
    if (!folder) continue;
    if (inFolder(relPath, folder)) return null;
    folders.push({ folder, tagName: t.name });
  }
  return folders[0] ?? null;
}
