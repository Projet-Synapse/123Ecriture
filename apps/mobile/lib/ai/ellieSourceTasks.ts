// ✒️ 123ECRITURE — lib/ai/ellieSourceTasks.ts — tâches et calendrier pour Ellie (lecture seule)
//////////////////////////////////////////////////////////////////////////////
//
// Deux outils d'Ellie :
//   • list_tasks  — lister / filtrer les tâches (liste, statut, échéance,
//                   note liée, mot) ;
//   • list_events — évènements du calendrier sur une période.
// Module PUR : on lui donne le TEXTE brut de `.123ecriture/tasks.json`,
// `tasklists.json`, `events.json` ; il rend du texte COMPACT pour un petit
// modèle (une ligne par élément, premier ligne = résumé chiffré).
//
// Pourquoi lire les fichiers plutôt que window.tasks.list() : le pont ne
// renvoie que la liste ACTIVE ; en changer pour lire les autres serait un
// effet de bord (Ellie est en lecture seule). Les fichiers sont lus tels
// quels, tolérants (JSON absent, champs manquants, tâches sans liste).
//
// Invariants du fichier :
//   • Aucune écriture, aucune dépendance React/Electron (ellieSourceTasks.test.ts).
//   • Verrous / dossiers autorisés : une tâche ou un évènement n'est pas un
//     fichier, mais son texte peut citer une note par [[Nom]]. Un lien vers
//     une note CACHÉE (verrou, dossier non autorisé) est remplacé par
//     « [note privée] » (maskHiddenLinks) ; jamais ses liens ni son chemin.
//   • `now` est un paramètre : tests déterministes. Les dates sont des
//     JOURS locaux AAAA-MM-JJ (comme l'application), jamais des instants.
//   • Sorties bornées (limit, textes tronqués) : le contexte d'un 7B est petit.
//
// SOMMAIRE :
//   1. Lecture tolérante des fichiers
//   2. Liens vers des notes (masquage, note liée)
//   3. Outil list_tasks
//   4. Outil list_events
//
//////////////////////////////////////////////////////////////////////////////

import { shiftIsoDate, compareTimes, toIsoDate, normalizeTimeInput } from '../calendar/calendarDates';
import { extractWikiLinks } from '../graph/linkIndex';
import type { WikilinkResolver } from '../notes/wikilinkResolution';
import { compareByDueDate, dueDateStatus, formatDueDate, normalizeDueDateInput } from '../tasks/taskDueDates';

export const TASKS_FILE = '.123ecriture/tasks.json';
export const TASK_LISTS_FILE = '.123ecriture/tasklists.json';
export const EVENTS_FILE = '.123ecriture/events.json';

export const TASKS_DEFAULT_LIMIT = 15;
export const TASKS_MAX_LIMIT = 40;
export const EVENTS_DEFAULT_LIMIT = 25;
export const EVENTS_MAX_LIMIT = 60;
const TEXT_MAX = 140;
const DESCRIPTION_MAX = 120;
const NOTES_MAX = 160;

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function limitOf(value: unknown, fallback: number, max: number): number {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? Math.min(max, n) : fallback;
}

//////// 1. Lecture tolérante des fichiers ///////////////////////////////////

export type EllieTask = {
  id: string;
  text: string;
  done: boolean;
  listId: string;
  listName: string;
  description: string;
  dueDate: string | null;
  subtasks: { text: string; done: boolean }[];
  attachments: { relPath: string; name: string }[];
};

export type EllieTaskList = { id: string; name: string; path: string };

function parseJson(raw: string | null | undefined): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

