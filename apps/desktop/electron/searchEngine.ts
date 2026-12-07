//////////////////////////////////////////////////////////////////////////////
//                            🔍 searchEngine.ts                              //
//////////////////////////////////////////////////////////////////////////////

import fs from 'fs/promises';
import path from 'path';

import type { CalendarEvent, SearchOptions, SearchResult, SearchResultKind, Task, TagGroup, VaultEntryKind } from './types';
import { normalizeRelPath } from '../../mobile/lib/sync/relPath';
// Découpe du frontmatter PARTAGÉE avec le renderer (autrefois dupliquée
// ici : la copie avait divergé — ni BOM, ni espaces après `---`).
import { parseFrontmatter } from '../../mobile/lib/properties/frontmatter';
import { matchDocument } from '../../mobile/lib/search/queryMatch';
import { parseSearchQuery, queryNeedles, queryNeedsContent, type QueryNode } from '../../mobile/lib/search/queryParser';
import { createSlicer, type SliceControl } from '../../mobile/lib/search/yieldToEventLoop';

// Moteur de la recherche DANS LE CONTENU (process main) — sans aucune
// dépendance à Electron, donc testable et mesurable seul (voir
// apps/mobile/lib/search/searchEngine.test.ts). Les handlers IPC sont dans
// search.ts.
//
// Historique du gel (v0.5.5) : chaque frappe lançait un parcours COMPLET du
// coffre — lecture de toutes les notes (une par une), analyse YAML de
// chacune, repli de texte caractère par caractère — sans cache, sans
// annulation (les recherches périmées continuaient et s'empilaient), puis
// renvoyait des milliers de résultats au renderer. Désormais :
//   • notes lues en parallèle (16 à la fois) et MISES EN CACHE (chemin +
//     date de modification + taille) avec leur frontmatter déjà analysé ;
//   • calcul par TRANCHES de ~8 ms qui rendent la main au process main
//     (le reste de l'app — enregistrement, synchro, IPC — n'attend jamais) ;
//   • annulable (AbortSignal) : une nouvelle frappe interrompt la précédente ;
//   • plafond de résultats renvoyés (`control.limit`).
//
// Comme occurrences.ts (`walkMdxFiles` + `findNotesContaining`), pas d'index
// de CONTENU précalculé : cohérent avec l'échelle d'un coffre personnel.
//
// Contrairement à walkTree (vault.ts), ce parcours ne filtre PAS par
// EXTENSION_TO_KIND : la recherche doit aussi trouver les pièces jointes et
// les dossiers par leur nom, pas seulement les notes/canvas/graphiques.

const NOTE_EXTENSIONS: Record<string, VaultEntryKind> = {
  '.mdx': 'markdown',
  '.md': 'markdown',
  '.canvas': 'canvas',
  '.chart': 'chart',
  '.excalidraw': 'excalidraw',
};

export type WalkedEntry = {
  fullPath: string;
  relPath: string;
  name: string;
  isFolder: boolean;
  kind: SearchResultKind;
};

export async function walkAll(
  dir: string,
  vaultRoot: string,
  out: WalkedEntry[] = [],
  tick?: () => Promise<void>,
): Promise<WalkedEntry[]> {
  if (tick) await tick();
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    // Ignore les fichiers/dossiers cachés (.123ecriture/ config vault,
    // .git...) — même règle que walkTree/walkMdxFiles.
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(dir, entry.name);
    const relPath = normalizeRelPath(path.relative(vaultRoot, fullPath));

    if (entry.isDirectory()) {
      out.push({ fullPath, relPath, name: entry.name, isFolder: true, kind: 'folder' });
      await walkAll(fullPath, vaultRoot, out, tick);
    } else if (entry.isFile()) {
      const extension = path.extname(entry.name);
      const noteKind = NOTE_EXTENSIONS[extension];
      if (noteKind) {
        out.push({ fullPath, relPath, name: entry.name.slice(0, -extension.length), isFolder: false, kind: noteKind });
      } else {
        out.push({ fullPath, relPath, name: entry.name, isFolder: false, kind: 'attachment' });
      }
    }
  }
  return out;
}

//////// 1. Cache des notes lues ///////////////////////////////////////////

type CachedNote = {
  mtimeMs: number;
  size: number;
  data: Record<string, unknown> | undefined;
  body: string;
  bodyOffset: number;
};

