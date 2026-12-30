import { findAllFolded, foldForSearch } from '../search/vaultSearch';

// ✒️ 123ECRITURE — lib/notes/searchResults.ts — affichage et ouverture d'un résultat de recherche
//////////////////////////////////////////////////////////////////////////////
//
// Logique partagée autour d'un `SearchResult` (voir
// apps/desktop/electron/search.ts) : icône/libellé d'affichage, « ce
// résultat est-il cliquable ? », clé de rendu stable, découpage des
// extraits à surligner et aiguillage vers le bon handler d'ouverture.
// Utilisé par SearchDialog.tsx (recherche de l'explorateur, bouton 🔍) ET
// CommandPalette.tsx (Ctrl/Cmd+K) — regroupé ici pour que les deux UI
// restent visuellement et comportementalement identiques sans dupliquer
// cette logique.
//
// Invariants du fichier :
//   • Seuls markdown/canvas/graphique/excalidraw/code (ouverts dans Notes)
//     et tâche/évènement (ouverts dans Tâches/Calendrier) sont ouvrables —
//     dossiers et pièces jointes n'ont pas d'éditeur dédié, la ligne reste
//     donc informative plutôt que de prétendre à un clic qui ne ferait
//     rien (règle CLAUDE.md : un bouton doit faire ce qu'il annonce).
//   • splitMatchSegments marque TOUTES les occurrences, insensibles à la
//     casse ; une requête vide/absente produit un seul segment non marqué
//     (rien à surligner, état initial d'une recherche pas encore tapée).
//   • searchResultKey retombe sur l'identifiant propre au kind quand
//     `relPath` est vide (tâche/évènement) : clé de rendu toujours
//     définie.
//
// SOMMAIRE :
//   1. Affichage — icônes, libellés, ouvrabilité, clé de rendu
//   2. Handlers d'ouverture — SearchResultOpenHandlers
//   3. Surlignage — MatchSegment, splitMatchSegments
//   4. Aiguillage — openSearchResult
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Affichage — icônes, libellés, ouvrabilité, clé de rendu //////////

// Icône par type de résultat — ✅/📅 pour tâche/évènement, cohérent avec les
// icônes de section (voir navigation.ts, SECTIONS).
export const SEARCH_RESULT_ICON: Record<SearchResultKind, string> = {
  markdown: '📝',
  canvas: '🎨',
  chart: '📊',
  excalidraw: '🖍️',
  code: '💻',
  model: '🧊',
  folder: '📁',
  attachment: '📎',
  task: '✅',
  'calendar-event': '📅',
};

export const SEARCH_MATCH_LABEL: Record<SearchMatchType, string> = {
  title: 'titre',
  content: 'contenu',
  tag: 'mot-clé',
  property: 'propriété',
};

// Seuls markdown/canvas/graphique/excalidraw (ouverts dans Notes),
// tâche et évènement (ouverts dans Tâches/Calendrier) ont un vrai
// "endroit" où s'ouvrir — dossiers et pièces jointes n'ont pas d'éditeur
// dédié aujourd'hui, la ligne reste donc informative plutôt que de
// prétendre à un clic qui ne ferait rien (règle CLAUDE.md : un bouton doit
// faire ce qu'il annonce).
export function isSearchResultOpenable(kind: SearchResultKind): boolean {
  return (
    kind === 'markdown' ||
    kind === 'canvas' ||
    kind === 'chart' ||
    kind === 'excalidraw' ||
    kind === 'code' ||
    kind === 'task' ||
    kind === 'calendar-event'
  );
}

// Clé de rendu stable — `relPath` seul ne suffit plus (vide pour
// tâche/évènement, voir SearchResult), on retombe alors sur l'identifiant
// propre au kind.
export function searchResultKey(result: SearchResult): string {
  return `${result.kind}:${result.relPath || result.taskId || result.eventId || result.name}`;
}