export function parseTasksData(rawTasks: string | null | undefined, rawLists: string | null | undefined): { tasks: EllieTask[]; lists: EllieTaskList[] } {
  const listsJson = parseJson(rawLists) as { lists?: unknown } | null;
  const entries = Array.isArray(listsJson?.lists) ? (listsJson?.lists as Record<string, unknown>[]) : [];
  const byId = new Map<string, Record<string, unknown>>();
  for (const l of entries) if (l && typeof l === 'object' && str(l.id)) byId.set(str(l.id), l);
  const pathOf = (id: string): string => {
    const names: string[] = [];
    const seen = new Set<string>();
    for (let cur: string | undefined = id; cur && !seen.has(cur); ) {
      seen.add(cur);
      const l = byId.get(cur);
      if (!l) break;
      names.unshift(str(l.name) || 'Sans nom');
      cur = str(l.folderId) || undefined;
    }
    return names.join(' / ');
  };
  const lists: EllieTaskList[] = entries
    .filter((l) => l && typeof l === 'object' && str(l.id) && l.isFolder !== true)
    .map((l) => ({ id: str(l.id), name: str(l.name) || 'Sans nom', path: pathOf(str(l.id)) }));
  const defaultList = lists[0];

  const rawArray = parseJson(rawTasks);
  const tasks: EllieTask[] = [];
  if (Array.isArray(rawArray)) {
    for (const item of rawArray) {
      if (!item || typeof item !== 'object') continue;
      const t = item as Record<string, unknown>;
      const text = str(t.text).trim();
      if (!text) continue;
      const listId = str(t.listId) || defaultList?.id || '';
      const list = lists.find((l) => l.id === listId);
      tasks.push({
        id: str(t.id),
        text,
        done: t.done === true,
        listId,
        listName: list?.path ?? defaultList?.path ?? '',
        description: str(t.description),
        dueDate: /^\d{4}-\d{2}-\d{2}$/.test(str(t.dueDate)) ? str(t.dueDate) : null,
        subtasks: Array.isArray(t.subtasks)
          ? (t.subtasks as Record<string, unknown>[])
              .filter((s) => s && typeof s === 'object' && str(s.text))
              .map((s) => ({ text: str(s.text), done: s.done === true }))
          : [],
        attachments: Array.isArray(t.attachments)
          ? (t.attachments as Record<string, unknown>[])
              .filter((a) => a && typeof a === 'object' && str(a.relPath))
              .map((a) => ({ relPath: str(a.relPath), name: str(a.name) || str(a.relPath).split('/').pop() || '' }))
          : [],
      });
    }
  }
  return { tasks, lists };
}

export type EllieEvent = { id: string; title: string; date: string; time: string | null; allDay: boolean; notes: string };

export function parseEvents(raw: string | null | undefined): EllieEvent[] {
  const data = parseJson(raw);
  if (!Array.isArray(data)) return [];
  const out: EllieEvent[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const e = item as Record<string, unknown>;
    const title = str(e.title).trim();
    const date = str(e.date);
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const allDay = e.allDay === true;
    out.push({ id: str(e.id), title, date, time: allDay ? null : normalizeTimeInput(str(e.time)) ?? null, allDay, notes: str(e.notes) });
  }
  return out;
}

//////// 2. Liens vers des notes (masquage, note liée) ///////////////////////

export type NoteLinkContext = {
  // Toutes les notes du coffre (même cachées) : sert à RECONNAÎTRE un lien caché.
  resolveAll: WikilinkResolver['resolve'];
  // relPath des notes que l'IA a le droit de voir.
  visible: ReadonlySet<string>;
};

const LINK_RE = /\[\[([^\]]+)\]\]/g;

// Remplace les [[liens]] vers une note cachée ; garde les autres tels quels.
export function maskHiddenLinks(text: string, ctx: NoteLinkContext): string {
  return text.replace(LINK_RE, (whole, inner: string) => {
    const hit = ctx.resolveAll(inner);
    if (hit && hit !== 'self' && !ctx.visible.has(hit.relPath)) return '[note privée]';
    return whole;
  });
}

// Notes VISIBLES citées par `texts` (dans l'ordre, sans doublon).
export function visibleLinkedNotes(texts: readonly string[], ctx: NoteLinkContext): { relPath: string; name: string }[] {
  const out = new Map<string, string>();
  for (const text of texts) {
    for (const raw of extractWikiLinks(text)) {
      const hit = ctx.resolveAll(raw);
      if (hit && hit !== 'self' && ctx.visible.has(hit.relPath) && !out.has(hit.relPath)) out.set(hit.relPath, hit.name);
    }
  }
  return [...out].map(([relPath, name]) => ({ relPath, name }));
}

//////// 3. Outil list_tasks /////////////////////////////////////////////////

const WEEKDAYS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];

export function dayLabelFr(dateIso: string, today: Date): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  return `${WEEKDAYS[new Date(y, m - 1, d).getDay()]} ${formatDueDate(dateIso, today)}`;
}

function foldText(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2018\u2019]/g, "'").toLowerCase();
}

function linkLabel(notes: { name: string }[]): string {
  const shown = notes.slice(0, 3).map((n) => `[[${n.name}]]`).join(' ');
  return notes.length > 3 ? `${shown} +${notes.length - 3}` : shown;
}

export const LIST_TASKS_DESCRIPTION =
  'Liste les tâches de l’utilisatrice (toutes ses listes), en lecture seule. Filtres facultatifs : list (nom de liste), status (open = à faire, défaut ; done ; all), ' +
  'due (overdue = en retard ; today ; tomorrow ; week = 7 prochains jours ; none = sans échéance ; ou une date AAAA-MM-JJ), note (nom d’une note citée ou jointe), query (mot dans le texte).';

