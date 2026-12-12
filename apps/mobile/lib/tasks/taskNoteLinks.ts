// ✒️ 123ECRITURE — lib/tasks/taskNoteLinks.ts — association listes de tâches ↔ notes du coffre
//////////////////////////////////////////////////////////////////////////////
//
// Module PUR (aucun accès fichier, aucun React) partagé par les trois ponts
// de tâches (Electron, natif Android, web) et par l'interface.
//
// MODÈLE : une LISTE de tâches peut porter `linkedNotes`, un tableau de
// chemins de notes du coffre (relPath, séparateurs « / »). Le champ vit dans
// `.123ecriture/tasklists.json` — déjà synchronisé et déjà fusionné
// structurellement (lib/sync/configMerge.ts) — donc AUCUN nouveau fichier ni
// nouveau schéma Supabase. La note, elle, n'est JAMAIS modifiée.
//
// Pourquoi la liste plutôt que la tâche : la liste est le « projet » (une
// liste = les tâches d'un personnage, d'un chapitre, d'un système du jeu…),
// une tâche déplacée vers une autre liste change naturellement d'association,
// et une seule valeur à réécrire suit un renommage au lieu de N tâches.
//
// Robustesse : le chemin est comparé sans tenir compte de la casse ni de la
// forme Unicode (même règle que lib/notes/linkRewrite.ts). Une note supprimée
// laisse l'association ORPHELINE mais conservée (restaurer la note depuis la
// corbeille au même chemin la réactive).
//
// SOMMAIRE :
//   1. Chemins et nettoyage
//   2. Lecture : listes d'une note, orphelines
//   3. Écriture : associer, dissocier, suivre un renommage / déplacement
//   4. Résumé pour l'aperçu de l'éditeur et suggestions de notes
//
//////////////////////////////////////////////////////////////////////////////

type LinkableList = { id: string; name: string; isFolder?: boolean; linkedNotes?: string[] };

//////// 1. Chemins et nettoyage ////////////////////////////////////////////

export function normalizeNotePath(relPath: string): string {
  return relPath
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .normalize('NFC');
}

export function notePathKey(relPath: string): string {
  return normalizeNotePath(relPath).toLowerCase();
}

// Tableau tolérant (fichier édité à la main, ancienne version, autre
// appareil) : ne garde que des chaînes non vides, sans doublon.
export function sanitizeLinkedNotes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const path = normalizeNotePath(entry);
    const key = path.toLowerCase();
    if (!path || seen.has(key)) continue;
    seen.add(key);
    out.push(path);
  }
  return out;
}

//////// 2. Lecture ///////////////////////////////////////////////////////////

export function linkedNotesOf(list: Pick<LinkableList, 'linkedNotes'>): string[] {
  return sanitizeLinkedNotes(list.linkedNotes);
}

export function isListLinkedToNote(list: LinkableList, relPath: string): boolean {
  if (list.isFolder) return false;
  const key = notePathKey(relPath);
  return linkedNotesOf(list).some((path) => path.toLowerCase() === key);
}

export function listsLinkedToNote<T extends LinkableList>(lists: readonly T[], relPath: string): T[] {
  return lists.filter((list) => isListLinkedToNote(list, relPath));
}

// Chemins associés qui n'existent plus dans le coffre (note supprimée ou
// déplacée hors de l'app) — conservés, juste signalés.
export function orphanLinkedNotes(list: LinkableList, existingRelPaths: Iterable<string>): string[] {
  const existing = new Set<string>();
  for (const path of existingRelPaths) existing.add(notePathKey(path));
  return linkedNotesOf(list).filter((path) => !existing.has(path.toLowerCase()));
}

//////// 3. Écriture ///////////////////////////////////////////////////////////

// Remplace les notes associées d'une liste. Tableau vide = clé SUPPRIMÉE
// (le fichier ne garde pas de `linkedNotes: []` inutile).
export function withLinkedNotes<T extends LinkableList>(list: T, paths: readonly string[]): T {
  const clean = sanitizeLinkedNotes(paths);
  const { linkedNotes: previous, ...rest } = list;
  void previous;
  return (clean.length > 0 ? { ...rest, linkedNotes: clean } : rest) as T;
}

