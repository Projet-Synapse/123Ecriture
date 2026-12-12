import { describe, expect, test } from 'vitest';

import { createLinkResolver, inverseRelations, linkTargets } from './relations';
import { normalizeSupertagsFile, updateField } from './supertags';

const file = normalizeSupertagsFile({ supertags: [
  { id: 'p', name: 'personnage', fields: [{ id: 'f', name: 'Faction', type: 'link', inverse: 'Membres' }, { id: 'x', name: 'Âge', type: 'number', inverse: 'ignoré' }] },
  { id: 'm', name: 'mage', extends: 'p', fields: [] },
] });

describe('relations inverses', () => {
  test('inverse gardé seulement pour un lien', () => {
    expect(file.supertags[0].fields.map((f) => f.inverse)).toEqual(['Membres', undefined]);
    const next = updateField(file, 'p', 'f', { inverse: '  Adeptes ' }, 'now');
    expect(next.supertags[0].fields[0].inverse).toBe('Adeptes');
    expect(updateField(file, 'p', 'f', { type: 'text' }, 'now').supertags[0].fields[0].inverse).toBeUndefined();
  });
  test('cibles d’un lien', () => {
    expect(linkTargets('[[Dossier/Les Ailés|les ailés]]')).toEqual(['les ailes']);
    expect(linkTargets(['[[A]]', 'B.md'])).toEqual(['a', 'b']);
  });
  test('liste inverse calculée depuis l’index, héritage compris', () => {
    const entries: [string, { tags: string[]; data: Record<string, unknown> }][] = [
      ['Persos/Lyra.md', { tags: ['personnage'], data: { faction: '[[Les Ailés]]' } }],
      ['Persos/Orin.md', { tags: ['mage'], data: { Faction: ['[[Factions/Les Ailes]]'] } }],
      ['Persos/Kael.md', { tags: ['personnage'], data: { Faction: '[[Autre]]' } }],
      ['Persos/Sans.md', { tags: [], data: { Faction: '[[Les Ailés]]' } }],
    ];
    const res = inverseRelations(file.supertags, entries, 'Factions/Les Ailés.md');
    expect(res).toHaveLength(1);
    expect(res[0].name).toBe('Membres');
    expect(res[0].notes.map((x) => x.title)).toEqual(['Lyra', 'Orin']);
  });
  test('homonymes : résolution par chemin (dossier explicite, même dossier, puis chemin le plus court)', () => {
    const entries: [string, { tags: string[]; data: Record<string, unknown> }][] = [
      ['Factions/Les Ailés.md', { tags: [], data: {} }],
      ['Archives/Vieux/Les Ailés.md', { tags: [], data: {} }],
      ['Persos/Lyra.md', { tags: ['personnage'], data: { Faction: '[[Les Ailés]]' } }],
      ['Archives/Vieux/Orin.md', { tags: ['personnage'], data: { Faction: '[[Les Ailés]]' } }],
      ['Persos/Kael.md', { tags: ['personnage'], data: { Faction: '[[Vieux/Les Ailés|anciens]]' } }],
    ];
    const r = createLinkResolver(entries.map(([p]) => p));
    expect(r('Les Ailés', 'Persos/Lyra.md')).toBe('Factions/Les Ailés.md');
    expect(r('Les Ailes', 'Archives/Vieux/Orin.md')).toBe('Archives/Vieux/Les Ailés.md');
    expect(r('Vieux/Les Ailés', 'Persos/Kael.md')).toBe('Archives/Vieux/Les Ailés.md');
    expect(r('Absente', 'Persos/Kael.md')).toBeNull();
    const titles = (p: string) => inverseRelations(file.supertags, entries, p)[0]?.notes.map((x) => x.title) ?? [];
    expect(titles('Factions/Les Ailés.md')).toEqual(['Lyra']);
    expect(titles('Archives/Vieux/Les Ailés.md')).toEqual(['Kael', 'Orin']);
  });
});
