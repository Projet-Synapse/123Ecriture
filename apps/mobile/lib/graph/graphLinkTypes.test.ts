import { describe, expect, it } from 'vitest';

import { addTypedLinks, isEdgeVisible, normalizeHiddenLinkTypes, pairKey, TEXT_LINK_TYPE, typedLinks } from './graphLinkTypes';

const note = '---\nparent: "[[Marie]]"\nAmi: ["[[Paul]]", "[[Léa|la sœur]]"]\nstatut: fini\n---\nVoir [[Paul]] et [[Autre]].';

describe('typedLinks', () => {
  it('propriétés → leur nom ; corps → texte', () => {
    expect(typedLinks(note)).toEqual([
      { target: 'Marie', type: 'parent' },
      { target: 'Paul', type: 'ami' },
      { target: 'Léa', type: 'ami' },
      { target: 'Paul', type: TEXT_LINK_TYPE },
      { target: 'Autre', type: TEXT_LINK_TYPE },
    ]);
  });

  it('sans frontmatter : tout est du texte', () => {
    expect(typedLinks('[[A]]')).toEqual([{ target: 'A', type: TEXT_LINK_TYPE }]);
  });
});

describe('table des types', () => {
  const resolve = (raw: string) => (['Marie', 'Paul', 'Léa'].includes(raw) ? `${raw}.md` : null);
  const table = new Map<string, Set<string>>();
  const counts = new Map<string, number>();
  addTypedLinks(table, counts, 'Moi.md', typedLinks(note), resolve);

  it('types par arête (non orientée), cibles inconnues ignorées', () => {
    expect([...(table.get(pairKey('Paul.md', 'Moi.md')) ?? [])].sort()).toEqual(['ami', 'texte']);
    expect([...(table.get(pairKey('Moi.md', 'Marie.md')) ?? [])]).toEqual(['parent']);
    expect(table.size).toBe(3);
    expect(Object.fromEntries(counts)).toEqual({ parent: 1, ami: 2, texte: 1 });
  });

  it('une arête est cachée seulement si tous ses types le sont', () => {
    const paul = table.get(pairKey('Moi.md', 'Paul.md'));
    expect(isEdgeVisible(paul, new Set(['ami']))).toBe(true);
    expect(isEdgeVisible(paul, new Set(['ami', 'texte']))).toBe(false);
    expect(isEdgeVisible(undefined, new Set(['texte']))).toBe(true);
    expect(isEdgeVisible(paul, new Set())).toBe(true);
  });
});

describe('normalizeHiddenLinkTypes', () => {
  it('minuscules, dédoublonné, vide → undefined', () => {
    expect(normalizeHiddenLinkTypes(['Ami', 'ami', ' texte ', 3])).toEqual(['ami', 'texte']);
    expect(normalizeHiddenLinkTypes([])).toBeUndefined();
    expect(normalizeHiddenLinkTypes('x')).toBeUndefined();
  });
});