const noteCache = new Map<string, CachedNote>();
const NOTE_CACHE_MAX_NOTES = 20000;
const NOTE_CACHE_MAX_CHARS = 60_000_000;
let noteCacheChars = 0;

export function clearNoteCache(): void {
  noteCache.clear();
  noteCacheChars = 0;
}

function rememberNote(key: string, note: CachedNote): void {
  const previous = noteCache.get(key);
  if (previous) {
    noteCacheChars -= previous.body.length;
    noteCache.delete(key);
  }
  noteCache.set(key, note);
  noteCacheChars += note.body.length;
  // Évince les plus anciennes (ordre d'insertion), jamais tout d'un coup.
  for (const oldKey of noteCache.keys()) {
    if (noteCache.size <= NOTE_CACHE_MAX_NOTES && noteCacheChars <= NOTE_CACHE_MAX_CHARS) break;
    if (oldKey === key) continue;
    const old = noteCache.get(oldKey);
    if (old) noteCacheChars -= old.body.length;
    noteCache.delete(oldKey);
  }
}

// Lit une note (ou la resserre depuis le cache si le fichier n'a pas changé).
// null = illisible : la note reste évaluée sur son nom/chemin seulement.
async function loadNote(entry: WalkedEntry): Promise<CachedNote | null> {
  try {
    const stat = await fs.stat(entry.fullPath);
    const cached = noteCache.get(entry.fullPath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached;
    const raw = await fs.readFile(entry.fullPath, 'utf8');
    let data: Record<string, unknown> | undefined;
    let body: string | undefined;
    try {
      ({ data, body } = parseFrontmatter(raw));
    } catch {
      body = raw;
    }
    const note: CachedNote = {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      data,
      body: body ?? raw,
      bodyOffset: body && raw.endsWith(body) ? raw.length - body.length : 0,
    };
    rememberNote(entry.fullPath, note);
    return note;
  } catch {
    return null;
  }
}

// Lectures simultanées sur disque (async : le process main n'est jamais
// bloqué, mais Windows + antivirus rendent chaque ouverture coûteuse).
const READ_CONCURRENCY = 16;

//////// 2. Tags ///////////////////////////////////////////////////////////

// Même règle de limite de mot que TAG_PATTERN dans
// apps/mobile/lib/markdownPlugins.ts (précédé d'un espace/saut de
// ligne/tabulation ou début de texte), reproduite ici en scan global sur
// tout le texte plutôt qu'en règle markdown-it ligne par ligne.
const TAG_PATTERN = /(^|[\s])#([\p{L}\p{N}_-]+)/gu;

function extractTags(text: string): string[] {
  const tags = new Set<string>();
  for (const match of text.matchAll(TAG_PATTERN)) {
    tags.add(match[2].toLowerCase());
  }
  return [...tags];
}

// Vue dédiée aux tags (voir NotesScreen.tsx, bascule Fichiers/Tags) —
// réutilise le même parcours, le même cache de notes et la même extraction
// de tags que la recherche globale (walkAll, loadNote, extractTags) plutôt
// que de dupliquer cette logique. Regroupe par tag (un `#mot-clé` pouvant
// apparaître dans plusieurs notes), trié alphabétiquement.
export async function listTags(vaultPath: string, control?: SliceControl): Promise<TagGroup[]> {
  const tick = createSlicer(control);
  const entries = await walkAll(vaultPath, vaultPath, [], tick);
  const notes = entries.filter((entry) => !entry.isFolder && entry.kind === 'markdown');
  const tagsByNote: string[][] = new Array(notes.length).fill(null).map(() => []);
  let next = 0;
  const worker = async () => {
    while (next < notes.length) {
      const i = next;
      next += 1;
      await tick();
      // Fichier illisible entre le listage et la lecture — ignoré plutôt
      // que de faire échouer tout le chargement pour un seul fichier.
      const note = await loadNote(notes[i]);
      if (note) tagsByNote[i] = extractTags(note.body);
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, notes.length) }, worker));

  const notesByTag = new Map<string, { relPath: string; name: string }[]>();
  notes.forEach((entry, i) => {
    for (const tag of tagsByNote[i]) {
      const list = notesByTag.get(tag) ?? [];
      list.push({ relPath: entry.relPath, name: entry.name });
      notesByTag.set(tag, list);
    }
  });
  return [...notesByTag.entries()]
    .map(([tag, list]) => ({ tag, notes: list }))
    .sort((a, b) => a.tag.localeCompare(b.tag, 'fr'));
}

