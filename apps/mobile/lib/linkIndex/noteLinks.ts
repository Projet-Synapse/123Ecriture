// ✒️ 123ECRITURE — lib/linkIndex/noteLinks.ts — ce que l'index retient d'UNE note
//////////////////////////////////////////////////////////////////////////////
//
// Analyse le contenu d'une note pour l'index des liens internes
// (vaultLinkIndex.ts) : liens sortants typés, pièces jointes intégrées,
// tags, propriétés du frontmatter, image de couverture, taille.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN), testé dans noteLinks.test.ts.
//   • Même lecture que la vue graphique : `[[x]]`, `[[x|alias]]`,
//     `[[x#titre]]`, `![[x]]` (un embed est aussi un lien, comme avant) via
//     extractWikiLinks/typedLinks ; en plus, les liens Markdown INTERNES
//     `[texte](chemin.md)` / `[texte](<chemin avec espaces.md>)` (les
//     adresses avec un schéma — https:, mailto:… — et les ancres seules
//     `#titre` sont ignorées).
//   • Le contenu n'est jamais conservé (seulement l'ensemble de ses mots, sous
//     forme d'empreintes, voir lib/mentions/wordIndex.ts) ; les propriétés sont plafonnées
//     (MAX_PROPS_JSON) pour que le cache reste petit.
//
//////////////////////////////////////////////////////////////////////////////

import { extractNoteFacets } from '../graph/graphFacets';
import { noteImageRef, type NoteImageRef } from '../graph/graphImages';
import { TEXT_LINK_TYPE, typedLinks } from '../graph/graphLinkTypes';
import { extractAttachmentTargets } from '../graph/localGraph';
import { encodeWordSet, wordHashes } from '../mentions/wordIndex';

export const MAX_PROPS_JSON = 4000;

export type IndexedLink = { target: string; type: string };

export type ParsedNote = {
  links: IndexedLink[];
  embeds: string[];
  tags: string[];
  // Propriétés : valeurs en texte (filtre) et données brutes (formes, image).
  props: Record<string, string[]>;
  data: Record<string, unknown>;
  // Clés venues du seul frontmatter (absentes des anciens caches : alors
  // toutes les clés de data comptent).
  fmKeys?: string[];
  image: NoteImageRef | null;
  size: number;
  // Ensemble des mots de la note (empreintes, base64) : pré-filtre des
  // mentions non liées (lib/mentions). Absent des anciens caches (la note
  // est alors relue une fois). Le texte lui-même n'est jamais gardé.
  words: string;
};

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

// Liens Markdown internes `[texte](cible)` (pas les images `![…](…)`).
export function extractMarkdownLinks(content: string): string[] {
  const out: string[] = [];
  for (const match of content.matchAll(/(^|[^!\\])\[[^\]\n]*\]\(([^)\n]+)\)/g)) {
    const inner = match[2].trim();
    let raw = inner.startsWith('<') ? inner.slice(1, Math.max(1, inner.indexOf('>'))) : inner.split(/\s+/)[0];
    if (!raw || raw.startsWith('#') || SCHEME.test(raw)) continue;
    const hash = raw.indexOf('#');
    if (hash > 0) raw = raw.slice(0, hash);
    try {
      raw = decodeURIComponent(raw);
    } catch {
      // adresse mal encodée : telle quelle
    }
    raw = raw.replace(/^\.\//, '').trim();
    if (raw) out.push(raw);
  }
  return out;
}

function capped(data: Record<string, unknown>): Record<string, unknown> {
  try {
    const json = JSON.stringify(data);
    if (json && json.length <= MAX_PROPS_JSON) return JSON.parse(json) as Record<string, unknown>;
  } catch {
    // valeurs non sérialisables : on les oublie
  }
  return {};
}

export function parseNote(content: string, isMarkdown = true): ParsedNote {
  if (!isMarkdown) return { links: [], embeds: [], tags: [], props: {}, data: {}, image: null, size: content.length, words: '' };
  const facets = extractNoteFacets(content, true);
  const links: IndexedLink[] = typedLinks(content);
  for (const target of extractMarkdownLinks(content)) links.push({ target, type: TEXT_LINK_TYPE });
  const data = capped(facets.data);
  return {
    links,
    embeds: extractAttachmentTargets(content),
    tags: facets.tags,
    props: Object.keys(data).length > 0 ? facets.props : {},
    data,
    ...(facets.frontmatterKeys && facets.frontmatterKeys.length > 0 && Object.keys(data).length > 0 ? { fmKeys: facets.frontmatterKeys } : {}),
    image: noteImageRef(facets.data, content),
    size: content.length,
    words: encodeWordSet(wordHashes(content)),
  };
}
