// ✒️ 123ECRITURE — lib/mentions/index.ts — les mentions non liées de l'app (instance unique + hook)
//////////////////////////////////////////////////////////////////////////////
//
// Instance PARTAGÉE du moteur (mentionFinder.ts, avec son cache) et hook
// `useMentions` : relance la recherche quand la requête change, quand
// l'index des liens est mis à jour (fin d'indexation, synchro entrante,
// renommage…) ou, 1,5 s après la dernière frappe, quand une note est
// modifiée dans l'éditeur. Une recherche obsolète est annulée.
//
// Invariants du fichier :
//   • Lecture seule : ce hook n'écrit jamais dans le coffre.
//   • Tant que l'index lit le coffre (`progress.running`), on ne relance pas à
//     chaque lot : une recherche partielle (marquée incomplète) au début, la
//     recherche complète à la fin.
//   • Sans requête (`null`), aucun travail : section repliée = coût nul.
//
//////////////////////////////////////////////////////////////////////////////

import { useCallback, useEffect, useRef, useState } from 'react';

import { useVaultLinkIndex, vaultLinkIndex } from '../linkIndex';
import { createMentionFinder, searchKey, type MentionQuery, type MentionResult } from './mentionFinder';

export const mentionFinder = createMentionFinder();

export const MENTIONS_TEXT_DEBOUNCE_MS = 1500;

export type MentionsState = {
  result: MentionResult | null;
  // Une recherche est en cours (le résultat affiché est peut-être périmé).
  running: boolean;
  progress: { done: number; total: number } | null;
  error: string | null;
  indexProgress: { done: number; total: number; running: boolean };
  refresh: () => void;
};

export function useMentions(query: MentionQuery | null, readNote: (relPath: string) => Promise<string>): MentionsState {
  const index = useVaultLinkIndex();
  const [textTick, setTextTick] = useState(0);
  const [refreshTick, setRefreshTick] = useState(0);
  const [done, setDone] = useState<{ token: string; result: MentionResult | null; error: string | null } | null>(null);
  const [progress, setProgress] = useState<{ token: string; done: number; total: number } | null>(null);
  const queryRef = useRef(query);
  const readRef = useRef(readNote);
  useEffect(() => {
    queryRef.current = query;
    readRef.current = readNote;
  });

  const active = query !== null;
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = vaultLinkIndex.subscribeText(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setTextTick((t) => t + 1), MENTIONS_TEXT_DEBOUNCE_MS);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [active]);

  const key = query ? `${query.id}|${query.excludePath ?? ''}|${query.name}|${searchKey(query)}` : null;
  const token = key === null ? null : `${key}|${index.progress.running ? 'indexation' : index.version}|${index.vaultKey}|${textTick}|${refreshTick}`;

  useEffect(() => {
    const q = queryRef.current;
    if (!q || token === null) return;
    const controller = new AbortController();
    mentionFinder
      .find(q, vaultLinkIndex.getSnapshot(), (relPath) => readRef.current(relPath), {
        signal: controller.signal,
        onProgress: (d, total) => setProgress({ token, done: d, total }),
      })
      .then((result) => {
        if (!controller.signal.aborted) setDone({ token, result, error: null });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        console.error('[mentions] échec de la recherche :', error);
        setDone({ token, result: null, error: error instanceof Error ? error.message : String(error) });
      });
    return () => controller.abort();
  }, [token]);

  const refresh = useCallback(() => setRefreshTick((t) => t + 1), []);
  const fresh = token !== null && done?.token === token;
  return {
    result: active ? (done?.result ?? null) : null,
    running: active && !fresh,
    progress: progress && progress.token === token && !fresh ? { done: progress.done, total: progress.total } : null,
    error: active && done?.error && fresh ? done.error : null,
    indexProgress: index.progress,
    refresh,
  };
}
