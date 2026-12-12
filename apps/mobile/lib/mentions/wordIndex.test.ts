import { describe, expect, it } from 'vitest';

import { decodeWordSet, encodeWordSet, hasAllHashes, termHashes, wordHashes } from './wordIndex';

describe('wordIndex', () => {
  it('aller-retour base64 sans perte (toutes longueurs)', () => {
    for (const text of ['', 'a', 'un deux', 'un deux trois quatre cinq six sept huit neuf dix onze douze']) {
      const set = wordHashes(text);
      expect([...decodeWordSet(encodeWordSet(set))]).toEqual([...set]);
    }
    const big = wordHashes(Array.from({ length: 500 }, (_, i) => 'mot' + i).join(' '));
    expect(decodeWordSet(encodeWordSet(big)).length).toBe(500);
    expect([...decodeWordSet(encodeWordSet(big))]).toEqual([...big]);
  });

  it('casse ignorée, accents exacts, mots dédoublonnés', () => {
    const set = wordHashes('Élan élan ELAN elan');
    expect(set.length).toBe(2); // « élan » et « elan »
    expect(hasAllHashes(set, termHashes('ÉLAN'))).toBe(true);
    expect(hasAllHashes(wordHashes('elan'), termHashes('élan'))).toBe(false);
  });

  it('accents décomposés (NFD) = accents composés', () => {
    expect(hasAllHashes(wordHashes('e\u0301te'), termHashes('\u00e9t\u00e9'.replace('\u00e9t\u00e9', 'été')))).toBe(false); // « eté » n'est pas « été »
    expect(hasAllHashes(wordHashes('\u00e9te\u0301'.normalize('NFD')), termHashes('été'))).toBe(true);
  });

  it("l'apostrophe et le trait d'union séparent les mots", () => {
    const set = wordHashes("l'Enchanteresse de Pierre-Jean");
    for (const w of ['l', 'enchanteresse', 'pierre', 'jean']) expect(hasAllHashes(set, termHashes(w))).toBe(true);
    expect(hasAllHashes(set, termHashes("l'Enchanteresse"))).toBe(true);
    expect(hasAllHashes(set, termHashes('Enchanteresses'))).toBe(false);
  });

  it('terme de plusieurs mots : tous requis', () => {
    const set = wordHashes('Le chevalier noir arrive');
    expect(hasAllHashes(set, termHashes('chevalier noir'))).toBe(true);
    expect(hasAllHashes(set, termHashes('chevalier blanc'))).toBe(false);
  });
});
