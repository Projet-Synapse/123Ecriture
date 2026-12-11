import { describe, expect, it } from 'vitest';

import { filterOccurrenceEntries, sortOccurrenceEntries, splitKeywordInput, suggestNotePaths } from './occurrenceDictionary';
import type { OccurrenceRecord } from './occurrenceModel';

const e = (word: string, keywords?: string[], description = ''): OccurrenceRecord => ({ id: word, word, description, createdAt: '', keywords });

describe('dictionnaire des occurrences', () => {
  it('tri alphabétique français (accents, casse, nombres)', () => {
    expect(sortOccurrenceEntries([e('zèbre'), e('Élan'), e('abeille'), e('Epée'), e('item 10'), e('item 2')]).map((x) => x.word)).toEqual([
      'abeille',
      'Élan',
      'Epée',
      'item 2',
      'item 10',
      'zèbre',
    ]);
  });
  it('recherche par nom, mot-clé puis définition', () => {
    const entries = [e('Viviane', ['la Dame du Lac']), e('Merlin', undefined, 'conseiller de la dame'), e('Damoclès')];
    expect(filterOccurrenceEntries(entries, 'dam').map((x) => x.word)).toEqual(['Damoclès', 'Viviane', 'Merlin']);
    expect(filterOccurrenceEntries(entries, 'ELAN').length).toBe(0);
    expect(filterOccurrenceEntries(entries, '').map((x) => x.word)).toEqual(['Damoclès', 'Merlin', 'Viviane']);
  });
  it('découpe la saisie des mots-clés', () => {
    expect(splitKeywordInput(' Enchanteresse, la  Dame du Lac ; Viviane,,')).toEqual(['Enchanteresse', 'la Dame du Lac', 'Viviane']);
  });
  it('suggère des notes à lier', () => {
    const paths = ['Perso/Merlin.mdx', 'Lieux/Brocéliande.mdx', 'Merlin et Viviane.md', 'Notes/autre.mdx'];
    expect(suggestNotePaths(paths, 'merl')).toEqual(['Merlin et Viviane.md', 'Perso/Merlin.mdx']);
    expect(suggestNotePaths(paths, 'broce')).toEqual(['Lieux/Brocéliande.mdx']);
    expect(suggestNotePaths(paths, '')).toEqual([]);
  });
});
