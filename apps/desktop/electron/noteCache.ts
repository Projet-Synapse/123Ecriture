//////////////////////////////////////////////////////////////////////////////
//                           ⚡ noteCache.ts                                //
//////////////////////////////////////////////////////////////////////////////
//
// Cache partagé des notes lues côté processus principal Desktop (sans
// dépendance Electron, directement testable sous Vitest).
//
// Avant ce module, seul searchEngine.ts avait un cache : properties.ts,
// occurrences.ts et vaultGatewayCore.ts relisaient séquentiellement toutes
// les notes du coffre depuis le disque à chaque scan/requête.
//
// Invariants :
//   • Validé par (mtimeMs, size) via fs.stat : une modification externe
//     invalide automatiquement l'entrée ; invalidateCachedNote() permet aussi
//     une invalidation immédiate après écriture locale (même milliseconde).
//   • Plafonné en nombre de notes et en caractères (éviction FIFO/LRU douce).
//   • mapNotesBatched() borne la concurrence (16 par défaut) pour ne jamais
//     saturer le disque ni bloquer la boucle d'événements.
//
//////////////////////////////////////////////////////////////////////////////

import fs from 'fs/promises';
import path from 'path';

import { extractWikiLinks } from '../../mobile/lib/graph/linkIndex';
import { parseFrontmatter } from '../../mobile/lib/properties/frontmatter';

export type CachedNote = {
  mtimeMs: number;
  size: number;
  raw: string;
  data: Record<string, unknown> | undefined;
  body: string;
  bodyOffset: number;
  links?: string[];
};

const noteCache = new Map<string, CachedNote>();
const NOTE_CACHE_MAX_NOTES = 20000;
const NOTE_CACHE_MAX_CHARS = 60_000_000;
let noteCacheChars = 0;

export const DEFAULT_NOTE_READ_CONCURRENCY = 16;

export function clearNoteCache(): void {
  noteCache.clear();
  noteCacheChars = 0;
}

export function invalidateCachedNote(fullPath: string): void {
  const key = path.resolve(fullPath);
  const previous = noteCache.get(key);
  if (!previous) return;
  noteCacheChars -= previous.raw.length;
  noteCache.delete(key);
}

export function getNoteCacheSize(): number {
  return noteCache.size;
}

function rememberNote(key: string, note: CachedNote): void {
  const previous = noteCache.get(key);
  if (previous) {
    noteCacheChars -= previous.raw.length;
    noteCache.delete(key);
  }
  noteCache.set(key, note);
  noteCacheChars += note.raw.length;
  for (const oldKey of noteCache.keys()) {
    if (noteCache.size <= NOTE_CACHE_MAX_NOTES && noteCacheChars <= NOTE_CACHE_MAX_CHARS) break;
    if (oldKey === key) continue;
    const old = noteCache.get(oldKey);
    if (old) noteCacheChars -= old.raw.length;
    noteCache.delete(oldKey);
  }
}

export async function loadCachedNote(fullPath: string): Promise<CachedNote | null> {
  const key = path.resolve(fullPath);
  try {
    const stat = await fs.stat(key);
    const cached = noteCache.get(key);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached;
    }
    const raw = await fs.readFile(key, 'utf8');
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
      raw,
      data,
      body: body ?? raw,
      bodyOffset: body && raw.endsWith(body) ? raw.length - body.length : 0,
    };
    rememberNote(key, note);
    return note;
  } catch {
    return null;
  }
}

export function cachedNoteLinks(note: CachedNote): string[] {
  if (!note.links) note.links = extractWikiLinks(note.raw);
  return note.links;
}

export async function mapNotesBatched<T, R>(
  items: readonly T[],
  fn: (item: T, index: number) => Promise<R>,
  concurrency = DEFAULT_NOTE_READ_CONCURRENCY,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx], idx);
    }
  };
  const workerCount = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: workerCount }, worker));
  return results;
}
