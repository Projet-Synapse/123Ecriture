// ✒️ 123ECRITURE — lib/search/vaultSearch.ts — recherche globale à partir de l'arborescence (Android)
//////////////////////////////////////////////////////////////////////////////
//
// Recherche globale pour les plateformes SANS backend de recherche dédié
// (Android : coffre SAF, coffre local vault-fs, coffre cloud). Avant
// v0.4.100, Android n'installait AUCUN pont `window.search` : la boîte de
// recherche répondait « Aucun résultat » à tout. Ce module n'utilise que
// ce que tous les coffres savent faire — `listTree()` et `readNote()` —
// et reproduit les règles du desktop (apps/desktop/electron/search.ts) :
// titre, puis #mot-clé, puis contenu, plus tâches et évènements.
//
// Invariants du fichier :
//   • Comparaison « repliée » (foldForSearch) : casse ignorée, accents
//     ignorés (é = e), NFC/NFD indifférents (noms SAF souvent en NFD),
//     emoji conservés tels quels — « worldbuilding », « ⚙️ base »,
//     « guide d'expertise » trouvent « 👋🌍 Guide d'expertise en
//     worldbuilding.mdx ». Les extraits et surlignages restent sur le
//     texte ORIGINAL (table de correspondance des positions).
//   • Le nom cherché inclut l'extension (« fichier.mdx » trouve le fichier).
//   • Dossiers et fichiers cachés (segment « . ») ignorés.
//   • Ni texte ni filtre → aucun résultat (pas de « tout lister »).
//   • Contenu lu en paresse, une fois, et MIS EN CACHE par (chemin, date
//     de modification) : la frappe suivante ne relit pas le coffre SAF.
//
//////////////////////////////////////////////////////////////////////////////

import { parseFrontmatter } from '../properties/frontmatter';
import { mergeFieldData, parseDataBlock } from '../supertags/dataBlock';
import { matchDocument, type SearchDoc } from './queryMatch';
import { parseSearchQuery, queryNeedles, queryNeedsContent, type QueryNode } from './queryParser';
import { createSlicer, type SliceControl } from './yieldToEventLoop';

//////// 1. Repli de texte (casse, accents, Unicode) //////////////////////////

export type FoldOptions = { caseSensitive?: boolean };

// Texte replié + position ORIGINALE (indice UTF-16) de chaque caractère
// replié, plus une sentinelle finale = longueur du texte.
// Accents et apostrophes sont toujours normalisés ; la casse n'est
// conservée que si `caseSensitive` est vrai (bouton Aa).
//
// PERF (v0.5.6) : l'ancienne version appelait `normalize('NFD')` + 2
// `replace` regex POUR CHAQUE CARACTÈRE de chaque note à chaque requête —
// plus d'une seconde de calcul synchrone sur 3 000 notes, c'est l'une des
// causes du gel de la recherche. Désormais : chemin rapide pour le texte
// « simple » (ASCII : toLowerCase natif, table de positions inutile car
// l'identité), et cache par caractère pour le reste (accents, emoji).
// Le résultat est strictement identique à l'ancienne version (test
// d'équivalence dans vaultSearch.test.ts).

type FoldCore = { folded: string; map: number[] | null };

// Tout ce qui n'est pas un ASCII imprimable (ou \t \n \r) passe par le
// chemin lent. NB : aucune classe de contrôle ici (règle no-control-regex).
const NOT_SIMPLE_TEXT = /[^\t\n\r\x20-\x7e]/;

const foldCharCache = new Map<string, string>();
const foldCharCacheKeepCase = new Map<string, string>();

function foldOneChar(ch: string, keepCase: boolean): string {
  const cache = keepCase ? foldCharCacheKeepCase : foldCharCache;
  const known = cache.get(ch);
  if (known !== undefined) return known;
  let f = ch
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    // Apostrophes typographiques ≡ apostrophe droite.
    .replace(/[\u2018\u2019\u02bc]/g, "'");
  if (!keepCase) f = f.toLowerCase();
  if (cache.size > 5000) cache.clear();
  cache.set(ch, f);
  return f;
}

// Mémoire des derniers textes repliés : une requête à plusieurs termes
// replie le MÊME corps de note une fois par terme (matchDocument).
const FOLD_MEMO_SIZE = 8;
const foldMemo: { text: string; keepCase: boolean; result: FoldCore }[] = [];

function computeFold(text: string, keepCase: boolean): FoldCore {
  if (!NOT_SIMPLE_TEXT.test(text)) {
    return { folded: keepCase ? text : text.toLowerCase(), map: null };
  }
  let folded = '';
  const map: number[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c < 128) {
      const f = !keepCase && c >= 65 && c <= 90 ? String.fromCharCode(c + 32) : text[i];
      map.push(i);
      folded += f;
      i += 1;
      continue;
    }
    // Point de code complet (paire de substituts incluse), comme `for…of`.
    let len = 1;
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < n) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) len = 2;
    }
    const f = foldOneChar(text.slice(i, i + len), keepCase);
    for (let k = 0; k < f.length; k += 1) map.push(i);
    folded += f;
    i += len;
  }
  map.push(n);
  return { folded, map };
}