//////// 2. Handlers d'ouverture — SearchResultOpenHandlers //////////////////

// Ce qu'un appelant doit savoir faire pour ouvrir chaque famille de
// résultat — une note s'ouvre "sur place" (voir openNoteByRelPath dans
// NotesScreen.tsx), une tâche/un évènement basculent sur un AUTRE écran ET
// révèlent l'élément trouvé (voir App.tsx, `requestOpenTask`/
// `requestOpenCalendarDate`, généralisation de `pendingOpenRelPath`).
export type SearchResultOpenHandlers = {
  openNote: (relPath: string, offset?: number) => void;
  openTask: (taskListId: string, taskId: string) => void;
  openCalendarEvent: (date: string) => void;
};

//////// 3. Surlignage — MatchSegment, splitMatchSegments ////////////////////

// Segment de texte avec drapeau "c'est ici que la requête matche" —
// consommé par SearchDialog.tsx/CommandPalette.tsx pour surligner les
// correspondances dans le titre et l'extrait (Text RN imbriqués : le
// composant applique le style, ce helper reste pur).
export type MatchSegment = { text: string; isMatch: boolean };

// Découpe `text` en segments en marquant TOUTES les occurrences (insensible
// à la casse) de `query`. Requête vide/absente → un seul segment non
// marqué (le rendu n'a alors rien à surligner, état initial d'une
// recherche pas encore tapée).
export function splitMatchSegments(
  text: string,
  query: string | string[],
  options?: { caseSensitive?: boolean },
): MatchSegment[] {
  const needles = (Array.isArray(query) ? query : [query]).map((n) => n.trim()).filter(Boolean);
  if (needles.length === 0) return [{ text, isMatch: false }];

  // Même comparaison « repliée » que la recherche (casse, accents, NFC/NFD
  // ignorés — lib/search/vaultSearch.ts), positions dans le texte ORIGINAL.
  const matches = needles
    .flatMap((needle) => findAllFolded(text, foldForSearch(needle, options), options))
    .sort((a, b) => a.index - b.index || b.length - a.length);
  // Fusionne les chevauchements (plusieurs termes qui se recouvrent).
  const merged: { index: number; length: number }[] = [];
  for (const m of matches) {
    const last = merged[merged.length - 1];
    if (last && m.index < last.index + last.length) {
      last.length = Math.max(last.length, m.index + m.length - last.index);
    } else {
      merged.push({ ...m });
    }
  }
  const segments: MatchSegment[] = [];
  let cursor = 0;
  for (const { index, length } of merged) {
    if (index > cursor) segments.push({ text: text.slice(cursor, index), isMatch: false });
    segments.push({ text: text.slice(index, index + length), isMatch: true });
    cursor = index + length;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), isMatch: false });
  return segments;
}

//////// 4. Aiguillage — openSearchResult ////////////////////////////////////

// Aiguille un résultat cliqué vers le bon handler — le seul point commun
// entre SearchDialog.tsx (déjà sur l'écran Notes, ouvre directement) et
// CommandPalette.tsx (n'importe quel écran, passe par les callbacks
// App.tsx) : les DEUX finissent par appeler ceci avec des `handlers`
// adaptés à leur contexte. Dossier/pièce jointe : aucun handler à
// appeler, cohérent avec `isSearchResultOpenable` ci-dessus.
export function openSearchResult(result: SearchResult, handlers: SearchResultOpenHandlers): void {
  switch (result.kind) {
    case 'markdown':
    case 'canvas':
    case 'chart':
    case 'excalidraw':
    case 'code':
    case 'model':
      handlers.openNote(result.relPath, result.offset);
      return;
    case 'task':
      if (result.taskListId && result.taskId) handlers.openTask(result.taskListId, result.taskId);
      return;
    case 'calendar-event':
      if (result.eventDate) handlers.openCalendarEvent(result.eventDate);
      return;
    case 'folder':
    case 'attachment':
      return;
  }
}
