// ✒️ 123ECRITURE — lib/mentions/mentionTargets.ts — ce qu'on cherche pour une occurrence ou une note
//////////////////////////////////////////////////////////////////////////////
//
// Transforme une occurrence (nom + mots-clés) ou une note (titre + alias du
// frontmatter) en requête de mentions (mentionFinder.ts), et choisit ce
// qu'on écrit dans `[[…]]` pour lier une note.
//
// Invariants du fichier :
//   • Module PUR, testé dans mentionTargets.test.ts.
//   • Un titre qui contient `[ ] | # ^` ne peut pas s'écrire dans un lien
//     `[[…]]` : la note n'a alors pas de requête (null), jamais un lien cassé.
//   • Cible `[[…]]` : le NOM de la note, ou son CHEMIN sans extension quand
//     un homonyme existe (même règle de résolution que le clic sur un lien).
//
//////////////////////////////////////////////////////////////////////////////

import { effectiveKeywords, type OccurrenceRecord } from '../occurrences/occurrenceModel';
import type { MentionQuery } from './mentionFinder';

export function occurrenceQuery(record: OccurrenceRecord): MentionQuery {
  return { id: record.id, name: record.word, keywords: effectiveKeywords(record), linkedName: record.word };
}

const UNLINKABLE = /[[\]|#^]/;

export function noteBaseName(relPath: string): string {
  const file = relPath.slice(relPath.lastIndexOf('/') + 1);
  return file.replace(/\.(md|mdx|markdown)$/i, '');
}

// Alias du frontmatter (propriété `aliases` / `alias` : liste ou texte à
// virgules), dédoublonnés, sans le titre lui-même.
export function noteAliases(data: Record<string, unknown> | undefined, title: string): string[] {
  if (!data) return [];
  const out: string[] = [];
  const seen = new Set([title.normalize('NFC').toLowerCase()]);
  for (const [key, value] of Object.entries(data)) {
    const k = key.toLowerCase();
    if (k !== 'aliases' && k !== 'alias') continue;
    const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
    for (const item of items) {
      if (typeof item !== 'string') continue;
      const alias = item.replace(/\s+/g, ' ').trim().normalize('NFC');
      const id = alias.toLowerCase();
      if (!alias || seen.has(id) || UNLINKABLE.test(alias)) continue;
      seen.add(id);
      out.push(alias);
    }
  }
  return out;
}

export function noteQuery(relPath: string, data?: Record<string, unknown>): (MentionQuery & { title: string }) | null {
  const title = noteBaseName(relPath).normalize('NFC').trim();
  if (title.length < 2 || UNLINKABLE.test(title)) return null;
  return { id: relPath, name: title, title, keywords: [title, ...noteAliases(data, title)], excludePath: relPath };
}

// Ce qu'on écrit dans [[…]] pour viser cette note.
export function noteLinkTarget(relPath: string, markdownPaths: readonly string[]): string {
  const title = noteBaseName(relPath);
  const key = title.normalize('NFC').toLowerCase();
  const homonym = markdownPaths.some((p) => p !== relPath && noteBaseName(p).normalize('NFC').toLowerCase() === key);
  return homonym ? relPath.replace(/\.(md|mdx|markdown)$/i, '') : title;
}
