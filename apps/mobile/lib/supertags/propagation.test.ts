import { describe, expect, test } from 'vitest';

import { keepsAllLines, propagateBody, propagateNote } from './propagation';
import { dataBlockOf } from './dataBlock';

const F = '```';
const tpl = '## Apparence\n\n## Histoire\n\n## Relations\n';

describe('propagation des gabarits liés', () => {
  test('ajoute les sections manquantes à leur place', () => {
    const p = propagateBody('## Apparence\nGrande.\n\n## Relations\nAmie de Kael.\n', tpl);
    expect(p.added).toEqual(['Histoire']);
    expect(p.body).toBe('## Apparence\nGrande.\n\n## Histoire\n\n## Relations\nAmie de Kael.\n');
  });
  test('réorganise sans rien perdre, sections personnelles attachées', () => {
    const body = 'Intro.\n\n## Relations\nAmie.\n\n## Notes perso\nIdée.\n\n## Apparence\nGrande.\n';
    const p = propagateBody(body, tpl);
    expect(p.moved.length).toBeGreaterThan(0);
    expect(p.body.indexOf('## Apparence')).toBeLessThan(p.body.indexOf('## Relations'));
    expect(p.body.indexOf('## Relations')).toBeLessThan(p.body.indexOf('## Notes perso'));
    expect(p.body.startsWith('Intro.')).toBe(true);
    expect(keepsAllLines(body, p.body)).toBe(true);
  });
  test('titre en double : conflit, ajout seulement', () => {
    const body = '## Apparence\nA\n\n## Apparence\nB\n';
    const p = propagateBody(body, tpl);
    expect(p.conflicts[0]).toContain('double');
    expect(p.body.startsWith(body.trimEnd())).toBe(true);
    expect(p.body).toContain('## Histoire');
  });
  test('rien à faire : corps identique', () => {
    const body = '## Apparence\n\n## Histoire\n\n## Relations\n';
    expect(propagateBody(body, tpl).body).toBe(body);
  });
  test('note complète : version du lien mise à jour, note non liée ignorée', () => {
    const note = F + '123-fiche\nsupertags: [p]\ngabarits: [{id: t1, version: 1}]\n' + F + '\n\n## Apparence\nGrande.\n';
    const r = propagateNote(note, { id: 't1', version: 3, body: tpl })!;
    expect(r.changed).toBe(true);
    expect(dataBlockOf(r.content).templates).toEqual([{ id: 't1', version: 3 }]);
    expect(r.content).toContain('Grande.');
    expect(propagateNote(note, { id: 'autre', version: 1, body: tpl })).toBeNull();
  });
});