export const LIST_TASKS_SCHEMA = {
  type: 'object',
  properties: {
    list: { type: 'string', description: 'Nom (ou début du nom) d’une liste de tâches.' },
    status: { type: 'string', enum: ['open', 'done', 'all'], description: 'open = à faire (défaut), done = terminées, all = toutes.' },
    due: { type: 'string', description: 'overdue, today, tomorrow, week, none, ou une date AAAA-MM-JJ.' },
    note: { type: 'string', description: 'Nom ou chemin d’une note : tâches qui la citent en [[lien]] ou la joignent.' },
    query: { type: 'string', description: 'Mot ou expression cherchée dans le texte, la description ou les sous-tâches.' },
    limit: { type: 'number', description: `Nombre maximum de tâches (défaut ${TASKS_DEFAULT_LIMIT}, max ${TASKS_MAX_LIMIT}).` },
  },
};

export type TaskToolInput = {
  args: Record<string, unknown>;
  tasks: EllieTask[];
  lists: EllieTaskList[];
  now: Date;
  links: NoteLinkContext;
  // Résout un nom / chemin de note VISIBLE (null = introuvable ou cachée).
  resolveVisibleNote: (raw: string) => { relPath: string; name: string } | null;
};

export function runListTasks(input: TaskToolInput): { text: string; isError: boolean } {
  const { args, now } = input;
  const today = toIsoDate(now);
  const status = ['open', 'done', 'all'].includes(str(args.status).toLowerCase()) ? str(args.status).toLowerCase() : 'open';
  const listQuery = foldText(str(args.list).trim());
  const dueRaw = str(args.due).trim().toLowerCase();
  const noteRaw = str(args.note).trim();
  const queryRaw = foldText(str(args.query).trim());
  const limit = limitOf(args.limit, TASKS_DEFAULT_LIMIT, TASKS_MAX_LIMIT);
  const lists = input.lists;

  const listsLine = (): string => {
    const counts = lists.map((l) => `${l.path} (${input.tasks.filter((t) => t.listId === l.id && !t.done).length} à faire)`);
    return counts.length > 0 ? `Listes : ${counts.slice(0, 12).join(', ')}${counts.length > 12 ? '…' : ''}` : '';
  };

  let matchingListIds: Set<string> | null = null;
  if (listQuery) {
    const found = lists.filter((l) => foldText(l.path).includes(listQuery) || foldText(l.name).includes(listQuery));
    if (found.length === 0) return { text: `Liste introuvable : « ${clip(str(args.list), 60)} ».\n${listsLine()}`.trim(), isError: false };
    matchingListIds = new Set(found.map((l) => l.id));
  }

  type DueMode = 'overdue' | 'today' | 'tomorrow' | 'week' | 'none' | 'date';
  const parseDue = (): { mode: DueMode; date: string | null } | null | 'invalid' => {
    if (!dueRaw) return null;
    if (['overdue', 'today', 'tomorrow', 'week', 'none'].includes(dueRaw)) return { mode: dueRaw as DueMode, date: null };
    const normalized = normalizeDueDateInput(dueRaw);
    return normalized ? { mode: 'date', date: normalized } : 'invalid';
  };
  const dueParsed = parseDue();
  if (dueParsed === 'invalid') return { text: 'Paramètre « due » invalide : overdue, today, tomorrow, week, none ou AAAA-MM-JJ.', isError: true };
  const dueMode = dueParsed?.mode ?? null;
  const dueDate = dueParsed?.date ?? null;

  let noteFilter: { relPath: string; name: string } | null = null;
  if (noteRaw) {
    noteFilter = input.resolveVisibleNote(noteRaw);
    if (!noteFilter) return { text: `Note introuvable ou inaccessible : « ${clip(noteRaw, 80)} ».`, isError: false };
  }

  const dueOk = (task: EllieTask): boolean => {
    if (!dueMode) return true;
    if (dueMode === 'none') return task.dueDate === null;
    if (task.dueDate === null) return false;
    if (dueMode === 'overdue') return dueDateStatus(task.dueDate, now) === 'overdue';
    if (dueMode === 'today') return task.dueDate === today;
    if (dueMode === 'tomorrow') return task.dueDate === shiftIsoDate(today, 1);
    if (dueMode === 'week') return task.dueDate >= today && task.dueDate <= shiftIsoDate(today, 6);
    return task.dueDate === dueDate;
  };

  const linkedOf = (task: EllieTask) =>
    visibleLinkedNotes([task.text, task.description, ...task.subtasks.map((s) => s.text)], input.links);

  const candidates = input.tasks.filter((t) => {
    if (status === 'open' && t.done) return false;
    if (status === 'done' && !t.done) return false;
    if (matchingListIds && !matchingListIds.has(t.listId)) return false;
    if (!dueOk(t)) return false;
    if (queryRaw && !foldText(`${t.text} ${t.description} ${t.subtasks.map((s) => s.text).join(' ')}`).includes(queryRaw)) return false;
    if (noteFilter) {
      const inLinks = linkedOf(t).some((n) => n.relPath === noteFilter?.relPath);
      const inAttach = t.attachments.some((a) => a.relPath === noteFilter?.relPath);
      if (!inLinks && !inAttach) return false;
    }
    return true;
  });
  candidates.sort((a, b) => compareByDueDate(a.dueDate, b.dueDate));

  const filters: string[] = [];
  if (matchingListIds) filters.push(`liste « ${clip(str(args.list), 40)} »`);
  if (dueRaw) filters.push(`échéance ${dueRaw}`);
  if (noteFilter) filters.push(`note [[${noteFilter.name}]]`);
  if (queryRaw) filters.push(`mot « ${clip(str(args.query), 40)} »`);
  const statusLabel = status === 'open' ? 'à faire' : status === 'done' ? 'terminée(s)' : 'au total';
  const totalOpen = input.tasks.filter((t) => !t.done).length;
  const head = `Tâches : ${candidates.length} ${statusLabel}${filters.length ? ` (${filters.join(', ')})` : ''}, sur ${input.tasks.length} (dont ${totalOpen} à faire). Aujourd’hui : ${dayLabelFr(today, now)}`;
  if (candidates.length === 0) {
    return { text: [head, input.tasks.length === 0 ? 'Aucune tâche dans le coffre.' : listsLine()].filter(Boolean).join('\n'), isError: false };
  }

  const lines = candidates.slice(0, limit).map((t) => {
    const parts: string[] = [];
    const st = t.done ? null : dueDateStatus(t.dueDate, now);
    if (t.dueDate) parts.push(`${st === 'overdue' ? '⚠ en retard · ' : ''}${dayLabelFr(t.dueDate, now)}`);
    parts.push(`${t.done ? '[x]' : '[ ]'} ${clip(maskHiddenLinks(t.text, input.links), TEXT_MAX)}`);
    if (t.listName && lists.length > 1) parts.push(`liste ${t.listName}`);
    if (t.subtasks.length > 0) parts.push(`sous-tâches ${t.subtasks.filter((s) => s.done).length}/${t.subtasks.length}`);
    const linked = linkedOf(t);
    if (linked.length > 0) parts.push(`notes ${linkLabel(linked)}`);
    const files = t.attachments.slice(0, 2).map((a) => a.name).filter(Boolean);
    if (files.length > 0) parts.push(`📎 ${files.join(', ')}${t.attachments.length > 2 ? '…' : ''}`);
    const desc = t.description.trim() ? `\n    ${clip(maskHiddenLinks(t.description, input.links), DESCRIPTION_MAX)}` : '';
    return `- ${parts.join(' — ')}${desc}`;
  });
  if (candidates.length > limit) lines.push(`… +${candidates.length - limit} autre(s) : précise list, due, note ou query.`);
  return { text: [head, ...lines].join('\n'), isError: false };
}

