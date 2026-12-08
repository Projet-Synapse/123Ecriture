// ✒️ 123ECRITURE — lib/graph/graphLinkTypes.ts — types de relation des liens
//////////////////////////////////////////////////////////////////////////////
//
// Un lien a un TYPE : le nom de la propriété du frontmatter qui le porte
// (`parent: [[X]]` → « parent », `ami: [[Y]]` → « ami ») ou « texte » pour
// un lien écrit dans le corps de la note. La vue graphique permet de masquer
// des types (cases à cocher) : un lien n'est caché que si TOUS ses types le
// sont (deux notes reliées à la fois par `parent` et dans le texte restent
// reliées tant que l'un des deux est visible).
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN), testé dans graphLinkTypes.test.ts.
//   • Types comparés en minuscules ; l'arête est non orientée (même clé pour
//     A→B et B→A), comme dans le modèle du graphe.
//   • Un lien dont on ne connaît aucun type (note pas encore analysée) reste
//     visible.
//
//////////////////////////////////////////////////////////////////////////////

import { parseFrontmatter } from '../properties/frontmatter';
import { extractWikiLinks } from './linkIndex';

export const TEXT_LINK_TYPE = 'texte';

export type TypedLink = { target: string; type: string };

function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  return [];
}

export function typedLinks(content: string): TypedLink[] {
  const out: TypedLink[] = [];
  let body = content;
  try {
    const parsed = parseFrontmatter(content);
    body = parsed.body;
    for (const [key, value] of Object.entries(parsed.data ?? {})) {
      const type = key.trim().toLowerCase();
      if (!type) continue;
      for (const text of stringsOf(value)) {
        for (const target of extractWikiLinks(text)) out.push({ target, type });
      }
    }
  } catch {
    // frontmatter illisible : tout est du texte
  }
  for (const target of extractWikiLinks(body)) out.push({ target, type: TEXT_LINK_TYPE });
  return out;
}

export function pairKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

// Ajoute les types des liens d'UNE note à la table (arête → types) et aux
// effectifs par type. `resolve` : cible `[[...]]` → note (ou null).
export function addTypedLinks(
  table: Map<string, Set<string>>,
  counts: Map<string, number>,
  source: string,
  links: readonly TypedLink[],
  resolve: (raw: string) => string | null,
): void {
  const seen = new Set<string>();
  for (const link of links) {
    const target = resolve(link.target);
    if (!target || target === source) continue;
    const key = pairKey(source, target);
    const types = table.get(key) ?? new Set<string>();
    types.add(link.type);
    table.set(key, types);
    const once = `${key}\u0000${link.type}`;
    if (!seen.has(once)) {
      seen.add(once);
      counts.set(link.type, (counts.get(link.type) ?? 0) + 1);
    }
  }
}

export function isEdgeVisible(types: ReadonlySet<string> | undefined, hidden: ReadonlySet<string>): boolean {
  if (hidden.size === 0 || !types || types.size === 0) return true;
  for (const t of types) if (!hidden.has(t)) return true;
  return false;
}

export function normalizeHiddenLinkTypes(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = [...new Set(raw.filter((v): v is string => typeof v === 'string').map((v) => v.trim().toLowerCase()).filter(Boolean))].slice(0, 100);
  return out.length ? out : undefined;
}