//////// 3. Recherche dans le contenu ////////////////////////////////////////

function withPropertyFilter(ast: QueryNode | null, options?: SearchOptions): QueryNode | null {
  if (!options?.propertyId) return ast;
  const filter: QueryNode = {
    type: 'property',
    name: options.propertyId,
    value: options.propertyValue?.trim() ? options.propertyValue : null,
  };
  return ast ? { type: 'and', children: [filter, ast] } : filter;
}

const MONTHS_SHORT_FR = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

export type ContentSearchControl = SliceControl & { limit?: number };

export type ContentSearchExtras = { tasks: Task[]; events: CalendarEvent[] };

export async function runContentSearch(
  vaultPath: string,
  query: string,
  options: SearchOptions | undefined,
  extras: ContentSearchExtras,
  control?: ContentSearchControl,
): Promise<SearchResult[]> {
  const parsed = parseSearchQuery((query ?? '').trim());
  const ast = withPropertyFilter(parsed.ast, options);
  if (!ast) return [];
  const fold = { caseSensitive: Boolean(options?.caseSensitive) };
  const needles = queryNeedles(ast);
  const needsContent = queryNeedsContent(ast);
  const tick = createSlicer(control);
  const entries = await walkAll(vaultPath, vaultPath, [], tick);
  // Résultat par entrée, dans l'ordre du parcours (le tri final est stable :
  // à priorité égale, l'ordre du coffre est conservé, comme avant).
  const perEntry: (SearchResult | null)[] = new Array(entries.length).fill(null);

  const evaluate = (entry: WalkedEntry, note: CachedNote | null): SearchResult | null => {
    const hit = matchDocument(
      {
        relPath: entry.relPath,
        name: entry.name,
        fileName: path.basename(entry.fullPath),
        kind: entry.kind,
        body: note?.body,
        bodyOffset: note?.bodyOffset ?? 0,
        properties: note?.data,
      },
      ast,
      fold,
    );
    if (!hit) return null;
    return {
      relPath: entry.relPath,
      name: entry.name,
      kind: entry.kind,
      matchType: hit.matchType,
      snippet: hit.snippet,
      matchCount: hit.matchCount,
      offset: hit.offset,
      needles,
    };
  };

  let next = 0;
  const worker = async () => {
    while (next < entries.length) {
      const i = next;
      next += 1;
      await tick();
      const entry = entries[i];
      const note = needsContent && entry.kind === 'markdown' ? await loadNote(entry) : null;
      perEntry[i] = evaluate(entry, note);
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, entries.length) }, worker));
  const results: SearchResult[] = perEntry.filter((r): r is SearchResult => r !== null);

  for (const task of extras.tasks) {
    await tick();
    const due = typeof task.dueDate === 'string' ? task.dueDate : null;
    const dueLabel = due
      ? (() => {
          const [year, month, day] = due.split('-').map(Number);
          const label = MONTHS_SHORT_FR[month - 1];
          return label ? `${day} ${label} ${year}` : null;
        })()
      : null;
    const extra = [task.description ?? '', due ?? '', dueLabel ? `Échéance : ${dueLabel}` : ''].filter(Boolean).join('\n');
    const hit = matchDocument(
      { relPath: '', name: task.text, fileName: task.text, kind: 'task', body: extra || undefined },
      ast,
      fold,
    );
    if (hit) {
      results.push({
        relPath: '',
        name: task.text,
        kind: 'task',
        matchType: hit.matchType,
        snippet: hit.snippet,
        matchCount: hit.matchCount,
        needles,
        taskId: task.id,
        taskListId: task.listId,
      });
    }
  }
  for (const event of extras.events) {
    await tick();
    const notes = event.notes ?? '';
    const hit = matchDocument(
      { relPath: '', name: event.title, fileName: event.title, kind: 'calendar-event', body: notes || undefined },
      ast,
      fold,
    );
    if (hit) {
      results.push({
        relPath: '',
        name: event.title,
        kind: 'calendar-event',
        matchType: hit.matchType,
        snippet: hit.snippet,
        matchCount: hit.matchCount,
        needles,
        eventId: event.id,
        eventDate: event.date,
      });
    }
  }

  const priority: Record<SearchResult['matchType'], number> = { title: 0, tag: 1, content: 2, property: 3 };
  results.sort((a, b) => priority[a.matchType] - priority[b.matchType]);
  return control?.limit !== undefined ? results.slice(0, control.limit) : results;
}