//////// 4. Outil list_events ////////////////////////////////////////////////

export const LIST_EVENTS_DESCRIPTION =
  'Liste les évènements du calendrier de l’utilisatrice sur une période, en lecture seule. period : today, tomorrow, week (lundi à dimanche de cette semaine), next_week, month (ce mois-ci), next_7_days (défaut). ' +
  'Ou from / to : dates AAAA-MM-JJ (un seul jour si to est omis). query : mot dans le titre ou les notes.';

export const LIST_EVENTS_SCHEMA = {
  type: 'object',
  properties: {
    period: { type: 'string', enum: ['today', 'tomorrow', 'week', 'next_week', 'month', 'next_7_days'], description: 'Période prédéfinie (défaut next_7_days).' },
    from: { type: 'string', description: 'Premier jour AAAA-MM-JJ (remplace period).' },
    to: { type: 'string', description: 'Dernier jour AAAA-MM-JJ (par défaut le même jour que from).' },
    query: { type: 'string', description: 'Mot cherché dans le titre ou les notes de l’évènement.' },
    limit: { type: 'number', description: `Nombre maximum d’évènements (défaut ${EVENTS_DEFAULT_LIMIT}, max ${EVENTS_MAX_LIMIT}).` },
  },
};

export type EventPeriod = { from: string; to: string; label: string };

