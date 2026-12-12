// ✒️ 123ECRITURE — lib/mentions/mentionFinder.ts — chercher les mentions non liées dans tout le coffre
//////////////////////////////////////////////////////////////////////////////
//
// Moteur des « Mentions non liées » (occurrences et notes). Il s'appuie sur
// l'index des liens (lib/linkIndex), qui retient pour chaque note
// l'ensemble de ses mots (lib/mentions/wordIndex.ts) :
//   1. PRÉ-FILTRE : seules les notes dont l'ensemble de mots contient tous
//      les mots d'un des termes cherchés sont retenues — quelques dizaines
//      sur des milliers, sans lire aucun fichier ;
//   2. VÉRIFICATION : ces notes-là sont lues (par tranches de ~8 ms, 4 en
//      parallèle, rendant la main à l'interface) et analysées par
//      mentionScan.ts (frontières de mots, exclusions de code et de liens).
//
// Invariants du fichier :
//   • Ne lit que via `readNote` ; n'écrit JAMAIS rien.
//   • Cache par note ET par recherche, indexé par l'objet d'entrée de
//     l'index : dès qu'une note est relue ou modifiée depuis l'éditeur,
//     l'index la remplace par une nouvelle entrée et son ancien résultat
//     est abandonné tout seul (mise à jour incrémentale) ; une nouvelle
//     définition de mots-clés change la clé de recherche (invalidation).
//   • `complete: false` tant que l'index n'a pas lu toutes les notes (résultat
//     partiel signalé à l'utilisatrice, jamais présenté comme complet).
//   • Une lecture qui échoue ignore la note, sans erreur.
//   • Annulable (AbortSignal) : lève SearchAbortedError.
//
//////////////////////////////////////////////////////////////////////////////

import { createSlicer, yieldToEventLoop, type SliceControl } from '../search/yieldToEventLoop';
import type { IndexEntry, IndexNote } from '../linkIndex/vaultLinkIndex';
import { compileMentionMatcher, scanNote, type MentionExcerpt, type NoteScan } from './mentionScan';
import { decodeWordSet, hasAllHashes, termHashes } from './wordIndex';

export type MentionQuery = {
  id: string;
  name: string;
  keywords: readonly string[];
  // Occurrences : nom cherché sous la forme {{nom}} (mentions déjà liées).
  linkedName?: string;
  // Note dont on cherche les mentions : exclue de la recherche.
  excludePath?: string;
};

export type MentionSource = {
  entries: ReadonlyMap<string, IndexEntry>;
  files: readonly IndexNote[];
};

export type NoteMentions = { relPath: string; count: number; excerpts: MentionExcerpt[]; linked: number };

export type MentionResult = {
  // Notes avec au moins une mention non liée, la plus fournie d'abord.
  unlinked: NoteMentions[];
  // Notes avec au moins un {{nom}} déjà lié (occurrences).
  linked: NoteMentions[];
  unlinkedTotal: number;
  linkedTotal: number;
  // Notes retenues par le pré-filtre / effectivement analysées.
  candidates: number;
  scanned: number;
  // Faux tant que des notes ne sont pas encore dans l'index.
  complete: boolean;
};

const CACHE_SIGNATURES = 12;
const DEFAULT_CONCURRENCY = 4;

export function searchKey(query: MentionQuery): string {
  return JSON.stringify([query.keywords.map((k) => k.normalize('NFC').toLowerCase()), query.linkedName?.normalize('NFC').toLowerCase() ?? null]);
}

