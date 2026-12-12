import { describe, expect, it } from 'vitest';

import { mergeConfigJson } from '../sync/configMerge';
import { validateConfigText } from '../sync/configGuard';
import {
  addNoteLink,
  isListLinkedToNote,
  listsLinkedToNote,
  normalizeNotePath,
  orphanLinkedNotes,
  remapLinkedNotes,
  removeNoteLink,
  sanitizeLinkedNotes,
  suggestNotes,
  summarizeNoteTasks,
  withLinkedNotes,
} from './taskNoteLinks';
import { parseTaskLists, parseTasks } from './useNoteTaskLinks';

const list = (id: string, linkedNotes?: string[], extra: Record<string, unknown> = {}) => ({
  id,
  name: `Liste ${id}`,
  createdAt: '2026-12-12T00:00:00.000Z',
  ...(linkedNotes ? { linkedNotes } : {}),
  ...extra,
});

describe('association liste ↔ note', () => {
  it('normalise les chemins (séparateurs, ./, doublons de /, Unicode)', () => {
    expect(normalizeNotePath('.\\Personnages\\\\Élara.md')).toBe('Personnages/Élara.md');
    expect(normalizeNotePath('/A//B.md/')).toBe('A/B.md');
    expect(normalizeNotePath('e\u0301.md')).toBe('\u00e9.md');
  });

  it('nettoie un champ abîmé : seulement des chaînes, sans doublon (casse ignorée)', () => {
    expect(sanitizeLinkedNotes(['A.md', 'a.md', '', 42, null, 'B/C.md'])).toEqual(['A.md', 'B/C.md']);
    expect(sanitizeLinkedNotes('A.md')).toEqual([]);
    expect(sanitizeLinkedNotes(undefined)).toEqual([]);
  });

  it('associe et dissocie sans doublon', () => {
    const once = addNoteLink([], 'Lore/Eden.md');
    expect(addNoteLink(once, 'lore/eden.md')).toEqual(['Lore/Eden.md']);
    expect(removeNoteLink(addNoteLink(once, 'Lore/Autre.md'), 'LORE/EDEN.md')).toEqual(['Lore/Autre.md']);
  });

  it('retire la clé quand plus aucune note (pas de linkedNotes: [] dans le fichier)', () => {
    const l = list('1', ['A.md']);
    expect('linkedNotes' in withLinkedNotes(l, [])).toBe(false);
    expect(withLinkedNotes(l, ['B.md']).linkedNotes).toEqual(['B.md']);
  });

  it('retrouve les listes d’une note, jamais un dossier de listes', () => {
    const lists = [list('1', ['Lore/Eden.md']), list('2', ['Autre.md']), list('3', ['Lore/Eden.md'], { isFolder: true }), list('4')];
    expect(listsLinkedToNote(lists, 'lore/EDEN.md').map((l) => l.id)).toEqual(['1']);
    expect(isListLinkedToNote(lists[2], 'Lore/Eden.md')).toBe(false);
  });
});

describe('suivi des renommages et déplacements', () => {
  const lists = [list('1', ['Lore/Eden.md', 'Lore/Villes/Aria.md']), list('2', ['Autre.md']), list('3')];

  it('renomme une note', () => {
    const r = remapLinkedNotes(lists, 'Lore/Eden.md', 'Lore/Éden.md');
    expect(r.changed).toBe(true);
    expect(r.lists[0].linkedNotes).toEqual(['Lore/Éden.md', 'Lore/Villes/Aria.md']);
    expect(r.lists[1]).toBe(lists[1]); // objet intact : rien à réécrire
  });

  it('déplace un DOSSIER : tout ce qui est dessous suit', () => {
    const r = remapLinkedNotes(lists, 'Lore', 'Monde/Lore');
    expect(r.lists[0].linkedNotes).toEqual(['Monde/Lore/Eden.md', 'Monde/Lore/Villes/Aria.md']);
  });

  it('ne confond pas un préfixe de nom avec un dossier (Lore ≠ Lore2)', () => {
    const r = remapLinkedNotes([list('1', ['Lore2/X.md'])], 'Lore', 'Autre');
    expect(r.changed).toBe(false);
  });

  it('conversion .md → .mdx', () => {
    const r = remapLinkedNotes(lists, 'Autre.md', 'Autre.mdx');
    expect(r.lists[1].linkedNotes).toEqual(['Autre.mdx']);
  });

  it('insensible à la casse de l’ancien chemin, aucun changement si rien ne correspond', () => {
    expect(remapLinkedNotes(lists, 'lore/eden.MD', 'X.md').changed).toBe(true);
    expect(remapLinkedNotes(lists, 'Inconnue.md', 'X.md').changed).toBe(false);
    expect(remapLinkedNotes(lists, 'Autre.md', 'autre.md').changed).toBe(false);
  });

  it('suppression : l’association est conservée, signalée orpheline ; la note restaurée la réactive', () => {
    const l = list('1', ['Lore/Eden.md', 'Lore/Aria.md']);
    expect(orphanLinkedNotes(l, ['Lore/Aria.md'])).toEqual(['Lore/Eden.md']);
    expect(orphanLinkedNotes(l, ['Lore/Aria.md', 'lore/eden.md'])).toEqual([]);
  });
});