function foldCore(text: string, options?: FoldOptions): FoldCore {
  const keepCase = Boolean(options?.caseSensitive);
  for (const entry of foldMemo) {
    if (entry.keepCase === keepCase && entry.text === text) return entry.result;
  }
  const result = computeFold(text, keepCase);
  if (text.length > 64) {
    if (foldMemo.length >= FOLD_MEMO_SIZE) foldMemo.shift();
    foldMemo.push({ text, keepCase, result });
  }
  return result;
}

export function foldWithMap(text: string, options?: FoldOptions): { folded: string; map: number[] } {
  const { folded, map } = foldCore(text, options);
  if (map) return { folded, map };
  // Texte simple : positions = identité (+ sentinelle).
  const identity = new Array<number>(text.length + 1);
  for (let i = 0; i <= text.length; i += 1) identity[i] = i;
  return { folded, map: identity };
}

export function foldForSearch(text: string, options?: FoldOptions): string {
  return foldCore(text, options).folded;
}

// Première occurrence de `needle` (DÉJÀ replié) dans `text` → position et
// longueur dans le texte ORIGINAL, ou null.
export function findFolded(
  text: string,
  foldedNeedle: string,
  options?: FoldOptions,
): { index: number; length: number } | null {
  if (!foldedNeedle) return null;
  const { folded, map } = foldCore(text, options);
  const at = folded.indexOf(foldedNeedle);
  if (at === -1) return null;
  if (!map) return { index: at, length: foldedNeedle.length };
  const start = map[at];
  const endFolded = at + foldedNeedle.length;
  // Fin = début du caractère suivant (ou fin du texte).
  let end = map[endFolded] ?? text.length;
  if (end <= start) end = map.slice(endFolded).find((p) => p > start) ?? text.length;
  return { index: start, length: end - start };
}

// Toutes les occurrences (pour le surlignage).
export function findAllFolded(
  text: string,
  foldedNeedle: string,
  options?: FoldOptions,
): { index: number; length: number }[] {
  if (!foldedNeedle) return [];
  const { folded, map } = foldCore(text, options);
  const out: { index: number; length: number }[] = [];
  let from = 0;
  for (;;) {
    const at = folded.indexOf(foldedNeedle, from);
    if (at === -1) break;
    const start = map ? map[at] : at;
    const end = map ? (map[at + foldedNeedle.length] ?? text.length) : at + foldedNeedle.length;
    if (end > start && (out.length === 0 || start >= out[out.length - 1].index + out[out.length - 1].length)) {
      out.push({ index: start, length: end - start });
    }
    from = at + Math.max(1, foldedNeedle.length);
  }
  return out;
}

// Cherche `needle` brut : le replie avec les mêmes options que le texte.
export function locateNeedle(
  text: string,
  needle: string,
  options?: FoldOptions,
): { index: number; length: number } | null {
  return findFolded(text, foldForSearch(needle, options), options);
}

export function locateAllNeedles(
  text: string,
  needle: string,
  options?: FoldOptions,
): { index: number; length: number }[] {
  return findAllFolded(text, foldForSearch(needle, options), options);
}

//////// 2. Recherche ////////////////////////////////////////////////////////

const SNIPPET_RADIUS = 60;
export const TAG_PATTERN = /(^|[\s])#([\p{L}\p{N}_-]+)/gu;

export function extractTags(text: string): string[] {
  const tags = new Set<string>();
  for (const match of text.matchAll(TAG_PATTERN)) tags.add(match[2]);
  return [...tags];
}

const MONTHS_SHORT_FR = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