export function createMentionFinder(options: { concurrency?: number; sliceMs?: number } = {}) {
  const caches = new Map<string, WeakMap<IndexEntry, NoteScan>>();
  const decoded = new WeakMap<IndexEntry, Uint32Array>();

  const cacheFor = (key: string) => {
    let cache = caches.get(key);
    if (cache) {
      caches.delete(key);
    } else {
      cache = new WeakMap();
      if (caches.size >= CACHE_SIGNATURES) caches.delete(caches.keys().next().value as string);
    }
    caches.set(key, cache);
    return cache;
  };

  const wordsOf = (entry: IndexEntry): Uint32Array | null => {
    if (typeof entry.words !== 'string') return null;
    let set = decoded.get(entry);
    if (!set) {
      set = decodeWordSet(entry.words);
      decoded.set(entry, set);
    }
    return set;
  };

  const api = {
    // Notes dont l'ensemble de mots permet une mention (sans lire de fichier).
    candidatesFor(query: MentionQuery, source: MentionSource): { paths: string[]; missing: number } {
      const groups = [...query.keywords, ...(query.linkedName ? [query.linkedName] : [])].map(termHashes).filter((g) => g.length > 0);
      const paths: string[] = [];
      let missing = 0;
      if (groups.length === 0) return { paths, missing };
      for (const file of source.files) {
        if (file.kind !== 'markdown' || file.relPath === query.excludePath || file.relPath.startsWith('.trash/')) continue;
        const entry = source.entries.get(file.relPath);
        const words = entry ? wordsOf(entry) : null;
        if (!entry || !words) {
          missing += 1;
          continue;
        }
        if (groups.some((g) => hasAllHashes(words, g))) paths.push(file.relPath);
      }
      return { paths, missing };
    },

    async find(
      query: MentionQuery,
      source: MentionSource,
      readNote: (relPath: string) => Promise<string>,
      control: SliceControl & { onProgress?: (done: number, total: number) => void } = {},
    ): Promise<MentionResult> {
      const matcher = compileMentionMatcher({ id: query.id, name: query.name, keywords: query.keywords });
      const cache = cacheFor(searchKey(query));
      const { paths, missing } = api.candidatesFor(query, source);
      const results = new Map<string, NoteScan>();
      const toRead: string[] = [];
      for (const relPath of paths) {
        const entry = source.entries.get(relPath);
        const hit = entry ? cache.get(entry) : undefined;
        if (hit) results.set(relPath, hit);
        else toRead.push(relPath);
      }
      const total = toRead.length;
      let done = 0;
      const tick = createSlicer({ signal: control.signal, sliceMs: control.sliceMs ?? options.sliceMs });
      const queue = [...toRead];
      const worker = async () => {
        for (let relPath = queue.shift(); relPath !== undefined; relPath = queue.shift()) {
          const entry = source.entries.get(relPath);
          let content: string | null = null;
          try {
            content = await readNote(relPath);
          } catch {
            content = null;
          }
          if (control.signal?.aborted) return;
          if (content !== null && entry) {
            const scan = scanNote(content, matcher, query.linkedName);
            cache.set(entry, scan);
            results.set(relPath, scan);
          }
          done += 1;
          control.onProgress?.(done, total);
          await tick();
        }
      };
      if (total > 0) {
        await Promise.all(Array.from({ length: Math.min(options.concurrency ?? DEFAULT_CONCURRENCY, total) }, worker));
        if (control.signal?.aborted) await tick();
      } else {
        await yieldToEventLoop();
      }
      const unlinked: NoteMentions[] = [];
      const linked: NoteMentions[] = [];
      let unlinkedTotal = 0;
      let linkedTotal = 0;
      for (const [relPath, scan] of results) {
        const row: NoteMentions = { relPath, count: scan.count, excerpts: scan.excerpts, linked: scan.linked };
        if (scan.count > 0) {
          unlinked.push(row);
          unlinkedTotal += scan.count;
        }
        if (scan.linked > 0) {
          linked.push(row);
          linkedTotal += scan.linked;
        }
      }
      unlinked.sort((a, b) => b.count - a.count || a.relPath.localeCompare(b.relPath));
      linked.sort((a, b) => b.linked - a.linked || a.relPath.localeCompare(b.relPath));
      return { unlinked, linked, unlinkedTotal, linkedTotal, candidates: paths.length, scanned: results.size, complete: missing === 0 };
    },
  };
  return api;
}

export type MentionFinder = ReturnType<typeof createMentionFinder>;
