// ✒️ 123ECRITURE — lib/occurrences/occurrenceDictionary.ts — tri, recherche et saisie du dictionnaire d'occurrences
//////////////////////////////////////////////////////////////////////////////
//
// Logique PURE de la section « Occurrences » de la barre latérale
// (components/OccurrencesPanel.tsx) : tri alphabétique français, recherche
// (nom, mots-clés, définition), découpage de la saisie des mots-clés et
// suggestions de notes à lier. Testé dans occurrenceDictionary.test.ts.
//
//////////////////////////////////////////////////////////////////////////////

import { effectiveKeywords, type OccurrenceRecord } from './occurrenceModel';

const collator = typeof Intl !== 'undefined' ? new Intl.Collator('fr', { sensitivity: 'base', numeric: true }) : null;
const compare = (a: string, b: string) => (collator ? collator.compare(a, b) : a.localeCompare(b));

// Recherche tolérante : sans casse NI accents (on cherche une entrée, on ne
// reconnaît pas un texte — la règle « accents exacts » ne vaut que dans
// les notes).
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function sortOccurrenceEntries<T extends Pick<OccurrenceRecord, 'word'>>(entries: readonly T[]): T[] {
  return entries.slice().sort((a, b) => compare(a.word, b.word));
}

export function filterOccurrenceEntries<T extends OccurrenceRecord>(entries: readonly T[], query: string): T[] {
  const q = fold(query.trim());
  if (!q) return sortOccurrenceEntries(entries);
  const scored = entries
    .map((e) => {
      const name = fold(e.word);
      const keywords = effectiveKeywords(e).map(fold);
      let score = -1;
      if (name.startsWith(q)) score = 0;
      else if (keywords.some((k) => k.startsWith(q))) score = 1;
      else if (name.includes(q) || keywords.some((k) => k.includes(q))) score = 2;
      else if (fold(e.description).includes(q)) score = 3;
      return { e, score };
    })
    .filter((x) => x.score >= 0);
  scored.sort((a, b) => a.score - b.score || compare(a.e.word, b.e.word));
  return scored.map((x) => x.e);
}

// « Enchanteresse, la Dame du Lac ; Viviane » → trois mots-clés.
export function splitKeywordInput(text: string): string[] {
  return text
    .split(/[,;\n]/)
    .map((k) => k.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

// Notes proposées pour le lien (nom de fichier ou chemin contenant la saisie).
export function suggestNotePaths(paths: readonly string[], query: string, limit = 6): string[] {
  const q = fold(query.trim());
  if (!q) return [];
  const out: { p: string; score: number }[] = [];
  for (const p of paths) {
    const name = fold(p.slice(p.lastIndexOf('/') + 1).replace(/\.[^.]+$/, ''));
    const full = fold(p);
    const score = name.startsWith(q) ? 0 : name.includes(q) ? 1 : full.includes(q) ? 2 : -1;
    if (score >= 0) out.push({ p, score });
  }
  out.sort((a, b) => a.score - b.score || compare(a.p, b.p));
  return out.slice(0, limit).map((x) => x.p);
}

// Palette proposée pour la couleur d'une entrée.
export const OCCURRENCE_COLORS = ['#e11d48', '#f97316', '#eab308', '#16a34a', '#0891b2', '#4f46e5', '#9333ea', '#6b7280'];
