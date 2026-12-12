// ✒️ 123ECRITURE — lib/graph/graphFacets.ts — tags et propriétés des notes, filtre du graphe
//////////////////////////////////////////////////////////////////////////////
//
// Le filtre « tags et propriétés » de la vue graphique : ce que chaque note
// porte (tags du frontmatter et du texte, propriétés et leurs valeurs), la
// liste de ce qui existe dans le coffre (pour proposer des choix au lieu de
// faire taper une requête), et l'évaluation du filtre.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN), testé dans graphFacets.test.ts.
//   • Les facettes d'une note sont extraites UNE fois, à la lecture de la
//     note (GraphView, pendant le chargement progressif) ; évaluer le filtre
//     ne relit ni ne ré-analyse rien : O(notes × critères), sans gel même en
//     tapant (même discipline que les groupes, PR « gel du nom de groupe »).
//   • Comparaisons insensibles à la casse et aux espaces autour ; un tag
//     choisi reconnaît aussi ses sous-tags (`#projet` ⊃ `#projet/roman`),
//     comme la recherche `tag:` d'Obsidian.
//   • Sémantique : tags (au moins un, ou tous) ET chaque critère de
//     propriété ; dans un critère, plusieurs valeurs = l'une OU l'autre ;
//     aucune valeur cochée = la propriété est simplement présente.
//   • Filtre actif + note non lue (au-delà de la limite de lecture, illisible,
//     pas encore lue) : la note est masquée — on ne sait pas qu'elle
//     correspond.
//
//////////////////////////////////////////////////////////////////////////////

import { parseFrontmatter } from '../properties/frontmatter';
import { mergeFieldData, parseDataBlock } from '../supertags/dataBlock';

//////// 1. Facettes d'une note ////////////////////////////////////////////

export type NoteFacets = {
  // Tags en minuscules, sans « # ».
  tags: string[];
  // Clé de propriété (telle qu'écrite) → valeurs en texte (listes aplaties).
  props: Record<string, string[]>;
  // Propriétés brutes (réutilisées par d'autres réglages : forme…).
  data: Record<string, unknown>;
  // Clés lues SEULEMENT dans le frontmatter (pas dans la fiche) : valeurs
  // encore à migrer vers la fiche (compte « Analyser N notes »).
  frontmatterKeys?: string[];
};

const TAG_KEYS = new Set(['tags', 'tag']);
// Tags du texte : comme la recherche (lib/search/vaultSearch.ts) mais avec
// les sous-tags (`#projet/roman`) ; un « / » final est retiré.
const BODY_TAG = /(^|\s)#([\p{L}\p{N}_\-/]+)/gu;

function fold(value: string): string {
  return value.trim().toLowerCase();
}

