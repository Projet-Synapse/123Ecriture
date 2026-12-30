// ✒️ 123ECRITURE — lib/search/queryMatch.ts — évaluation d'une requête sur un fichier
//////////////////////////////////////////////////////////////////////////////
//
// Applique l'arbre produit par queryParser.ts à un document (chemin, nom,
// contenu, propriétés, mots-clés). Comparaison « repliée » (vaultSearch.ts) :
// accents et apostrophes ignorés, casse ignorée sauf si `caseSensitive`.
//
// Mode `strict` (groupes de couleurs du graphe, comme Obsidian) :
//   • `tag:` regarde les mots-clés du TEXTE et ceux de la propriété `tags` /
//     `tag` du frontmatter (là où l'on range le plus souvent ses tags) ;
//     `tag:perso` reconnaît #perso et ses sous-tags (#perso/héros) mais pas
//     #personnage ;
//   • `[nom]` n'est la propriété « nom » que si la clé est EXACTEMENT « nom »
//     (pas « prénom »).
// Hors mode strict (recherche de fichiers, qui se tape lettre à lettre) rien
// ne change : mots-clés du texte, correspondances partielles.
//
//////////////////////////////////////////////////////////////////////////////

import type { QueryField, QueryNode } from './queryParser';
import {
  buildSnippet,
  extractTags,
  findFolded,
  foldForSearch,
  locateAllNeedles,
  locateNeedle,
  type FoldOptions,
} from './vaultSearch';

// `strict` : voir l'en-tête (tags et clés de propriété exacts).
export type MatchOptions = FoldOptions & { strict?: boolean };

export type SearchDoc = {
  relPath: string;
  name: string;
  fileName: string;
  kind: SearchResultKind;
  body?: string;
  // Décalage du corps dans le fichier brut (après le frontmatter), pour
  // ouvrir l'éditeur au bon endroit.
  bodyOffset?: number;
  properties?: Record<string, unknown>;
};

export type MatchHit = {
  matchType: SearchMatchType;
  matchCount: number;
  snippet?: string;
  offset?: number;
  needles: string[];
};

type Range = { index: number; length: number; where: SearchMatchType };
type Eval = { ok: boolean; ranges: Range[] };

const TYPE_RANK: Record<SearchMatchType, number> = { title: 0, tag: 1, content: 2, property: 3 };

function bestType(ranges: Range[]): SearchMatchType {
  let best: SearchMatchType = 'content';
  let rank = 99;
  for (const r of ranges) {
    if (TYPE_RANK[r.where] < rank) {
      rank = TYPE_RANK[r.where];
      best = r.where;
    }
  }
  return best;
}

function merge(a: Eval, b: Eval): Eval {
  return { ok: a.ok && b.ok, ranges: [...a.ranges, ...b.ranges] };
}

function yes(ranges: Range[]): Eval {
  return { ok: true, ranges };
}

function no(): Eval {
  return { ok: false, ranges: [] };
}

function findIn(text: string, needle: string, options: FoldOptions, where: SearchMatchType, from = 0): Range[] {
  const hits = locateAllNeedles(text, needle, options);
  return hits.map((h) => ({ index: h.index + from, length: h.length, where }));
}