describe('résumé pour l’aperçu de l’éditeur', () => {
  it('compte les tâches restantes des seules listes associées', () => {
    const lists = [list('1', ['A.md']), list('2', ['A.md']), list('3', ['B.md'])];
    const tasks = [
      { id: 't1', listId: '1', done: false },
      { id: 't2', listId: '1', done: true },
      { id: 't3', listId: '2', done: false },
      { id: 't4', listId: '3', done: false },
    ];
    const s = summarizeNoteTasks(lists, tasks, 'A.md');
    expect(s.entries.map((e) => [e.list.id, e.remaining])).toEqual([['1', 1], ['2', 1]]);
    expect(s.remaining).toBe(2);
    expect(summarizeNoteTasks(lists, tasks, 'Z.md').remaining).toBe(0);
  });

  it('lit tasklists.json / tasks.json de façon tolérante', () => {
    expect(parseTaskLists(null)).toEqual([]);
    expect(parseTaskLists({ lists: [{ id: 'a', name: 'A', linkedNotes: ['x.md', 'X.md', 3] }, { name: 'sans id' }, 'x'] })).toEqual([
      { id: 'a', name: 'A', linkedNotes: ['x.md'] },
    ]);
    expect(parseTasks([{ id: 't', listId: 'a', text: 'T', done: false }, { id: 'u' }])).toHaveLength(1);
    expect(parseTasks({})).toEqual([]);
  });
});

describe('sélecteur de notes avec suggestions', () => {
  const notes = [
    { relPath: 'Lore/Éden.md', name: 'Éden', modifiedAt: 1 },
    { relPath: 'Personnages/Edna.md', name: 'Edna', modifiedAt: 3 },
    { relPath: 'Villes/Aria.md', name: 'Aria', modifiedAt: 2 },
    { relPath: 'Lore/Chronologie.md', name: 'Chronologie', modifiedAt: 4 },
  ];
  it('sans saisie : les plus récentes ; avec saisie : nom puis chemin, accents ignorés', () => {
    expect(suggestNotes(notes, '', [], 2).map((n) => n.name)).toEqual(['Chronologie', 'Edna']);
    expect(suggestNotes(notes, 'eden').map((n) => n.name)).toEqual(['Éden']);
    expect(suggestNotes(notes, 'lore').map((n) => n.name)).toEqual(['Chronologie', 'Éden']);
  });
  it('exclut les notes déjà associées', () => {
    expect(suggestNotes(notes, 'ed', ['lore/éden.md']).map((n) => n.name)).toEqual(['Edna']);
  });
});

describe('synchro (fusion à trois voix de tasklists.json)', () => {
  const file = (lists: unknown[]) => JSON.stringify({ lists, activeListId: '1' }, null, 2);
  it('l’association faite sur un appareil arrive sur l’autre', () => {
    const base = file([list('1')]);
    const local = file([list('1', ['A.md'])]);
    const merged = mergeConfigJson(base, local, base, 'local', '.123ecriture/tasklists.json');
    expect(merged.kind).toBe('merged');
    expect(JSON.stringify(merged.kind === 'merged' ? merged.value : null)).toContain('A.md');
  });
  it('association d’un côté, renommage de liste de l’autre : les deux survivent', () => {
    const base = file([list('1')]);
    const local = file([list('1', ['A.md'])]);
    const remote = file([list('1', undefined, { name: 'Renommée' })]);
    const merged = mergeConfigJson(base, local, remote, 'remote', '.123ecriture/tasklists.json');
    expect(merged.kind).toBe('merged');
    const lists = (merged.kind === 'merged' ? (merged.value as { lists: { name: string; linkedNotes?: string[] }[] }) : { lists: [] }).lists;
    expect(lists[0].name).toBe('Renommée');
    expect(lists[0].linkedNotes).toEqual(['A.md']);
  });
  it('le garde de configuration accepte le nouveau champ', () => {
    expect(validateConfigText('.123ecriture/tasklists.json', file([list('1', ['A.md'])])).ok).toBe(true);
  });
});
