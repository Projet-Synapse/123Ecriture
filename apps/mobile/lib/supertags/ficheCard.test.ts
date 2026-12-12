import { describe, expect, test } from 'vitest';

import { coerceLike, ficheContentWith, ficheRangeIn, ficheView } from './ficheCard';

const F = '```';

describe('carte de la fiche', () => {
  test('vue : supertags, gabarit, lignes', () => {
    const v = ficheView('supertags: [personnage]\ngabarits: [{id: t, version: 1}]\nÂge: 900\nAlliés: [A, B]');
    expect(v.tags).toEqual(['personnage']);
    expect(v.templateCount).toBe(1);
    expect(v.rows.map((r) => [r.key, r.text])).toEqual([['Âge', '900'], ['Alliés', 'A, B']]);
    expect(ficheView('a: [').broken).toBe(true);
  });
  test('saisie : type conservé, vide = retiré, tags et gabarits gardés', () => {
    expect(coerceLike(1, '42')).toBe(42);
    expect(coerceLike(['a'], 'x, y')).toEqual(['x', 'y']);
    expect(coerceLike(true, 'non')).toBe(false);
    expect(coerceLike('t', '12')).toBe('12');
    const c = 'supertags: [p]\ngabarits: [{id: t, version: 2}]\nÂge: 900';
    expect(ficheContentWith(c, 'âge', '901')).toBe('supertags: [p]\ngabarits: [{id: t, version: 2}]\nÂge: 901');
    expect(ficheContentWith(c, 'Âge', '')).toBe('supertags: [p]\ngabarits: [{id: t, version: 2}]');
    expect(ficheContentWith(c, 'Lieu', 'Nord')).toContain('Lieu: Nord');
  });
  test('position dans le document, avec ou sans frontmatter', () => {
    const doc = '---\na: 1\n---\n\n' + F + '123-fiche\nÂge: 1\n' + F + '\n\nTexte';
    const r = ficheRangeIn(doc)!;
    expect(doc.slice(r.from, r.to)).toBe(F + '123-fiche\nÂge: 1\n' + F);
    expect(r.content).toBe('Âge: 1');
    const r2 = ficheRangeIn(F + '123-fiche\nx: 1\n' + F)!;
    expect(r2.from).toBe(0);
    expect(ficheRangeIn('Texte\n' + F + '123-fiche\nx: 1\n' + F)).toBeNull();
  });
});