// Date du frontmatter → « 2026-12-10 » (et non « Thu Dec 10 2026 … »).
// (Mode strict seulement : la recherche de fichiers garde son comportement.)
function propertyText(value: unknown, strict = true): string {
  if (strict && value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  return String(value);
}

function propertyEntries(properties: Record<string, unknown> | undefined, strict = false): { key: string; value: string }[] {
  if (!properties) return [];
  const out: { key: string; value: string }[] = [];
  for (const [key, raw] of Object.entries(properties)) {
    if (raw === undefined || raw === null || raw === '') continue;
    if (Array.isArray(raw)) {
      for (const item of raw) out.push({ key, value: propertyText(item, strict) });
    } else {
      out.push({ key, value: propertyText(raw, strict) });
    }
  }
  return out;
}

// Les #mots-clés d'un document sont demandés à chaque terme de la requête :
// on ne les extrait (regex sur tout le corps) qu'UNE fois par document.
const tagsMemo = new WeakMap<SearchDoc, { list: string[]; joined: string }>();

function tagInfo(doc: SearchDoc): { list: string[]; joined: string } {
  let info = tagsMemo.get(doc);
  if (!info) {
    const list = extractTags(doc.body ?? '');
    info = { list, joined: list.map((t) => `#${t}`).join(' ') };
    tagsMemo.set(doc, info);
  }
  return info;
}

// Tous les mots-clés servant à `tag:` : ceux du texte (sous-tags compris,
// `#projet/roman`) et ceux du frontmatter (`tags: [a, b]`, `tags: a b`,
// `tag: #a`). Extraits UNE fois par document, et seulement si `tag:` est
// utilisé.
const NESTED_TAG_PATTERN = /(^|\s)#([\p{L}\p{N}_\-/]+)/gu;
const FRONTMATTER_TAG_KEYS = new Set(['tags', 'tag']);
const allTagsMemo = new WeakMap<SearchDoc, string[]>();

function allTagsOf(doc: SearchDoc): string[] {
  let list = allTagsMemo.get(doc);
  if (list) return list;
  const tags = new Set<string>();
  const add = (raw: string) => {
    const clean = raw.replace(/^#/, '').replace(/\/+$/, '').trim();
    if (clean) tags.add(clean);
  };
  for (const [key, value] of Object.entries(doc.properties ?? {})) {
    if (!FRONTMATTER_TAG_KEYS.has(key.toLowerCase())) continue;
    const items = Array.isArray(value) ? value : [value];
    for (const item of items) {
      if (item === null || item === undefined) continue;
      for (const part of propertyText(item).split(/[\s,]+/)) add(part);
    }
  }
  if (doc.body) for (const match of doc.body.matchAll(NESTED_TAG_PATTERN)) add(match[2]);
  list = [...tags];
  allTagsMemo.set(doc, list);
  return list;
}

function tagMatches(ctx: Ctx, value: string): boolean {
  const needle = value.startsWith('#') ? value.slice(1) : value;
  // Recherche de fichiers : comportement historique inchangé (mots-clés du
  // texte seulement, correspondance partielle) — figé par les tests de
  // référence « mêmes résultats que la v0.5.5 ».
  if (!ctx.options.strict) return tagInfo(ctx.doc).list.some((t) => locateNeedle(t, needle, ctx.options) !== null);
  const tags = allTagsOf(ctx.doc);
  const wanted = foldForSearch(needle.replace(/\/+$/, ''), ctx.options);
  if (!wanted) return false;
  return tags.some((t) => {
    const folded = foldForSearch(t, ctx.options);
    return folded === wanted || folded.startsWith(`${wanted}/`);
  });
}

// Clé de propriété : exacte en mode strict, partielle sinon.
function keyMatches(ctx: Ctx, key: string, name: string): boolean {
  if (!ctx.options.strict) return locateNeedle(key, name, ctx.options) !== null;
  return foldForSearch(key.trim(), ctx.options) === foldForSearch(name.trim(), ctx.options);
}

type Ctx = {
  doc: SearchDoc;
  options: MatchOptions;
  // Fenêtre (ligne ou section) : les termes « contenu » ne regardent qu'elle.
  window?: { text: string; start: number };
};

function termTargets(ctx: Ctx, field: QueryField): { text: string; where: SearchMatchType; start: number }[] {
  const { doc, window } = ctx;
  if (window) {
    if (field === 'path' || field === 'file') return [];
    return [{ text: window.text, where: field === 'tag' ? 'tag' : 'content', start: window.start }];
  }
  switch (field) {
    case 'path':
      return [{ text: doc.relPath, where: 'title', start: 0 }];
    case 'file':
      return [
        { text: doc.fileName, where: 'title', start: 0 },
        { text: doc.name, where: 'title', start: 0 },
      ];
    case 'tag':
      return [{ text: tagInfo(doc).joined, where: 'tag', start: 0 }];
    case 'line':
    case 'section':
    case 'content':
      return [
        { text: doc.name, where: 'title', start: 0 },
        { text: doc.fileName, where: 'title', start: 0 },
        { text: doc.relPath, where: 'title', start: 0 },
        { text: tagInfo(doc).joined, where: 'tag', start: 0 },
        ...(doc.body !== undefined ? [{ text: doc.body, where: 'content' as const, start: 0 }] : []),
      ];
  }
}

function evalTerm(ctx: Ctx, value: string, field: QueryField): Eval {
  if (!value) return no();
  // line:/section: sans groupe = le mot doit apparaître dans une ligne / section.
  if ((field === 'line' || field === 'section') && !ctx.window) {
    return evalGroup(ctx, field, { type: 'term', value, phrase: false, field: 'content' });
  }
  if (field === 'tag') {
    const needle = value.startsWith('#') ? value.slice(1) : value;
    return tagMatches(ctx, value) ? yes([{ index: 0, length: needle.length, where: 'tag' }]) : no();
  }
  const ranges: Range[] = [];
  for (const target of termTargets(ctx, field)) {
    const found = findIn(target.text, value, ctx.options, target.where, target.start);
    ranges.push(...found);
  }
  return ranges.length > 0 ? yes(ranges) : no();
}

function lineWindows(body: string): { text: string; start: number }[] {
  const out: { text: string; start: number }[] = [];
  let start = 0;
  const parts = body.split('\n');
  for (const line of parts) {
    out.push({ text: line, start });
    start += line.length + 1;
  }
  return out;
}

function sectionWindows(body: string): { text: string; start: number }[] {
  const lines = lineWindows(body);
  const headings: { index: number; level: number; start: number }[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^(#{1,6})[ \t]+/.exec(lines[i].text);
    if (m) headings.push({ index: i, level: m[1].length, start: lines[i].start });
  }
  const windows: { text: string; start: number }[] = [];
  const slice = (fromLine: number, toLine: number) => {
    const start = lines[fromLine]?.start ?? 0;
    const end = toLine < lines.length ? lines[toLine].start - 1 : body.length;
    const from = start;
    const to = Math.max(from, end);
    windows.push({ text: body.slice(from, to), start: from });
  };
  if (headings.length === 0) {
    windows.push({ text: body, start: 0 });
    return windows;
  }
  if (headings[0].index > 0) slice(0, headings[0].index);
  for (let i = 0; i < headings.length; i += 1) {
    const h = headings[i];
    // Jusqu'au prochain titre de niveau inférieur ou égal.
    let end = lines.length;
    for (let j = i + 1; j < headings.length; j += 1) {
      if (headings[j].level <= h.level) {
        end = headings[j].index;
        break;
      }
    }
    slice(h.index, end);
    // Fenêtre serrée : jusqu'au prochain titre, quel que soit le niveau.
    const tightEnd = i + 1 < headings.length ? headings[i + 1].index : lines.length;
    if (tightEnd !== end) slice(h.index, tightEnd);
  }
  return windows;
}

function evalGroup(ctx: Ctx, field: 'line' | 'section', child: QueryNode): Eval {
  const body = ctx.doc.body;
  if (body === undefined) return no();
  const windows = field === 'line' ? lineWindows(body) : sectionWindows(body);
  let best: Eval | null = null;
  for (const window of windows) {
    const ev = evalNode({ ...ctx, window }, child);
    if (ev.ok) {
      // Les indices renvoyés par les termes dans la fenêtre sont déjà
      // décalés (termTargets utilise window.start).
      if (!best || ev.ranges.length > best.ranges.length) best = ev;
    }
  }
  return best ?? no();
}

function evalProperty(ctx: Ctx, name: string, value: string | null): Eval {
  const entries = propertyEntries(ctx.doc.properties, Boolean(ctx.options.strict));
  const keyHit = entries.filter((e) => keyMatches(ctx, e.key, name));
  if (keyHit.length === 0) return no();
  if (value === null) return yes([{ index: 0, length: name.length, where: 'property' }]);
  for (const e of keyHit) {
    if (locateNeedle(e.value, value, ctx.options)) {
      return yes([{ index: 0, length: value.length, where: 'property' }]);
    }
  }
  return no();
}

function evalNode(ctx: Ctx, node: QueryNode): Eval {
  switch (node.type) {
    case 'and': {
      const evs = node.children.map((c) => evalNode(ctx, c));
      if (evs.some((e) => !e.ok)) return no();
      return evs.reduce((a, b) => merge(a, b));
    }
    case 'or': {
      const ok = node.children.map((c) => evalNode(ctx, c)).filter((e) => e.ok);
      if (ok.length === 0) return no();
      return ok.reduce((a, b) => ({ ok: true, ranges: [...a.ranges, ...b.ranges] }));
    }
    case 'not': {
      const child = evalNode(ctx, node.child);
      return child.ok ? no() : yes([]);
    }
    case 'term':
      return evalTerm(ctx, node.value, node.field);
    case 'group':
      return evalGroup(ctx, node.field, node.child);
    case 'property':
      return evalProperty(ctx, node.name, node.value);
  }
}

export function matchDocument(
  doc: SearchDoc,
  ast: QueryNode,
  options?: MatchOptions,
): MatchHit | null {
  const ev = evalNode({ doc, options: options ?? {} }, ast);
  if (!ev.ok) return null;
  const contentRanges = ev.ranges.filter((r) => r.where === 'content').sort((a, b) => a.index - b.index);
  const matchType = ev.ranges.length > 0 ? bestType(ev.ranges) : 'title';
  const matchCount = contentRanges.length > 0 ? contentRanges.length : ev.ranges.length > 0 ? ev.ranges.length : 1;
  const first = contentRanges[0];
  const body = doc.body ?? '';
  return {
    matchType,
    matchCount,
    snippet: first ? buildSnippet(body, first.index, first.length) : undefined,
    offset: first ? (doc.bodyOffset ?? 0) + first.index : undefined,
    needles: [],
  };
}

export function hitFromMatch(hit: MatchHit, needles: string[]): MatchHit {
  return { ...hit, needles };
}

//////// Correspondance « oui / non » (sans positions) ///////////////////////

// Pour qui n'a besoin que de savoir SI un fichier correspond (groupes de
// couleurs de la vue graphique) : même verdict que `matchDocument(...) !== null`
// (test d'équivalence dans queryMatch.test.ts), mais sans lister toutes les
// occurrences ni fabriquer d'extrait — et en s'arrêtant dès que le résultat
// est connu (ET : au premier échec ; OU : au premier succès ; terme : à la
// première occurrence). Une lettre isolée dans un coffre de plusieurs
// centaines de notes coûtait sinon des centaines de milliers de positions
// construites à chaque pause de frappe (gel de l'interface).

function termMatches(ctx: Ctx, value: string, field: QueryField): boolean {
  if (!value) return false;
  if ((field === 'line' || field === 'section') && !ctx.window) {
    return groupMatches(ctx, field, { type: 'term', value, phrase: false, field: 'content' });
  }
  if (field === 'tag') return tagMatches(ctx, value);
  const folded = foldForSearch(value, ctx.options);
  if (!folded) return false;
  const { doc, window } = ctx;
  if (window) {
    if (field === 'path' || field === 'file') return false;
    return findFolded(window.text, folded, ctx.options) !== null;
  }
  switch (field) {
    case 'path':
      // Groupes du graphe (mode strict) : `path:` désigne un DOSSIER. On ne
      // compare qu'aux segments de dossier du chemin, jamais au nom du
      // fichier (« path:Biomes » n'attrape plus « Architecture des biomes.md »).
      if (ctx.options.strict) return pathMatchesFolders(doc.relPath, value, ctx.options);
      return findFolded(doc.relPath, folded, ctx.options) !== null;
    case 'file':
      return (
        findFolded(doc.fileName, folded, ctx.options) !== null || findFolded(doc.name, folded, ctx.options) !== null
      );
    case 'line':
    case 'section':
    case 'content':
      // line / section / content : titres d'abord (bon marché), puis le corps,
      // puis les #mots-clés (extraction par expression régulière sur le corps).
      return (
        findFolded(doc.name, folded, ctx.options) !== null ||
        findFolded(doc.fileName, folded, ctx.options) !== null ||
        findFolded(doc.relPath, folded, ctx.options) !== null ||
        (doc.body !== undefined && findFolded(doc.body, folded, ctx.options) !== null) ||
        findFolded(tagInfo(doc).joined, folded, ctx.options) !== null
      );
  }
}

function groupMatches(ctx: Ctx, field: 'line' | 'section', child: QueryNode): boolean {
  const body = ctx.doc.body;
  if (body === undefined) return false;
  const windows = field === 'line' ? lineWindows(body) : sectionWindows(body);
  for (const window of windows) {
    if (nodeMatches({ ...ctx, window }, child)) return true;
  }
  return false;
}

function propertyMatches(ctx: Ctx, name: string, value: string | null): boolean {
  const keyHit = propertyEntries(ctx.doc.properties, Boolean(ctx.options.strict)).filter((e) => keyMatches(ctx, e.key, name));
  if (keyHit.length === 0) return false;
  if (value === null) return true;
  return keyHit.some((e) => locateNeedle(e.value, value, ctx.options) !== null);
}

function nodeMatches(ctx: Ctx, node: QueryNode): boolean {
  switch (node.type) {
    case 'and':
      return node.children.every((c) => nodeMatches(ctx, c));
    case 'or':
      return node.children.some((c) => nodeMatches(ctx, c));
    case 'not':
      return !nodeMatches(ctx, node.child);
    case 'term':
      return termMatches(ctx, node.value, node.field);
    case 'group':
      return groupMatches(ctx, node.field, node.child);
    case 'property':
      return propertyMatches(ctx, node.name, node.value);
  }
}

export function documentMatches(doc: SearchDoc, ast: QueryNode, options?: MatchOptions): boolean {
  return nodeMatches({ doc, options: options ?? {} }, ast);
}

/**
 * Mode strict : `path:` correspond à un ou plusieurs segments de DOSSIER
 * consécutifs du chemin (accents, casse et apostrophes ignorés). Chaque
 * segment de la requête peut n'être qu'un morceau du segment de dossier
 * (`path:enchanteresse` trouve encore « L'ENCHANTERESSE », `path:Pers`
 * « Personnages »), pour garder les groupes existants. Le nom du fichier
 * n'est jamais comparé : `path:Biomes` ne prend plus « Architecture des biomes.md ».
 */
export function pathMatchesFolders(relPath: string, value: string, options?: FoldOptions): boolean {
  const wanted = value
    .split(/[\\/]+/)
    .map((seg) => foldForSearch(seg.trim(), options))
    .filter(Boolean);
  if (wanted.length === 0) return false;
  const parts = relPath.split('/');
  const folders = parts.slice(0, -1).map((seg) => foldForSearch(seg, options));
  for (let i = 0; i + wanted.length <= folders.length; i += 1) {
    let ok = true;
    for (let j = 0; j < wanted.length; j += 1) {
      const seg = folders[i + j] ?? '';
      if (!seg.includes(wanted[j])) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}