const MAX_RANGE_DAYS = 366;

export function resolveEventPeriod(args: Record<string, unknown>, now: Date): EventPeriod | { error: string } {
  const today = toIsoDate(now);
  const fromRaw = str(args.from).trim();
  const toRaw = str(args.to).trim();
  if (fromRaw || toRaw) {
    const from = fromRaw ? normalizeDueDateInput(fromRaw) : today;
    const to = toRaw ? normalizeDueDateInput(toRaw) : from;
    if (!from || !to) return { error: 'Dates invalides : utilise le format AAAA-MM-JJ.' };
    let [a, b] = [from, to];
    if (b < a) [a, b] = [b, a];
    if (b > shiftIsoDate(a, MAX_RANGE_DAYS)) b = shiftIsoDate(a, MAX_RANGE_DAYS);
    return { from: a, to: b, label: a === b ? dayLabelFr(a, now) : `du ${dayLabelFr(a, now)} au ${dayLabelFr(b, now)}` };
  }
  const period = str(args.period).trim().toLowerCase() || 'next_7_days';
  const sinceMonday = (now.getDay() + 6) % 7;
  const monday = shiftIsoDate(today, -sinceMonday);
  switch (period) {
    case 'today':
      return { from: today, to: today, label: `aujourd’hui (${dayLabelFr(today, now)})` };
    case 'tomorrow': {
      const d = shiftIsoDate(today, 1);
      return { from: d, to: d, label: `demain (${dayLabelFr(d, now)})` };
    }
    case 'week':
      return { from: monday, to: shiftIsoDate(monday, 6), label: `cette semaine (${dayLabelFr(monday, now)} → ${dayLabelFr(shiftIsoDate(monday, 6), now)})` };
    case 'next_week': {
      const from = shiftIsoDate(monday, 7);
      return { from, to: shiftIsoDate(from, 6), label: `la semaine prochaine (${dayLabelFr(from, now)} → ${dayLabelFr(shiftIsoDate(from, 6), now)})` };
    }
    case 'month': {
      const first = toIsoDate(new Date(now.getFullYear(), now.getMonth(), 1));
      const last = toIsoDate(new Date(now.getFullYear(), now.getMonth() + 1, 0));
      return { from: first, to: last, label: `ce mois-ci (${dayLabelFr(first, now)} → ${dayLabelFr(last, now)})` };
    }
    case 'next_7_days':
      return { from: today, to: shiftIsoDate(today, 6), label: `les 7 prochains jours (${dayLabelFr(today, now)} → ${dayLabelFr(shiftIsoDate(today, 6), now)})` };
    default:
      return { error: 'Paramètre « period » invalide : today, tomorrow, week, next_week, month ou next_7_days.' };
  }
}

export function runListEvents(input: { args: Record<string, unknown>; events: EllieEvent[]; now: Date; links: NoteLinkContext }): { text: string; isError: boolean } {
  const period = resolveEventPeriod(input.args, input.now);
  if ('error' in period) return { text: period.error, isError: true };
  const queryRaw = foldText(str(input.args.query).trim());
  const limit = limitOf(input.args.limit, EVENTS_DEFAULT_LIMIT, EVENTS_MAX_LIMIT);
  const inRange = input.events
    .filter((e) => e.date >= period.from && e.date <= period.to)
    .filter((e) => !queryRaw || foldText(`${e.title} ${e.notes}`).includes(queryRaw))
    .sort((a, b) => a.date.localeCompare(b.date) || compareTimes(a.time, b.time));
  const head = `Calendrier : ${inRange.length} évènement(s) ${period.label}${queryRaw ? `, mot « ${clip(str(input.args.query), 40)} »` : ''}.`;
  if (inRange.length === 0) return { text: head, isError: false };
  const lines: string[] = [head];
  let lastDate = '';
  for (const e of inRange.slice(0, limit)) {
    if (e.date !== lastDate) {
      lines.push(`${dayLabelFr(e.date, input.now)} :`);
      lastDate = e.date;
    }
    const when = e.allDay || !e.time ? 'toute la journée' : e.time;
    const notes = e.notes.trim() ? ` — ${clip(maskHiddenLinks(e.notes, input.links), NOTES_MAX)}` : '';
    lines.push(`- ${when} · ${clip(maskHiddenLinks(e.title, input.links), TEXT_MAX)}${notes}`);
  }
  if (inRange.length > limit) lines.push(`… +${inRange.length - limit} autre(s) : réduis la période ou précise query.`);
  return { text: lines.join('\n'), isError: false };
}
