import { buildWikilinkCandidates } from './wikilinkAutocomplete';
import type { ValueSuggestion } from '../properties/propertyValueSuggestions';

// ✒️ 123ECRITURE — lib/editor/wikilinkFieldSuggestions.ts — suggestions [[liens]] pour un champ texte simple
//////////////////////////////////////////////////////////////////////////////
//
// Même autocomplétion que l'éditeur de fichiers (buildWikilinkCandidates)
// et même liste que le frontmatter (ValueSuggestion + SuggestionList),
// pour les champs TextInput hors CodeMirror où l'on écrit des [[liens
// internes]] : nom d'une pièce de la cartographie, définition d'une
// occurrence…
//
//   • openWikilinkAt : `[[` ouvert AVANT le curseur (pas seulement en fin
//     de texte), non refermé, sans saut de ligne.
//   • applyWikilinkFieldPick : insère le nom choisi, garde l'alias déjà
//     tapé (`[[Rap|brouillon`), referme `]]` sauf si la fermeture existe
//     déjà juste après le curseur, et place le curseur après `]]`.
//
//////////////////////////////////////////////////////////////////////////////

export type OpenWikilink = { start: number; cursor: number; query: string };

export function openWikilinkAt(text: string, cursor: number): OpenWikilink | null {
  const pos = Math.max(0, Math.min(cursor, text.length));
  const before = text.slice(0, pos);
  const start = before.lastIndexOf('[[');
  if (start === -1) return null;
  const query = before.slice(start + 2);
  if (query.includes(']]') || query.includes('\n') || query.includes('[')) return null;
  return { start, cursor: pos, query };
}

export function wikilinkFieldSuggestions(text: string, cursor: number, noteNames: readonly string[], limit = 8): ValueSuggestion[] {
  const open = openWikilinkAt(text, cursor);
  if (!open) return [];
  return buildWikilinkCandidates([...noteNames], open.query)
    .slice(0, limit)
    .map((c) => ({ value: c.name, label: c.name, source: 'note' as const, count: 0 }));
}

export function applyWikilinkFieldPick(text: string, cursor: number, name: string): { text: string; cursor: number } | null {
  const open = openWikilinkAt(text, cursor);
  if (!open) return null;
  const pipe = open.query.indexOf('|');
  const alias = pipe === -1 ? '' : open.query.slice(pipe);
  const after = text.slice(open.cursor);
  const closed = after.startsWith(']]');
  const insert = `${name}${alias}${closed ? '' : ']]'}`;
  const next = `${text.slice(0, open.start + 2)}${insert}${after}`;
  return { text: next, cursor: open.start + 2 + insert.length + (closed ? 2 : 0) };
}
