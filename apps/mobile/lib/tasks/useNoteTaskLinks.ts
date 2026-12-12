import { useCallback, useEffect, useRef, useState } from 'react';

import { sanitizeLinkedNotes, summarizeNoteTasks, type NoteTasksEntry } from './taskNoteLinks';

// ✒️ 123ECRITURE — lib/tasks/useNoteTaskLinks.ts — listes de tâches associées à la note ouverte
//////////////////////////////////////////////////////////////////////////////
//
// Lit `.123ecriture/tasklists.json` et `.123ecriture/tasks.json` (même
// lecture directe que l'écran Tâches, voir TasksScreen) pour la note
// ouverte : listes associées, leurs tâches, tâches restantes (badge ☑).
//
// LECTURE SEULE, volontairement sans passer par window.taskLists.list() :
// ce pont crée la liste par défaut au premier accès (migration paresseuse),
// donc ouvrir une note dans un coffre qui n'a jamais eu de tâches y aurait
// écrit un fichier. Ici, rien n'est écrit tant qu'on ne modifie rien.
// tasks.json n'est lu que si la note a au moins une liste associée.
//
//////////////////////////////////////////////////////////////////////////////

const LISTS_FILE = '.123ecriture/tasklists.json';
const TASKS_FILE = '.123ecriture/tasks.json';

async function readJsonFile(vault: VaultBridge, relPath: string): Promise<unknown> {
  try {
    return JSON.parse(await vault.readNote(relPath));
  } catch {
    // Absent, illisible ou en cours d'écriture : état vide (jamais d'erreur
    // affichée pour un simple badge).
    return null;
  }
}

export function parseTaskLists(value: unknown): TaskList[] {
  const raw = (value as { lists?: unknown } | null)?.lists;
  if (!Array.isArray(raw)) return [];
  const out: TaskList[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const list = entry as TaskList;
    if (typeof list.id !== 'string' || !list.id || typeof list.name !== 'string') continue;
    out.push({ ...list, ...(list.linkedNotes ? { linkedNotes: sanitizeLinkedNotes(list.linkedNotes) } : {}) });
  }
  return out;
}

export function parseTasks(value: unknown): Task[] {
  if (!Array.isArray(value)) return [];
  return (value as Task[])
    .filter((task) => task && typeof task.id === 'string' && typeof task.listId === 'string')
    .map((task) => ({ ...task, subtasks: task.subtasks ?? [], attachments: task.attachments ?? [], description: task.description ?? '' }));
}

export type NoteTaskLinks = {
  // Toutes les listes (non-dossiers) du coffre — pour « Associer une liste… ».
  allLists: TaskList[];
  entries: NoteTasksEntry<TaskList, Task>[];
  remaining: number;
  loaded: boolean;
  reload: () => Promise<void>;
};

const EMPTY: Omit<NoteTaskLinks, 'reload'> = { allLists: [], entries: [], remaining: 0, loaded: false };

export function useNoteTaskLinks(relPath: string | null): NoteTaskLinks {
  const [state, setState] = useState<Omit<NoteTaskLinks, 'reload'>>(EMPTY);
  const requestId = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    const vault = typeof window !== 'undefined' ? window.vault : undefined;
    const id = ++requestId.current;
    if (!vault || !relPath) {
      if (mounted.current) setState({ ...EMPTY, loaded: true });
      return;
    }
    const lists = parseTaskLists(await readJsonFile(vault, LISTS_FILE)).filter((list) => !list.isFolder);
    const linked = lists.some((list) => (list.linkedNotes?.length ?? 0) > 0);
    const tasks = linked ? parseTasks(await readJsonFile(vault, TASKS_FILE)) : [];
    // Une lecture plus récente (autre note, autre action) a pris le relais.
    if (id !== requestId.current || !mounted.current) return;
    const summary = summarizeNoteTasks(lists, tasks, relPath);
    setState({ allLists: lists, entries: summary.entries, remaining: summary.remaining, loaded: true });
  }, [relPath]);

  useEffect(() => {
    // Léger différé : feuilleter les notes vite ne déclenche pas une lecture
    // de fichiers (SAF sur Android) par note traversée.
    const timer = setTimeout(() => {
      void reload();
    }, 120);
    const unsubscribe = typeof window !== 'undefined' ? window.taskLists?.onChanged?.(() => void reload()) : undefined;
    return () => {
      clearTimeout(timer);
      unsubscribe?.();
    };
  }, [reload]);

  return { ...state, reload };
}
