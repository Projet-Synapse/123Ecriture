import { describe, expect, test } from 'vitest';

import { findSmartBlocks, leadingSmartBlock, registerSmartBlockType, serializeSmartBlock, smartBlockType, updateSmartBlocks } from './smartBlocks';
import '../supertags/dataBlock';

const F = '```';

describe('interfaces intelligentes', () => {
  test('bloc en tête seulement', () => {
    expect(leadingSmartBlock('\n' + F + '123-fiche\na: 1\n' + F + '\n\nX', 'fiche')?.rest).toBe('X');
    expect(leadingSmartBlock('X\n' + F + '123-fiche\na: 1\n' + F + '\n', 'fiche')).toBeNull();
  });
  test('trouve les blocs typés, ignore le code ordinaire', () => {
    const t = 'a\n' + F + '123-requete\nq\n' + F + '\nb\n' + F + 'js\nx\n' + F + '\n';
    expect(findSmartBlocks(t).map((b) => [b.type, b.content])).toEqual([['requete', 'q']]);
  });
  test('la fiche est enregistrée', () => {
    const def = smartBlockType('fiche');
    expect(def?.placement).toBe('head');
    expect(def?.parse('supertags: [a]\nb: 1')).toEqual({ data: { b: 1 }, tags: ['a'] });
  });
  test('mise à jour automatique d’un type (exemple de sommaire)', () => {
    registerSmartBlockType<string>({
      type: 'test-sommaire', label: 'Test', placement: 'anywhere',
      parse: (c) => c, serialize: (v) => v,
      update: (v, ctx) => { const next = [...ctx.body.matchAll(/^## (.+)$/gm)].map((m) => '- ' + m[1]).join('\n'); return next === v ? null : next; },
    });
    const body = '## Un\n' + F + '123-test-sommaire\n- Vieux\n' + F + '\n## Deux\n';
    const out = updateSmartBlocks(body, { relPath: 'n.md', body });
    expect(out).toBe('## Un\n' + serializeSmartBlock('test-sommaire', '- Un\n- Deux') + '## Deux\n');
    expect(updateSmartBlocks(out!, { relPath: 'n.md', body: out! })).toBeNull();
  });
});