function cleanTag(raw: string): string {
  return fold(raw.replace(/^#/, ''));
}

function valuesOf(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.flatMap((v) => valuesOf(v));
  if (typeof value === 'string') return value.trim() ? [value.trim()] : [];
  if (typeof value === 'number' || typeof value === 'boolean') return [String(value)];
  if (value instanceof Date) return [value.toISOString().slice(0, 10)];
  return [];
}

export function extractNoteFacets(content: string, isMarkdown = true): NoteFacets {
  if (!isMarkdown) return { tags: [], props: {}, data: {} };
  let data: Record<string, unknown> = {};
  let body = content;
  try {
    const parsed = parseFrontmatter(content);
    data = parsed.data ?? {};
    body = parsed.body;
  } catch {
    // frontmatter illisible : seulement les tags du texte
  }
  // Bloc « fiche » des supertags (lib/supertags/dataBlock) : ses valeurs
  // priment sur le frontmatter, ses supertags comptent comme des tags.
  const fiche = parseDataBlock(body);
  let frontmatterKeys = Object.keys(data).filter((k) => !TAG_KEYS.has(k.toLowerCase()));
  if (fiche.raw) {
    const inFiche = new Set(Object.keys(fiche.data).map((k) => k.toLowerCase()));
    frontmatterKeys = frontmatterKeys.filter((k) => !inFiche.has(k.toLowerCase()));
    data = mergeFieldData(data, fiche.data);
    body = fiche.rest;
  }
  const tags = new Set<string>();
  const props: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(data)) {
    if (TAG_KEYS.has(key.toLowerCase())) {
      for (const tag of valuesOf(value).flatMap((v) => v.split(/[\s,]+/))) {
        const clean = cleanTag(tag);
        if (clean) tags.add(clean);
      }
      continue;
    }
    props[key] = valuesOf(value);
  }
  for (const tag of fiche.tags) {
    const clean = cleanTag(tag);
    if (clean) tags.add(clean);
  }
  for (const match of body.matchAll(BODY_TAG)) {
    const clean = cleanTag(match[2].replace(/\/+$/, ''));
    if (clean) tags.add(clean);
  }
  return { tags: [...tags], props, data, frontmatterKeys };
}

//////// 2. Ce qui existe dans le coffre ///////////////////////////////////

export type FacetIndex = {
  // tag → nombre de notes, trié par effectif décroissant puis nom.
  tags: { name: string; count: number }[];
  // clé (minuscules) → libellé, effectif, valeurs (effectif décroissant).
  props: { key: string; label: string; count: number; values: { value: string; count: number }[] }[];
};

export function collectFacetIndex(all: Iterable<NoteFacets>): FacetIndex {
  const tagCounts = new Map<string, number>();
  const propCounts = new Map<string, { label: string; count: number; values: Map<string, { value: string; count: number }> }>();
  for (const facets of all) {
    for (const tag of facets.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    for (const [key, values] of Object.entries(facets.props)) {
      const k = fold(key);
      if (!k) continue;
      const entry = propCounts.get(k) ?? { label: key.trim(), count: 0, values: new Map() };
      entry.count += 1;
      for (const v of new Set(values.map(fold))) {
        if (!v) continue;
        const shown = values.find((x) => fold(x) === v) ?? v;
        const ve = entry.values.get(v) ?? { value: shown, count: 0 };
        ve.count += 1;
        entry.values.set(v, ve);
      }
      propCounts.set(k, entry);
    }
  }
  const byCount = <T extends { count: number }>(name: (x: T) => string) => (a: T, b: T) =>
    b.count - a.count || name(a).localeCompare(name(b));
  return {
    tags: [...tagCounts].map(([name, count]) => ({ name, count })).sort(byCount((x) => x.name)),
    props: [...propCounts]
      .map(([key, e]) => ({ key, label: e.label, count: e.count, values: [...e.values.values()].sort(byCount((x) => x.value)) }))
      .sort(byCount((x) => x.key)),
  };
}

//////// 3. Le filtre ///////////////////////////////////////////////////////

export type GraphPropertyCriterion = { key: string; values: string[] };
export type GraphFilter = {
  tags?: string[];
  // 'any' (défaut) = au moins un des tags ; 'all' = tous.
  tagMode?: 'any' | 'all';
  props?: GraphPropertyCriterion[];
};

export const MAX_FILTER_ITEMS = 50;

export function normalizeGraphFilter(raw: unknown): GraphFilter | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const out: GraphFilter = {};
  if (Array.isArray(rec.tags)) {
    const tags = [...new Set(rec.tags.filter((t): t is string => typeof t === 'string').map(cleanTag).filter(Boolean))];
    if (tags.length) out.tags = tags.slice(0, MAX_FILTER_ITEMS);
  }
  if (rec.tagMode === 'all') out.tagMode = 'all';
  if (Array.isArray(rec.props)) {
    const props: GraphPropertyCriterion[] = [];
    const seen = new Set<string>();
    for (const item of rec.props) {
      if (!item || typeof item !== 'object') continue;
      const c = item as Record<string, unknown>;
      const key = typeof c.key === 'string' ? c.key.trim() : '';
      if (!key || seen.has(fold(key))) continue;
      seen.add(fold(key));
      const values = Array.isArray(c.values)
        ? [...new Set(c.values.filter((v): v is string => typeof v === 'string').map((v) => v.trim()).filter(Boolean))]
        : [];
      props.push({ key, values: values.slice(0, MAX_FILTER_ITEMS) });
      if (props.length >= MAX_FILTER_ITEMS) break;
    }
    if (props.length) out.props = props;
  }
  if (!out.tags && !out.props) return undefined;
  return out;
}

export function isFilterActive(filter: GraphFilter | undefined): boolean {
  return Boolean(filter && ((filter.tags?.length ?? 0) > 0 || (filter.props?.length ?? 0) > 0));
}

function tagMatches(noteTag: string, wanted: string): boolean {
  return noteTag === wanted || noteTag.startsWith(`${wanted}/`);
}

export function noteMatchesFilter(facets: NoteFacets | undefined, filter: GraphFilter | undefined): boolean {
  if (!isFilterActive(filter) || !filter) return true;
  if (!facets) return false;
  const wantedTags = filter.tags ?? [];
  if (wantedTags.length > 0) {
    const has = (w: string) => facets.tags.some((t) => tagMatches(t, w));
    const ok = filter.tagMode === 'all' ? wantedTags.every(has) : wantedTags.some(has);
    if (!ok) return false;
  }
  for (const criterion of filter.props ?? []) {
    const key = fold(criterion.key);
    const found = Object.keys(facets.props).find((k) => fold(k) === key);
    if (found === undefined) return false;
    if (criterion.values.length === 0) continue;
    const noteValues = new Set(facets.props[found].map(fold));
    if (!criterion.values.some((v) => noteValues.has(fold(v)))) return false;
  }
  return true;
}

// Modifications immuables utilisées par l'éditeur du filtre.
export function toggleFilterTag(filter: GraphFilter | undefined, tag: string): GraphFilter | undefined {
  const clean = cleanTag(tag);
  const tags = filter?.tags ?? [];
  const next = tags.includes(clean) ? tags.filter((t) => t !== clean) : [...tags, clean];
  return normalizeGraphFilter({ ...(filter ?? {}), tags: next });
}

export function addFilterProperty(filter: GraphFilter | undefined, key: string): GraphFilter | undefined {
  return normalizeGraphFilter({ ...(filter ?? {}), props: [...(filter?.props ?? []), { key, values: [] }] });
}

export function removeFilterProperty(filter: GraphFilter | undefined, key: string): GraphFilter | undefined {
  return normalizeGraphFilter({ ...(filter ?? {}), props: (filter?.props ?? []).filter((p) => fold(p.key) !== fold(key)) });
}

export function toggleFilterValue(filter: GraphFilter | undefined, key: string, value: string): GraphFilter | undefined {
  const props = (filter?.props ?? []).map((p) => {
    if (fold(p.key) !== fold(key)) return p;
    const has = p.values.some((v) => fold(v) === fold(value));
    return { key: p.key, values: has ? p.values.filter((v) => fold(v) !== fold(value)) : [...p.values, value] };
  });
  return normalizeGraphFilter({ ...(filter ?? {}), props });
}
