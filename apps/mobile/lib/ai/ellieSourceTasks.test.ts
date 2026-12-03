import { describe, expect, it } from 'vitest';

import { createWikilinkResolver } from '../notes/wikilinkResolution';
import {
  maskHiddenLinks,
  parseEvents,
  parseTasksData,
  resolveEventPeriod,
  runListEvents,
  runListTasks,
  visibleLinkedNotes,
  type NoteLinkContext,
} from './ellieSourceTasks';

// Jeudi 3 décembre 2026.
const NOW = new Date(2026, 11, 3, 10, 0, 0);

const notes = [
  { relPath: 'Roman/Chapitre 3.md', name: 'Chapitre 3' },
  { relPath: 'Roman/Aelis.md', name: 'Aelis' },
  { relPath: 'Privé/Secret.md', name: 'Secret' },
];
const links: NoteLinkContext = {
  resolveAll: createWikilinkResolver(notes).resolve,
  visible: new Set(['Roman/Chapitre 3.md', 'Roman/Aelis.md']),
};
const visibleResolve = (raw: string) => {
  const n = notes.find((x) => x.name.toLowerCase() === raw.replace(/^\[\[|\]\]$/g, '').toLowerCase() && links.visible.has(x.relPath));
  return n ? { relPath: n.relPath, name: n.name } : null;
};

const listsRaw = JSON.stringify({
  lists: [
    { id: 'l0', name: 'Projets', isFolder: true },
    { id: 'l1', name: 'Roman', folderId: 'l0' },
    { id: 'l2', name: 'Maison' },
  ],
  activeListId: 'l1',
});
const tasksRaw = JSON.stringify([
  { id: 't1', text: 'Écrire [[Chapitre 3]]', done: false, listId: 'l1', dueDate: '2026-11-28', description: 'Version courte', subtasks: [{ id: 's', text: 'plan', done: true }, { id: 's2', text: 'scène', done: false }], attachments: [{ relPath: 'attachments/plan.pdf', name: 'plan.pdf' }] },
  { id: 't2', text: 'Relire Aelis', done: false, listId: 'l1', dueDate: '2026-12-03' },
  { id: 't3', text: 'Acheter du pain', done: false, listId: 'l2', dueDate: '2026-12-04' },
  { id: 't4', text: 'Sans échéance', done: false, listId: 'l2' },
  { id: 't5', text: 'Fini', done: true, listId: 'l2', dueDate: '2026-11-01' },
  { id: 't6', text: 'Voir [[Secret]] et [[Aelis]]', done: false, listId: 'l1', dueDate: '2026-12-10' },
  { id: 't7', text: 'Orpheline de liste', done: false },
]);

function run(args: Record<string, unknown> = {}) {
  const { tasks, lists } = parseTasksData(tasksRaw, listsRaw);
  return runListTasks({ args, tasks, lists, now: NOW, links, resolveVisibleNote: visibleResolve });
}

describe('lecture tolérante', () => {
  it('chemin des listes (dossiers) et tâche sans liste → première liste', () => {
    const { tasks, lists } = parseTasksData(tasksRaw, listsRaw);
    expect(lists.map((l) => l.path)).toEqual(['Projets / Roman', 'Maison']);
    expect(tasks.find((t) => t.id === 't7')?.listName).toBe('Projets / Roman');
    expect(tasks).toHaveLength(7);
  });

  it('fichiers absents ou cassés : rien, sans exception', () => {
    expect(parseTasksData(null, null)).toEqual({ tasks: [], lists: [] });
    expect(parseTasksData('{pas du json', '[[')).toEqual({ tasks: [], lists: [] });
    expect(parseEvents('nope')).toEqual([]);
    expect(parseEvents(JSON.stringify([{ title: 'x', date: 'hier' }, { title: 'ok', date: '2026-12-03', time: '9:5' }]))).toHaveLength(1);
  });
});

