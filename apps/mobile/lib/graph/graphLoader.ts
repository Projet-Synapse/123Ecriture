// ✒️ 123ECRITURE — lib/graph/graphLoader.ts — lecture PROGRESSIVE des notes pour la vue graphique
//////////////////////////////////////////////////////////////////////////////
//
// Lit les notes d'un coffre une à une (en parallèle limité), passe le
// contenu de chacune au modèle du graphe (`GraphModel.addLinks`) et prévient
// l'écran par LOTS (`onFlush`) : l'écran affiche donc des liens qui
// apparaissent au fil de la lecture, au lieu d'attendre que les 500 notes
// soient lues (sur Android : minutes, voir graphModel.ts).
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN), testé dans graphLoader.test.ts.
//   • Les notes Markdown passent AVANT les autres (canevas, schémas, code…) :
//     elles portent les [[liens]], et les gros fichiers non texte ne doivent
//     pas retarder les liens visibles. La limite (500) s'applique dans cet
//     ordre, sinon dans celui de l'arborescence.
//   • Une lecture qui échoue OU qui dépasse `readTimeoutMs` compte comme
//     « illisible » (contenu vide) : elle ne bloque jamais la suite, et le
//     nombre d'illisibles est remonté à l'écran (aucune erreur avalée).
//   • Annulable : après `signal.abort()`, plus aucune lecture n'est lancée
//     et plus aucun rappel n'est appelé.
//   • Les lots sont émis au plus toutes les `flushMs` (défaut 150 ms) et
//     une dernière fois à la fin : on ne redessine pas à chaque note.
//
//////////////////////////////////////////////////////////////////////////////

import type { GraphEdge, GraphModel } from './graphModel';

export const MAX_GRAPH_NOTES = 500;
export const GRAPH_READ_CONCURRENCY = 12;
export const GRAPH_READ_TIMEOUT_MS = 20_000;
export const GRAPH_FLUSH_MS = 150;

export type GraphReadPlan = {
  notes: { relPath: string; kind: VaultEntryKind }[];
  // Notes du coffre au total (au-delà de la limite, elles restent des nœuds
  // mais leurs liens ne sont pas lus).
  total: number;
  truncated: boolean;
};

export function planGraphReads(tree: VaultTreeNode[], limit = MAX_GRAPH_NOTES): GraphReadPlan {
  const all: { relPath: string; kind: VaultEntryKind }[] = [];
  const walk = (items: VaultTreeNode[]) => {
    for (const item of items) {
      if (item.type === 'folder') walk(item.children ?? []);
      else all.push({ relPath: item.relPath, kind: item.kind });
    }
  };
  walk(tree);
  const markdown = all.filter((n) => n.kind === 'markdown');
  const others = all.filter((n) => n.kind !== 'markdown');
  const ordered = [...markdown, ...others];
  return { notes: ordered.slice(0, limit), total: all.length, truncated: all.length > limit };
}

export type GraphLoadProgress = { done: number; total: number; failed: number };

export type GraphLoadFlush = {
  // Arêtes nouvelles depuis le lot précédent.
  edges: GraphEdge[];
  progress: GraphLoadProgress;
  final: boolean;
};

export type GraphLoadOptions = {
  readNote: (relPath: string) => Promise<string>;
  onFlush: (flush: GraphLoadFlush) => void;
  // Appelé pour chaque note lue (contenu '' si illisible) — sert aux
  // groupes de couleurs qui interrogent le contenu.
  onContent?: (relPath: string, content: string) => void;
  signal?: AbortSignal;
  concurrency?: number;
  readTimeoutMs?: number;
  flushMs?: number;
  now?: () => number;
};

function readWithTimeout(read: () => Promise<string>, timeoutMs: number): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Lecture trop longue (> ${Math.round(timeoutMs / 1000)} s)`)), timeoutMs);
    read().then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

export async function loadGraphLinks(model: GraphModel, plan: GraphReadPlan, options: GraphLoadOptions): Promise<GraphLoadProgress> {
  const {
    readNote,
    onFlush,
    onContent,
    signal,
    concurrency = GRAPH_READ_CONCURRENCY,
    readTimeoutMs = GRAPH_READ_TIMEOUT_MS,
    flushMs = GRAPH_FLUSH_MS,
    now = Date.now,
  } = options;
  const progress: GraphLoadProgress = { done: 0, total: plan.notes.length, failed: 0 };
  let pending: GraphEdge[] = [];
  let lastFlush = now();

  const flush = (final: boolean) => {
    if (signal?.aborted) return;
    const edges = pending;
    pending = [];
    lastFlush = now();
    onFlush({ edges, progress: { ...progress }, final });
  };

  let next = 0;
  const worker = async () => {
    while (!signal?.aborted) {
      const index = next;
      if (index >= plan.notes.length) return;
      next += 1;
      const { relPath } = plan.notes[index];
      let content = '';
      try {
        content = await readWithTimeout(() => readNote(relPath), readTimeoutMs);
      } catch {
        progress.failed += 1;
      }
      if (signal?.aborted) return;
      progress.done += 1;
      onContent?.(relPath, content);
      if (content) pending.push(...model.addLinks(relPath, content));
      if (now() - lastFlush >= flushMs) flush(false);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, plan.notes.length)) }, worker));
  flush(true);
  return progress;
}
