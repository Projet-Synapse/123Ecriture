// ✒️ 123ECRITURE — lib/graph/pathSuggestions.ts — suggestions de chemins pour les groupes `path:`
//////////////////////////////////////////////////////////////////////////////
//
// Quand la requête d'un groupe se termine par `path:` (choisi dans les
// options de recherche ou tapé), GraphGroupsEditor propose les DOSSIERS du
// coffre : filtrés au fil de la frappe (sans accents ni casse), triés par
// nombre de notes puis profondeur, avec le nombre de notes. Choisir une
// suggestion écrit `path:"…"` (guillemets si besoin) et applique le groupe.
// Fonctions PURES, testées dans pathSuggestions.test.ts.
//
// SOMMAIRE :
//   1. Dossiers du coffre et nombre de notes
//   2. Opérateur `path:` en cours de saisie
//   3. Filtre, tri et insertion
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Dossiers du coffre et nombre de notes ///////////////////////////

export type FolderSuggestion = { path: string; count: number; depth: number };

// Chaque dossier compte les notes qu'il contient, sous-dossiers compris.
export function collectFolders(relPaths: Iterable<string>): FolderSuggestion[] {
  const counts = new Map<string, number>();
  for (const relPath of relPaths) {
    const parts = relPath.split('/');
    parts.pop();
    for (let i = 1; i <= parts.length; i++) {
      const folder = parts.slice(0, i).join('/');
      counts.set(folder, (counts.get(folder) ?? 0) + 1);
    }
  }
  return [...counts].map(([path, count]) => ({ path, count, depth: path.split('/').length }));
}

//////// 2. Opérateur `path:` en cours de saisie //////////////////////////////

// `path:` en FIN de requête, éventuellement suivi d'un début de chemin
// (`path:Perso` ou `path:"Lieux & `). Renvoie la position du jeton et le
// texte déjà tapé, ou null si on n'est pas dans un `path:`.
export function pathQueryAt(query: string): { start: number; partial: string } | null {
  const m = /(^|\s)(-?path:)(?:"([^"]*)|([^\s"]*))$/i.exec(query);
  if (!m) return null;
  return { start: m.index + m[1].length, partial: m[3] ?? m[4] ?? '' };
}

//////// 3. Filtre, tri et insertion ////////////////////////////////////////

export function foldText(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export const PATH_SUGGESTIONS_SHOWN = 8;

export function suggestPaths(folders: readonly FolderSuggestion[], partial: string, limit = PATH_SUGGESTIONS_SHOWN): FolderSuggestion[] {
  const needle = foldText(partial.trim());
  return folders
    .filter((f) => !needle || foldText(f.path).includes(needle))
    .sort((a, b) => b.count - a.count || a.depth - b.depth || a.path.localeCompare(b.path, 'fr'))
    .slice(0, limit);
}

// Remplace le `path:…` en cours par le chemin choisi ; guillemets si le
// chemin contient une espace, un guillemet ou une parenthèse.
export function applyPathSuggestion(query: string, folder: string): string {
  const at = pathQueryAt(query);
  const value = /[\s"()]/.test(folder) ? `"${folder.replace(/"/g, '')}"` : folder;
  if (!at) return `${query.replace(/\s+$/, '')}${query.trim() ? ' ' : ''}path:${value}`;
  const op = /^-/.test(query.slice(at.start)) ? '-path:' : 'path:';
  return `${query.slice(0, at.start)}${op}${value}`;
}
