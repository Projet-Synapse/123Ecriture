// ✒️ 123ECRITURE — lib/search/useNameIndex.ts — index des noms pour la recherche par lettres
//////////////////////////////////////////////////////////////////////////////
//
// Construit (et tient à jour) l'index en mémoire de lib/search/nameSearch.ts :
//   • fichiers et dossiers : tirés de l'arborescence DÉJÀ chargée par l'écran
//     (aucun accès disque, toujours à jour après un renommage/une création) ;
//   • pièces jointes (desktop, web) : `window.search.listFiles()`, un simple
//     parcours de dossiers, une seule fois à l'ouverture de la recherche ;
//   • tâches et évènements : leurs titres, une seule fois à l'ouverture.
// Ne lit JAMAIS le contenu d'une note.
//
//////////////////////////////////////////////////////////////////////////////

import { useEffect, useMemo, useState } from 'react';

import { buildNameIndex, nameEntriesFromTree, type NameEntry, type NameIndex } from './nameSearch';

// Entrées hors arborescence : pièces jointes (absentes de listTree), tâches,
// évènements. Chaque source est facultative et ses échecs sont ignorés : la
// recherche par noms marche toujours avec la seule arborescence.
export async function loadExtraNameEntries(options?: { attachments?: boolean }): Promise<NameEntry[]> {
  const win = typeof window !== 'undefined' ? window : undefined;
  const out: NameEntry[] = [];
  const [files, tasks, events] = await Promise.all([
    options?.attachments !== false && win?.search?.listFiles ? win.search.listFiles().catch(() => [] as SearchFileEntry[]) : Promise.resolve([] as SearchFileEntry[]),
    win?.tasks?.list ? win.tasks.list().catch(() => [] as Task[]) : Promise.resolve([] as Task[]),
    win?.calendar?.listEvents ? win.calendar.listEvents().catch(() => [] as CalendarEvent[]) : Promise.resolve([] as CalendarEvent[]),
  ]);
  for (const file of files) {
    // Seules les pièces jointes manquent à l'arborescence (notes, dossiers et
    // fichiers de code y sont déjà, avec leur vrai type). Le recoupement avec
    // l'arborescence (fichier de code vu comme pièce jointe) se fait dans
    // useNameIndex.
    if (file.kind === 'attachment') {
      out.push({ relPath: file.relPath, name: file.name, fileName: file.fileName, kind: 'attachment' });
    }
  }
  for (const task of tasks) {
    if (task.text) out.push({ relPath: '', name: task.text, fileName: '', kind: 'task', taskId: task.id, taskListId: task.listId });
  }
  for (const event of events) {
    if (event.title) out.push({ relPath: '', name: event.title, fileName: '', kind: 'calendar-event', eventId: event.id, eventDate: event.date });
  }
  return out;
}

export function useNameIndex(tree: readonly VaultTreeNode[] | null, options?: { attachments?: boolean }): NameIndex {
  const withAttachments = options?.attachments !== false;
  const treeEntries = useMemo(() => (tree ? nameEntriesFromTree(tree) : []), [tree]);
  const [extras, setExtras] = useState<NameEntry[]>([]);

  // Une fois à l'ouverture (le composant est monté à l'ouverture de la
  // recherche) : pièces jointes + tâches + évènements.
  useEffect(() => {
    let cancelled = false;
    void loadExtraNameEntries({ attachments: withAttachments }).then((entries) => {
      if (!cancelled) setExtras(entries);
    });
    return () => {
      cancelled = true;
    };
  }, [withAttachments]);

  // Deux index séparés puis concaténés : quand les pièces jointes/tâches
  // arrivent (après l'ouverture), on n'a PAS à ré-indexer tout l'arbre
  // (10 000 entrées ≈ 80 ms de calcul d'un seul tenant).
  const treeIndex = useMemo(() => buildNameIndex(treeEntries), [treeEntries]);
  const extraIndex = useMemo(() => {
    const known = new Set(treeEntries.map((e) => e.relPath));
    return buildNameIndex(extras.filter((e) => e.kind !== 'attachment' || !known.has(e.relPath)));
  }, [treeEntries, extras]);
  return useMemo(() => ({ items: [...treeIndex.items, ...extraIndex.items] }), [treeIndex, extraIndex]);
}

// Valeur retardée de `delayMs` : une frappe de plus remet le compte à zéro.
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}