export function addNoteLink(paths: readonly string[], relPath: string): string[] {
  return sanitizeLinkedNotes([...paths, relPath]);
}

export function removeNoteLink(paths: readonly string[], relPath: string): string[] {
  const key = notePathKey(relPath);
  return sanitizeLinkedNotes(paths).filter((path) => path.toLowerCase() !== key);
}

// Renommage / déplacement d'une note OU d'un dossier : tout chemin égal à
// `from`, ou situé dessous (`from/…`), est réécrit vers `to`. Aucune
// association hors de ce périmètre n'est touchée ; `changed` = false permet
// à l'appelant de ne RIEN écrire (pas de faux « modifié » pour la synchro).
export function remapLinkedNotes<T extends LinkableList>(
  lists: readonly T[],
  from: string,
  to: string,
): { lists: T[]; changed: boolean } {
  const fromPath = normalizeNotePath(from);
  const toPath = normalizeNotePath(to);
  const fromKey = fromPath.toLowerCase();
  if (!fromPath || !toPath || fromKey === toPath.toLowerCase()) return { lists: [...lists], changed: false };
  let changed = false;
  const next = lists.map((list) => {
    const current = linkedNotesOf(list);
    if (current.length === 0) return list;
    let touched = false;
    const mapped = current.map((path) => {
      const key = path.toLowerCase();
      if (key === fromKey) {
        touched = true;
        return toPath;
      }
      if (key.startsWith(`${fromKey}/`)) {
        touched = true;
        return `${toPath}${path.slice(fromPath.length)}`;
      }
      return path;
    });
    if (!touched) return list;
    changed = true;
    return withLinkedNotes(list, mapped);
  });
  return { lists: next, changed };
}

//////// 4. Résumé et suggestions ///////////////////////////////////////////

type SummaryTask = { id: string; listId: string; done: boolean };

export type NoteTasksEntry<L extends LinkableList, T extends SummaryTask> = {
  list: L;
  tasks: T[];
  remaining: number;
};

// Pour l'aperçu de l'éditeur : listes associées à la note, leurs tâches et
// le nombre total de tâches restantes (badge de l'icône ☑).
export function summarizeNoteTasks<L extends LinkableList, T extends SummaryTask>(
  lists: readonly L[],
  tasks: readonly T[],
  relPath: string,
): { entries: NoteTasksEntry<L, T>[]; remaining: number } {
  const entries = listsLinkedToNote(lists, relPath).map((list) => {
    const own = tasks.filter((task) => task.listId === list.id);
    return { list, tasks: own, remaining: own.filter((task) => !task.done).length };
  });
  return { entries, remaining: entries.reduce((sum, entry) => sum + entry.remaining, 0) };
}

function foldText(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

// Suggestions du sélecteur de notes : sans saisie, les plus récentes ; avec
// saisie, nom d'abord puis chemin (accents et casse ignorés). Les notes déjà
// associées sont exclues.
export function suggestNotes<N extends { relPath: string; name: string; modifiedAt?: number }>(
  notes: readonly N[],
  query: string,
  exclude: readonly string[] = [],
  limit = 8,
): N[] {
  const excluded = new Set(exclude.map(notePathKey));
  const pool = notes.filter((note) => !excluded.has(notePathKey(note.relPath)));
  const q = foldText(query.trim());
  if (!q) return [...pool].sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0)).slice(0, limit);
  const scored: { note: N; score: number }[] = [];
  for (const note of pool) {
    const name = foldText(note.name);
    const path = foldText(note.relPath);
    let score = -1;
    if (name === q) score = 0;
    else if (name.startsWith(q)) score = 1;
    else if (name.includes(q)) score = 2;
    else if (path.includes(q)) score = 3;
    if (score >= 0) scored.push({ note, score });
  }
  scored.sort((a, b) => a.score - b.score || a.note.name.localeCompare(b.note.name, 'fr'));
  return scored.slice(0, limit).map((entry) => entry.note);
}
