import { describe, expect, test } from 'vitest';

import { noteIssues, tagsByNoteKey, vaultIssues } from './coherence';
import { normalizeSupertagsFile } from './supertags';

const st = normalizeSupertagsFile({ supertags: [
  { id: 'p', name: 'personnage', fields: [
    { id: 'n', name: 'Nom', type: 'text', required: true },
    { id: 'f', name: 'Faction', type: 'link', expects: '#faction' },
    { id: 'd', name: 'Début', type: 'flexdate' }, { id: 'e', name: 'Fin', type: 'flexdate' },
  ], roles: { chronological: { start: 'd', end: 'e' } } },
  { id: 'fa', name: 'faction', fields: [] },
  { id: 'g', name: 'guilde', extends: 'fa', fields: [] },
] }).supertags;

describe('cohérence du monde', () => {
  const entries = new Map([
    ['Persos/Lyra.md', { tags: ['personnage'], data: { Faction: '[[Les Ailés]]', Début: '1200', Fin: '1150' } }],
    ['Persos/Orin.md', { tags: ['personnage'], data: { Nom: 'Orin', Faction: '[[Port]]' } }],
    ['Persos/Kael.md', { tags: ['personnage'], data: { Nom: 'Kael', Faction: '[[Marchands]]' } }],
    ['Factions/Les Ailés.md', { tags: ['faction'], data: {} }],
    ['Factions/Marchands.md', { tags: ['guilde'], data: {} }],
    ['Lieux/Port.md', { tags: ['lieu'], data: {} }],
  ]);
  test('obligatoire vide, dates inversées', () => {
    const i = noteIssues(st, entries.get('Persos/Lyra.md')!, tagsByNoteKey(entries));
    expect(i.map((x) => x.kind).sort()).toEqual(['dates', 'required']);
  });
  test('lien vers une note sans le supertag attendu (descendants acceptés)', () => {
    const t = tagsByNoteKey(entries);
    expect(noteIssues(st, entries.get('Persos/Orin.md')!, t).map((x) => x.message)).toEqual(['« Faction » pointe vers une note sans #faction']);
    expect(noteIssues(st, entries.get('Persos/Kael.md')!, t)).toEqual([]);
  });
  test('homonyme : le lien vise la note du même dossier', () => {
    const e2 = new Map(entries);
    e2.set('Lieux/Les Ailés.md', { tags: ['lieu'], data: {} });
    e2.set('Lieux/Mira.md', { tags: ['personnage'], data: { Nom: 'Mira', Faction: '[[Les Ailés]]' } });
    const t = tagsByNoteKey(e2);
    expect(noteIssues(st, e2.get('Lieux/Mira.md')!, t, 'Lieux/Mira.md').map((x) => x.kind)).toEqual(['link']);
    expect(noteIssues(st, e2.get('Lieux/Mira.md')!, t, 'Factions/Mira.md')).toEqual([]);
  });
  test('liste du coffre', () => {
    expect(vaultIssues(st, entries).map((x) => x.relPath)).toEqual(['Persos/Lyra.md', 'Persos/Orin.md']);
  });
});
