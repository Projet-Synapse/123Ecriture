import { describe, expect, test } from 'vitest';

import { refreshRendus } from '../smartBlocks/rendu';
import { parseRequete, requeteMarkdown, runRequete, serializeRequete, setRequeteSource } from './requete';

const entries: [string, { tags: string[]; data: Record<string, unknown> }][] = [
  ['Persos/Lyra.md', { tags: ['personnage'], data: { Âge: 900, Faction: '[[Les Ailés]]' } }],
  ['Persos/Orin.md', { tags: ['personnage', 'mage'], data: { Âge: 40, Faction: '[[Port]]' } }],
  ['Persos/Kael.md', { tags: ['personnage'], data: { Âge: 120 } }],
  ['Lieux/Port.md', { tags: ['lieu'], data: {} }],
];

describe('bloc 123-requete', () => {
  test('lecture / écriture', () => {
    const r = parseRequete('requete: "tag:personnage"\ncolonnes: [Âge, Faction]\ntri: -Âge\nlimite: 2');
    expect(r).toEqual({ requete: 'tag:personnage', colonnes: ['Âge', 'Faction'], tri: '-Âge', limite: 2 });
    expect(parseRequete(serializeRequete(r))).toEqual(r);
  });
  test('tags, tri numérique décroissant, limite', () => {
    const res = runRequete(parseRequete('requete: tag:personnage\ncolonnes: [Âge]\ntri: -Âge\nlimite: 2'), entries);
    expect(res.total).toBe(3);
    expect(res.rows.map((r) => r.title)).toEqual(['Lyra', 'Kael']);
    expect(requeteMarkdown(res)).toContain('| [[Lyra]] | 900 |');
    expect(requeteMarkdown(res)).toContain('2 sur 3 notes');
  });
  test('propriété et texte refusé', () => {
    expect(runRequete(parseRequete('requete: [Faction:Port]'), entries).rows.map((r) => r.title)).toEqual(['Orin']);
    expect(runRequete(parseRequete('requete: dragon'), entries).error).toMatch(/texte des notes/);
  });
  test('premier consommateur de 123-rendu', () => {
    setRequeteSource(() => entries);
    const fence = '\u0060'.repeat(3);
    const note = 'Avant\n\n' + fence + '123-requete\nrequete: tag:mage\n' + fence + '\n\nAprès';
    const out = refreshRendus(note, { relPath: 'Index.md', body: note }).text ?? '';
    expect(out).toContain('<!-- 123-rendu:debut -->');
    expect(out).toContain('[[Orin]]');
    expect(refreshRendus(out, { relPath: 'Index.md', body: out }).text).toBeNull();
  });
});
