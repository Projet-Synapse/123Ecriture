import { describe, expect, test } from 'vitest';

import { suggestedFolder } from './placement';
import { normalizeFolder, normalizeSupertagsFile, updateSupertag } from './supertags';

const file = normalizeSupertagsFile({ supertags: [
  { id: 'p', name: 'personnage', folder: '/Monde/Personnages/', fields: [] },
  { id: 'm', name: 'mage', extends: 'p', fields: [] },
  { id: 'l', name: 'lieu', folder: 'Monde/Lieux', fields: [] },
  { id: 'x', name: 'idee', fields: [] },
] });

describe('rangement suggéré', () => {
  test('dossier nettoyé, « .. » refusé', () => {
    expect(normalizeFolder(' /A\\B/ ./C ')).toBe('A/B/C');
    expect(normalizeFolder('A/../B')).toBe('');
    expect(file.supertags[0].folder).toBe('Monde/Personnages');
    expect(updateSupertag(file, 'x', { folder: 'Idées' }, 'n').supertags[3].folder).toBe('Idées');
    expect(updateSupertag(file, 'p', { folder: '' }, 'n').supertags[0].folder).toBeUndefined();
  });
  test('suggestion hors du dossier, héritage compris', () => {
    expect(suggestedFolder(file.supertags, ['mage'], 'Brouillons/Lyra.md')).toEqual({ folder: 'Monde/Personnages', tagName: 'mage' });
    expect(suggestedFolder(file.supertags, ['idee'], 'Lyra.md')).toBeNull();
  });
  test('déjà rangée (dossier ou sous-dossier d’un de ses supertags) : rien', () => {
    expect(suggestedFolder(file.supertags, ['personnage'], 'monde/personnages/Elfes/Lyra.md')).toBeNull();
    expect(suggestedFolder(file.supertags, ['personnage', 'lieu'], 'Monde/Lieux/Tour.md')).toBeNull();
  });
});