describe('list_tasks', () => {
  it('par défaut : à faire, en retard d’abord, sans échéance en dernier', () => {
    const r = run();
    expect(r.isError).toBe(false);
    const lines = r.text.split('\n');
    expect(lines[0]).toMatch(/^Tâches : 6 à faire, sur 7 \(dont 6 à faire\)\. Aujourd’hui : jeu\. 3 déc\./);
    expect(lines[1]).toContain('⚠ en retard · sam. 28 nov.');
    expect(lines[1]).toContain('Écrire [[Chapitre 3]]');
    expect(lines[1]).toContain('sous-tâches 1/2');
    expect(lines[1]).toContain('notes [[Chapitre 3]]');
    expect(lines[1]).toContain('📎 plan.pdf');
    expect(lines[2]).toContain('Version courte');
    expect(r.text.indexOf('Sans échéance')).toBeGreaterThan(r.text.indexOf('Acheter du pain'));
  });

  it('filtre par liste, statut, échéance', () => {
    expect(run({ list: 'maison' }).text).toContain('Acheter du pain');
    expect(run({ list: 'maison' }).text).not.toContain('Écrire');
    expect(run({ status: 'done' }).text).toMatch(/1 terminée\(s\)/);
    expect(run({ due: 'overdue' }).text).toMatch(/^Tâches : 1 à faire/);
    expect(run({ due: 'today' }).text).toContain('Relire Aelis');
    expect(run({ due: 'tomorrow' }).text).toContain('Acheter du pain');
    expect(run({ due: 'week' }).text).toMatch(/^Tâches : 2 à faire/);
    expect(run({ due: 'none' }).text).toContain('Sans échéance');
    expect(run({ due: '04/12/2026' }).text).toContain('Acheter du pain');
    expect(run({ due: 'bientôt' }).isError).toBe(true);
  });

  it('filtre par note liée (lien [[…]]), nom ou chemin', () => {
    expect(run({ note: 'Chapitre 3' }).text).toMatch(/^Tâches : 1 à faire/);
    expect(run({ note: '[[Aelis]]' }).text).toContain('Voir');
    expect(run({ note: 'Inconnue' }).text).toMatch(/Note introuvable/);
  });

  it('cherche un mot, avec accents ignorés', () => {
    expect(run({ query: 'ecrire' }).text).toContain('Écrire');
    expect(run({ query: 'plan' }).text).toMatch(/^Tâches : 1/);
  });

  it('liste inconnue : propose les listes', () => {
    const r = run({ list: 'zzz' });
    expect(r.text).toContain('Liste introuvable');
    expect(r.text).toContain('Projets / Roman (4 à faire)');
  });

  it('borne la sortie et le dit', () => {
    const r = run({ limit: 2 });
    expect(r.text.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(2);
    expect(r.text).toMatch(/\+4 autre\(s\)/);
  });

  it('masque un lien vers une note cachée, sans citer son nom', () => {
    const r = run({ query: 'voir' });
    expect(r.text).toContain('[note privée]');
    expect(r.text).toContain('[[Aelis]]');
    expect(r.text).not.toContain('Secret');
  });

  it('une tâche liée seulement à une note cachée ne remonte pas par son nom', () => {
    expect(run({ note: 'Secret' }).text).toMatch(/Note introuvable/);
  });
});

describe('liens', () => {
  it('maskHiddenLinks / visibleLinkedNotes', () => {
    expect(maskHiddenLinks('[[Secret]] [[Aelis|elle]] [[Inconnue]]', links)).toBe('[note privée] [[Aelis|elle]] [[Inconnue]]');
    expect(visibleLinkedNotes(['[[Secret]] [[Aelis]] [[Aelis]]'], links)).toEqual([{ relPath: 'Roman/Aelis.md', name: 'Aelis' }]);
  });
});

const eventsRaw = JSON.stringify([
  { id: 'e1', title: 'Rendez-vous éditeur', date: '2026-12-03', time: '14:00', allDay: false, notes: 'Parler de [[Chapitre 3]] et [[Secret]]' },
  { id: 'e2', title: 'Anniversaire', date: '2026-12-03', time: null, allDay: true, notes: '' },
  { id: 'e3', title: 'Café', date: '2026-12-03', time: '09:30', allDay: false, notes: '' },
  { id: 'e4', title: 'Salon du livre', date: '2026-12-05', time: null, allDay: true, notes: '' },
  { id: 'e5', title: 'Lundi prochain', date: '2026-12-07', time: '10:00', allDay: false, notes: '' },
  { id: 'e6', title: 'Hier', date: '2026-12-02', time: null, allDay: true, notes: '' },
  { id: 'e7', title: 'En janvier', date: '2027-01-15', time: null, allDay: true, notes: '' },
]);

const events = (args: Record<string, unknown>) => runListEvents({ args, events: parseEvents(eventsRaw), now: NOW, links });

describe('période du calendrier', () => {
  it('prédéfinies', () => {
    expect(resolveEventPeriod({ period: 'today' }, NOW)).toMatchObject({ from: '2026-12-03', to: '2026-12-03' });
    expect(resolveEventPeriod({ period: 'tomorrow' }, NOW)).toMatchObject({ from: '2026-12-04', to: '2026-12-04' });
    expect(resolveEventPeriod({ period: 'week' }, NOW)).toMatchObject({ from: '2026-11-30', to: '2026-12-06' });
    expect(resolveEventPeriod({ period: 'next_week' }, NOW)).toMatchObject({ from: '2026-12-07', to: '2026-12-13' });
    expect(resolveEventPeriod({ period: 'month' }, NOW)).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
    expect(resolveEventPeriod({}, NOW)).toMatchObject({ from: '2026-12-03', to: '2026-12-09' });
  });

  it('dates données, ordre inversé corrigé, un seul jour, format français', () => {
    expect(resolveEventPeriod({ from: '2026-12-10', to: '2026-12-05' }, NOW)).toMatchObject({ from: '2026-12-05', to: '2026-12-10' });
    expect(resolveEventPeriod({ from: '05/12/2026' }, NOW)).toMatchObject({ from: '2026-12-05', to: '2026-12-05' });
    expect(resolveEventPeriod({ to: '2026-12-05' }, NOW)).toMatchObject({ from: '2026-12-03', to: '2026-12-05' });
    expect('error' in resolveEventPeriod({ from: 'demain-ish' }, NOW)).toBe(true);
    expect('error' in resolveEventPeriod({ period: 'siècle' }, NOW)).toBe(true);
  });

  it('plafonne une période démesurée', () => {
    const p = resolveEventPeriod({ from: '2026-01-01', to: '2099-01-01' }, NOW);
    expect('to' in p && p.to <= '2027-01-02').toBe(true);
  });
});

describe('list_events', () => {
  it('aujourd’hui : trié par heure, journée entière en dernier, lien caché masqué', () => {
    const r = events({ period: 'today' });
    expect(r.text.split('\n')[0]).toBe('Calendrier : 3 évènement(s) aujourd’hui (jeu. 3 déc.).');
    const body = r.text.split('\n').slice(1);
    expect(body[0]).toBe('jeu. 3 déc. :');
    expect(body[1]).toContain('09:30 · Café');
    expect(body[2]).toContain('14:00 · Rendez-vous éditeur');
    expect(body[2]).toContain('[[Chapitre 3]]');
    expect(body[2]).toContain('[note privée]');
    expect(r.text).not.toContain('Secret');
    expect(body[3]).toContain('toute la journée · Anniversaire');
  });

  it('semaine (lundi→dimanche) et période vide', () => {
    const r = events({ period: 'week' });
    expect(r.text).toContain('Hier');
    expect(r.text).toContain('Salon du livre');
    expect(r.text).not.toContain('Lundi prochain');
    expect(events({ from: '2030-01-01' }).text).toBe('Calendrier : 0 évènement(s) mar. 1 janv. 2030.');
  });

  it('cherche un mot et borne la sortie', () => {
    expect(events({ period: 'month', query: 'livre' }).text).toMatch(/^Calendrier : 1 évènement/);
    const r = events({ period: 'month', limit: 2 });
    expect(r.text).toMatch(/\+4 autre\(s\)/);
  });

  it('période invalide : erreur claire', () => {
    expect(events({ period: 'nope' })).toMatchObject({ isError: true });
  });
});