export function buildSnippet(text: string, index: number, length: number): string {
  const start = Math.max(0, index - SNIPPET_RADIUS);
  const end = Math.min(text.length, index + length + SNIPPET_RADIUS);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`;
}

function formatDueDateFr(dueDate: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return null;
  const [year, month, day] = dueDate.split('-').map(Number);
  const label = MONTHS_SHORT_FR[month - 1];
  return label ? `${day} ${label} ${year}` : null;
}

type FlatEntry = { relPath: string; name: string; fileName: string; kind: SearchResultKind; modifiedAt?: number };

export function flattenTree(nodes: readonly VaultTreeNode[], out: FlatEntry[] = []): FlatEntry[] {
  for (const node of nodes) {
    const fileName = node.relPath.split('/').pop() ?? node.name;
    if (fileName.startsWith('.') || node.name.startsWith('.')) continue;
    if (node.type === 'folder') {
      out.push({ relPath: node.relPath, name: node.name, fileName, kind: 'folder' });
      flattenTree(node.children ?? [], out);
    } else {
      out.push({ relPath: node.relPath, name: node.name, fileName, kind: node.kind, modifiedAt: node.modifiedAt });
    }
  }
  return out;
}

export type VaultSearchSource = {
  listTree: () => Promise<VaultTreeNode[]>;
  readNote: (relPath: string) => Promise<string>;
  listTasks?: () => Promise<Task[]>;
  listEvents?: () => Promise<CalendarEvent[]>;
};

// Cache de contenu (chemin + date de modification) — partagé entre frappes.
// On garde le contenu DÉJÀ DÉCOUPÉ (frontmatter / corps) : parser le YAML de
// 3 000 notes à chaque requête coûtait cher pour rien.
type CachedNote = {
  modifiedAt: number | undefined;
  body: string;
  data: Record<string, unknown>;
  bodyOffset: number;
};

const contentCache = new Map<string, CachedNote>();
// Plafonds : par nombre de notes ET par volume de texte (mémoire d'un
// téléphone). Au-delà, on évince les plus anciennes — surtout PAS tout vider
// d'un coup, sinon un coffre plus gros que le plafond relirait tout à chaque
// requête.
const CONTENT_CACHE_MAX_NOTES = 20000;
const CONTENT_CACHE_MAX_CHARS = 40_000_000;
let contentCacheChars = 0;

export function clearVaultSearchCache(): void {
  contentCache.clear();
  contentCacheChars = 0;
}

function rememberNote(relPath: string, note: CachedNote): void {
  const previous = contentCache.get(relPath);
  if (previous) {
    contentCacheChars -= previous.body.length;
    contentCache.delete(relPath);
  }
  contentCache.set(relPath, note);
  contentCacheChars += note.body.length;
  for (const key of contentCache.keys()) {
    if (contentCache.size <= CONTENT_CACHE_MAX_NOTES && contentCacheChars <= CONTENT_CACHE_MAX_CHARS) break;
    if (key === relPath) continue;
    const old = contentCache.get(key);
    if (old) contentCacheChars -= old.body.length;
    contentCache.delete(key);
  }
}

// Les valeurs de la FICHE des supertags (bloc 123-fiche, lib/supertags/
// dataBlock) comptent comme des propriétés ([Faction:Ailés]) et ses
// supertags comme des tags (tag:personnage) — pour la recherche de l'appli
// ET l'outil search de l'Assistant. Le corps reste intact (décalages).
export function parseNote(raw: string, modifiedAt: number | undefined): CachedNote {
  let data: Record<string, unknown> = {};
  let body = raw;
  try {
    ({ data, body } = parseFrontmatter(raw));
  } catch {
    // Frontmatter invalide : tout le texte compte comme corps.
  }
  const fiche = parseDataBlock(body);
  if (fiche.raw) {
    data = mergeFieldData(data, fiche.data);
    if (fiche.tags.length > 0) {
      const own = data.tags ?? data.tag;
      const list = (Array.isArray(own) ? own : own === undefined || own === null ? [] : String(own).split(/[\s,]+/)).map(String).filter(Boolean);
      data = { ...data, tags: [...new Set([...list, ...fiche.tags])] };
    }
  }
  const bodyOffset = raw.endsWith(body) ? raw.length - body.length : 0;
  return { modifiedAt, body, data, bodyOffset };
}

async function readCached(source: VaultSearchSource, entry: FlatEntry): Promise<CachedNote | null> {
  const hit = contentCache.get(entry.relPath);
  if (hit && entry.modifiedAt !== undefined && hit.modifiedAt === entry.modifiedAt) return hit;
  try {
    const raw = await source.readNote(entry.relPath);
    const note = parseNote(raw, entry.modifiedAt);
    rememberNote(entry.relPath, note);
    return note;
  } catch {
    // Fichier illisible entre le listage et la lecture : ignoré.
    return null;
  }
}

// Nombre de lectures simultanées (SAF : un appel natif par fichier ; IPC
// Electron : un aller-retour par fichier).
const READ_CONCURRENCY = 6;

function withPropertyFilter(ast: QueryNode | null, options?: SearchOptions): QueryNode | null {
  if (!options?.propertyId) return ast;
  const filter: QueryNode = {
    type: 'property',
    name: options.propertyId,
    value: options.propertyValue?.trim() ? options.propertyValue : null,
  };
  return ast ? { type: 'and', children: [filter, ast] } : filter;
}

function toSearchResult(
  base: Pick<SearchResult, 'relPath' | 'name' | 'kind'> & Partial<SearchResult>,
  hit: { matchType: SearchMatchType; matchCount: number; snippet?: string; offset?: number },
  needles: string[],
): SearchResult {
  return {
    ...base,
    matchType: hit.matchType,
    snippet: hit.snippet,
    matchCount: hit.matchCount,
    offset: hit.offset,
    needles,
  };
}

function docFromEntry(entry: FlatEntry, body?: string, properties?: Record<string, unknown>, bodyOffset?: number): SearchDoc {
  return {
    relPath: entry.relPath,
    name: entry.name,
    fileName: entry.fileName,
    kind: entry.kind,
    body,
    bodyOffset,
    properties,
  };
}

// Contrôle d'une recherche : annulation, taille des tranches, plafond de
// résultats renvoyés (APRÈS tri : les meilleurs d'abord).
export type SearchControl = SliceControl & { limit?: number };

export async function searchVault(
  source: VaultSearchSource,
  query: string,
  options?: SearchOptions,
  control?: SearchControl,
): Promise<SearchResult[]> {
  const trimmed = (query ?? '').trim();
  const parsed = parseSearchQuery(trimmed);
  const ast = withPropertyFilter(parsed.ast, options);
  if (!ast) return [];
  const fold = { caseSensitive: Boolean(options?.caseSensitive) };
  const needles = queryNeedles(ast);
  const needsContent = queryNeedsContent(ast);
  // Recherche PAR TRANCHES : jamais plus de quelques ms de calcul d'affilée
  // (voir yieldToEventLoop.ts) — l'UI reste fluide, et `control.signal`
  // peut interrompre la recherche entre deux tranches.
  const tick = createSlicer(control);
  const entries = flattenTree(await source.listTree());
  const results: SearchResult[] = [];
  const toRead: FlatEntry[] = [];

  for (const entry of entries) {
    const pending = needsContent && entry.kind === 'markdown';
    if (pending) {
      toRead.push(entry);
      continue;
    }
    await tick();
    const hit = matchDocument(docFromEntry(entry), ast, fold);
    if (hit) results.push(toSearchResult(entry, hit, needles));
  }

  // Lecture + évaluation en flux : chaque note est évaluée dès qu'elle est
  // lue (au lieu de tout lire, puis tout évaluer d'un bloc). L'ordre final
  // reste celui de l'arborescence.
  const pendingResults: (SearchResult | null)[] = new Array(toRead.length).fill(null);
  let nextRead = 0;
  const worker = async () => {
    while (nextRead < toRead.length) {
      const i = nextRead;
      nextRead += 1;
      await tick();
      const entry = toRead[i];
      const note = await readCached(source, entry);
      if (!note) continue;
      const hit = matchDocument(docFromEntry(entry, note.body, note.data, note.bodyOffset), ast, fold);
      if (hit) pendingResults[i] = toSearchResult(entry, hit, needles);
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, toRead.length) }, worker));
  for (const r of pendingResults) if (r) results.push(r);

  // Tâches et évènements : évalués par le même parseur (un [propriété]
  // les écarte tout seuls, ils n'ont pas de frontmatter).
  const tasks = source.listTasks ? await source.listTasks().catch(() => [] as Task[]) : [];
  for (const task of tasks) {
    const due = typeof task.dueDate === 'string' ? task.dueDate : null;
    const dueLabel = due ? formatDueDateFr(due) : null;
    const extra = [task.description ?? '', due ?? '', dueLabel ? `Échéance : ${dueLabel}` : ''].filter(Boolean).join('\n');
    const hit = matchDocument(
      { relPath: '', name: task.text, fileName: task.text, kind: 'task', body: extra || undefined },
      ast,
      fold,
    );
    if (hit) {
      results.push(
        toSearchResult(
          { relPath: '', name: task.text, kind: 'task', taskId: task.id, taskListId: task.listId },
          hit,
          needles,
        ),
      );
    }
  }
  const events = source.listEvents ? await source.listEvents().catch(() => [] as CalendarEvent[]) : [];
  for (const event of events) {
    const notes = event.notes ?? '';
    const hit = matchDocument(
      { relPath: '', name: event.title, fileName: event.title, kind: 'calendar-event', body: notes || undefined },
      ast,
      fold,
    );
    if (hit) {
      results.push(
        toSearchResult(
          { relPath: '', name: event.title, kind: 'calendar-event', eventId: event.id, eventDate: event.date },
          hit,
          needles,
        ),
      );
    }
  }

  const priority: Record<SearchMatchType, number> = { title: 0, tag: 1, content: 2, property: 3 };
  // Tri STABLE : l'ordre de l'arborescence est conservé à priorité égale.
  const sorted = results
    .map((r, i) => ({ r, i }))
    .sort((a, b) => priority[a.r.matchType] - priority[b.r.matchType] || a.i - b.i)
    .map(({ r }) => r);
  return control?.limit !== undefined ? sorted.slice(0, control.limit) : sorted;
}
