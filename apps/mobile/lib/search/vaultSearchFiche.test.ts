import { describe, expect, test } from 'vitest';

import { compileGroupQuery } from '../graph/graphGroups';
import { documentMatches } from './queryMatch';
import { parseNote } from './vaultSearch';

const fence = '\u0060'.repeat(3);
const raw = '---\ntags: [brouillon]\n---\n' + fence + '123-fiche\nsupertags: [personnage]\nFaction: "[[Les Ailés]]"\n' + fence + '\nLyra vole.';

describe('la recherche (et l’Assistant) lit les fiches', () => {
  test('valeurs de la fiche = propriétés, supertags = tags, corps intact', () => {
    const n = parseNote(raw, 1);
    expect(n.data.tags).toEqual(['brouillon', 'personnage']);
    expect(n.body).toContain('Lyra vole.');
    const doc = { relPath: 'Lyra.md', name: 'Lyra', fileName: 'Lyra.md', kind: 'markdown' as const, body: n.body, properties: n.data };
    expect(documentMatches(doc, compileGroupQuery('tag:personnage')!.ast, { strict: true })).toBe(true);
    expect(documentMatches(doc, compileGroupQuery('[Faction:Ailés]')!.ast)).toBe(true);
    expect(documentMatches(doc, compileGroupQuery('tag:brouillon')!.ast, { strict: true })).toBe(true);
  });
});
