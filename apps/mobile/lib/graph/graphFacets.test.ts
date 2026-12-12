import { describe, expect, it } from 'vitest';

import {
  addFilterProperty,
  collectFacetIndex,
  extractNoteFacets,
  isFilterActive,
  normalizeGraphFilter,
  noteMatchesFilter,
  removeFilterProperty,
  toggleFilterTag,
  toggleFilterValue,
} from './graphFacets';
import { generateSyntheticVault } from '../search/syntheticVault';

const roman = extractNoteFacets('---\ntags: [Projet/Roman, perso]\nstatut: En cours\npersonnages:\n  - Alice\n  - Bob\nnote: 4\nvide:\n---\nTexte avec #idée et #Projet/roman.');
const essai = extractNoteFacets('---\ntags: "travail, #urgent"\nstatut: fini\n---\nRien.');
const nue = extractNoteFacets('Sans frontmatter mais #perso');

describe('extractNoteFacets', () => {
  it('tags du frontmatter (liste, texte) et du corps, en minuscules, sans #', () => {
    expect(roman.tags.sort()).toEqual(['idée', 'perso', 'projet/roman']);
    expect(essai.tags.sort()).toEqual(['travail', 'urgent']);
    expect(nue.tags).toEqual(['perso']);
  });

  it('propriétés et valeurs aplaties ; propriété vide = présente sans valeur', () => {
    expect(roman.props.statut).toEqual(['En cours']);
    expect(roman.props.personnages).toEqual(['Alice', 'Bob']);
    expect(roman.props.note).toEqual(['4']);
    expect(roman.props.vide).toEqual([]);
    expect('tags' in roman.props).toBe(false);
  });

  it('fichier non Markdown : rien', () => {
    expect(extractNoteFacets('#tag', false)).toEqual({ tags: [], props: {}, data: {} });
  });
});

describe('frontmatterKeys (valeurs encore à migrer)', () => {
  it('ne garde que les clés absentes de la fiche, sans les tags', () => {
    const fence = '`'.repeat(3);
    const md = '---\ntags: [personnage]\nÂge: 30\nFaction: x\n---\n' + fence + '123-fiche\nfaction: "[[A]]"\n' + fence + '\nTexte';
    expect(extractNoteFacets(md).frontmatterKeys).toEqual(['Âge']);
  });
});

describe('noteMatchesFilter', () => {
  it('filtre vide ou inactif : tout passe, même une note non lue', () => {
    expect(noteMatchesFilter(undefined, undefined)).toBe(true);
    expect(noteMatchesFilter(undefined, {})).toBe(true);
    expect(isFilterActive({ tags: [] })).toBe(false);
  });

  it('note non lue + filtre actif : masquée', () => {
    expect(noteMatchesFilter(undefined, { tags: ['perso'] })).toBe(false);
  });

  it('tags : au moins un / tous, sous-tags reconnus, casse ignorée', () => {
    expect(noteMatchesFilter(roman, { tags: ['projet'] })).toBe(true);
    expect(noteMatchesFilter(roman, { tags: ['proj'] })).toBe(false);
    expect(noteMatchesFilter(essai, { tags: ['perso', 'urgent'] })).toBe(true);
    expect(noteMatchesFilter(essai, { tags: ['perso', 'urgent'], tagMode: 'all' })).toBe(false);
    expect(noteMatchesFilter(roman, { tags: ['perso', 'idée'], tagMode: 'all' })).toBe(true);
  });

  it('propriétés : présence, valeur, plusieurs valeurs (OU), critères combinés (ET)', () => {
    expect(noteMatchesFilter(roman, { props: [{ key: 'Statut', values: [] }] })).toBe(true);
    expect(noteMatchesFilter(nue, { props: [{ key: 'statut', values: [] }] })).toBe(false);
    expect(noteMatchesFilter(roman, { props: [{ key: 'statut', values: ['en cours'] }] })).toBe(true);
    expect(noteMatchesFilter(essai, { props: [{ key: 'statut', values: ['en cours'] }] })).toBe(false);
    expect(noteMatchesFilter(essai, { props: [{ key: 'statut', values: ['en cours', 'FINI'] }] })).toBe(true);
    expect(noteMatchesFilter(roman, { props: [{ key: 'personnages', values: ['bob'] }] })).toBe(true);
    expect(noteMatchesFilter(roman, { props: [{ key: 'vide', values: [] }] })).toBe(true);
    expect(
      noteMatchesFilter(roman, { tags: ['perso'], props: [{ key: 'statut', values: ['en cours'] }, { key: 'note', values: ['4'] }] }),
    ).toBe(true);
    expect(noteMatchesFilter(roman, { tags: ['travail'], props: [{ key: 'statut', values: ['en cours'] }] })).toBe(false);
  });
});

describe('collectFacetIndex', () => {
  it('effectifs des tags, des propriétés et de leurs valeurs, triés', () => {
    const index = collectFacetIndex([roman, essai, nue]);
    expect(index.tags[0]).toEqual({ name: 'perso', count: 2 });
    const statut = index.props.find((p) => p.key === 'statut');
    expect(statut?.count).toBe(2);
    expect(statut?.values.map((v) => v.value).sort()).toEqual(['En cours', 'fini']);
  });
});

describe('normalisation et modifications', () => {
  it('lecture tolérante', () => {
    expect(normalizeGraphFilter(undefined)).toBeUndefined();
    expect(normalizeGraphFilter({ tags: [], props: [] })).toBeUndefined();
    expect(normalizeGraphFilter({ tags: ['#A', 'a', 3], tagMode: 'all', props: [{ key: ' s ', values: ['x', 'x', 2] }, { key: 'S' }, { key: '' }] })).toEqual({
      tags: ['a'],
      tagMode: 'all',
      props: [{ key: 's', values: ['x'] }],
    });
  });

  it('ajouts / retraits immuables', () => {
    let f = toggleFilterTag(undefined, '#Perso');
    expect(f).toEqual({ tags: ['perso'] });
    f = addFilterProperty(f, 'statut');
    f = toggleFilterValue(f, 'statut', 'fini');
    expect(f).toEqual({ tags: ['perso'], props: [{ key: 'statut', values: ['fini'] }] });
    expect(toggleFilterValue(f, 'STATUT', 'Fini')).toEqual({ tags: ['perso'], props: [{ key: 'statut', values: [] }] });
    f = removeFilterProperty(f, 'statut');
    expect(toggleFilterTag(f, 'perso')).toBeUndefined();
  });
});

describe('sans gel sur un grand coffre', () => {
  it('évaluer un filtre sur 5 000 notes prend quelques millisecondes', () => {
    const all = generateSyntheticVault(5000).map((n) => extractNoteFacets(n.content));
    expect(all.filter((f) => f.props.statut).length).toBe(5000);
    const filter = { tags: ['magie', 'lieu'], props: [{ key: 'statut', values: ['fini', 'en cours'] }] };
    const start = performance.now();
    let kept = 0;
    for (let round = 0; round < 10; round++) kept = all.filter((f) => noteMatchesFilter(f, filter)).length;
    const perRound = (performance.now() - start) / 10;
    expect(perRound).toBeLessThan(50);
    expect(kept).toBeGreaterThan(0);
  });
});
