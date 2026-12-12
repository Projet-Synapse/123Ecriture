import { describe, expect, it } from 'vitest';

import { reorderFrontmatterContent, rewriteFrontmatterPreserving } from './frontmatterReorder';
import { parseFrontmatter } from './frontmatter';

const note = (yaml: string, body = '\nCorps.\n') => `---\n${yaml}\n---\n${body}`;

describe('reorderFrontmatterContent', () => {
  it('réordonne les clés', () => {
    const c = note('a: 1\nb: 2\nc: 3');
    expect(reorderFrontmatterContent(c, ['c', 'a', 'b'])).toBe(note('c: 3\na: 1\nb: 2'));
  });

  it("rend le contenu identique si l'ordre ne change pas", () => {
    const c = note('# c\na:   1\n\nb: [x, y]');
    expect(reorderFrontmatterContent(c, ['a', 'b'])).toBe(c);
    expect(reorderFrontmatterContent(c, ['a'])).toBe(c);
  });

  it('préserve commentaires, guillemets, listes en ligne, zéros, lignes vides', () => {
    const yaml = [
      '# en tête',
      "Modifié: '2026-12-01T10:00:00.000Z'   # en ligne",
      '',
      '# à propos de Source',
      'Source:',
      '  - Manuel de base',
      'Tags: [GUIDES, "A B"]',
      '"clé citée": "a: b"',
      'nombre: 007',
      'texte: |',
      '  ligne 1',
      '',
      '  ligne 2',
      'created: 2026-08-03T22:36:16.094Z',
    ].join('\n');
    const c = note(yaml);
    const out = reorderFrontmatterContent(c, ['created', 'Modifié', 'Source', 'Tags', 'clé citée', 'nombre', 'texte']);
    expect(out).toBe(
      note(
        [
          '# en tête',
          'created: 2026-08-03T22:36:16.094Z',
          "Modifié: '2026-12-01T10:00:00.000Z'   # en ligne",
          '',
          '# à propos de Source',
          'Source:',
          '  - Manuel de base',
          'Tags: [GUIDES, "A B"]',
          '"clé citée": "a: b"',
          'nombre: 007',
          'texte: |',
          '  ligne 1',
          '',
          '  ligne 2',
        ].join('\n'),
      ),
    );
    const before = parseFrontmatter(c).data;
    const after = parseFrontmatter(out).data;
    for (const k of Object.keys(before)) expect(after[k]).toEqual(before[k]);
  });

  it('déplace un bloc avec liste en colonne 0 et bloc >', () => {
    const c = note('a:\n- x\n- y\nb: >\n  texte\n  suite\nc: 3');
    expect(reorderFrontmatterContent(c, ['c', 'b', 'a'])).toBe(note('c: 3\nb: >\n  texte\n  suite\na:\n- x\n- y'));
  });

  it('laisse en place les clés masquées (_formules)', () => {
    const c = note('a: 1\n_formules:\n  a: x\nb: 2\nc: 3');
    expect(reorderFrontmatterContent(c, ['c', 'b', 'a'])).toBe(note('c: 3\n_formules:\n  a: x\nb: 2\na: 1'));
  });

  it('ignore une clé demandée absente', () => {
    const c = note('a: 1\nb: 2');
    expect(reorderFrontmatterContent(c, ['b', 'zzz', 'a'])).toBe(note('b: 2\na: 1'));
  });

  it('conserve BOM, CRLF et corps', () => {
    const c = '\uFEFF---\r\na: 1\r\n# b\r\nb: 2\r\n---\r\n\r\nCorps\r\n';
    expect(reorderFrontmatterContent(c, ['b', 'a'])).toBe('\uFEFF---\r\n# b\r\nb: 2\r\na: 1\r\n---\r\n\r\nCorps\r\n');
  });

  it('gère un bloc sans fin de ligne finale avant la fermeture ? non : fichier finissant après ---', () => {
    const c = '---\na: 1\nb: 2\n---';
    expect(reorderFrontmatterContent(c, ['b', 'a'])).toBe('---\nb: 2\na: 1\n---');
  });

  it('objets imbriqués et valeurs identiques après réordonnancement', () => {
    const c = note('meta:\n  auteur: Moi\n  n: 2\ntags:\n  - a\nquand: 2026-01-01');
    const out = reorderFrontmatterContent(c, ['quand', 'tags', 'meta']);
    expect(Object.keys(parseFrontmatter(out).data)).toEqual(['quand', 'tags', 'meta']);
    expect(parseFrontmatter(out).data).toEqual(parseFrontmatter(c).data);
    expect(out).toContain('meta:\n  auteur: Moi\n  n: 2');
  });

  it('repli sur flow mapping : ordre juste, valeurs gardées', () => {
    const c = note('{a: 1, b: 2}');
    const out = reorderFrontmatterContent(c, ['b', 'a']);
    expect(Object.keys(parseFrontmatter(out).data)).toEqual(['b', 'a']);
  });

  it('sans frontmatter : inchangé', () => {
    expect(reorderFrontmatterContent('texte', ['b', 'a'])).toBe('texte');
  });
});


describe('rewriteFrontmatterPreserving', () => {
  it('actualise une date scalaire en gardant commentaires, guillemets et style', () => {
    const c = note("# tête\nModifié: 2026-12-01T10:00:00.000Z # suivi\nTags: [GUIDES]\n'x': 'y'\ncreated: 2026-08-03T22:36:16.094Z");
    const data = { ...parseFrontmatter(c).data, Modifié: '2026-12-12T13:09:06.891Z' };
    expect(rewriteFrontmatterPreserving(c, data)).toBe(
      note("# tête\nModifié: 2026-12-12T13:09:06.891Z # suivi\nTags: [GUIDES]\n'x': 'y'\ncreated: 2026-08-03T22:36:16.094Z"),
    );
  });
  it('garde les guillemets simples existants', () => {
    const c = note("modified: '2026-12-01T10:00:00.000Z'\nb: 2");
    const data = { ...parseFrontmatter(c).data, modified: '2026-12-12T00:00:00.000Z' };
    expect(rewriteFrontmatterPreserving(c, data)).toBe(note("modified: '2026-12-12T00:00:00.000Z'\nb: 2"));
  });
  it('rien à changer : identique', () => {
    const c = note('a:  1\n# c\nb: [1, 2]');
    expect(rewriteFrontmatterPreserving(c, parseFrontmatter(c).data)).toBe(c);
  });
  it('clé ajoutée en fin : ajoutée sans reformater', () => {
    const c = note('a: 1');
    const out = rewriteFrontmatterPreserving(c, { a: 1, modified: 'x' });
    expect(parseFrontmatter(out).data).toEqual({ a: 1, modified: 'x' });
  });
  it('CRLF conservé', () => {
    const c = '---\r\na: un\r\nb: 2\r\n---\r\n\r\nCorps';
    expect(rewriteFrontmatterPreserving(c, { a: 'deux', b: 2 })).toBe('---\r\na: deux\r\nb: 2\r\n---\r\n\r\nCorps');
  });
});

describe('rewriteFrontmatterPreserving — clés ajoutées/retirées', () => {
  it('retire le doublon modified sans reformater le reste', () => {
    const c = note("# tête\nModifié: 2026-12-01T10:00:00.000Z\nTags: [GUIDES]\nmodified: 2026-12-01T10:00:00.000Z\ncreated: 2026-08-03T22:36:16.094Z");
    const out = rewriteFrontmatterPreserving(c, { Modifié: '2026-12-12T13:00:00.000Z', Tags: ['GUIDES'], created: '2026-08-03T22:36:16.094Z' });
    expect(out).toBe(note("# tête\nModifié: 2026-12-12T13:00:00.000Z\nTags: [GUIDES]\ncreated: 2026-08-03T22:36:16.094Z"));
  });
  it('ajoute created/modified en fin sans reformater', () => {
    const c = note('Tags: [GUIDES]\nnombre: 007');
    const out = rewriteFrontmatterPreserving(c, { Tags: ['GUIDES'], nombre: 7, created: '2026-08-03T22:36:16.094Z' });
    expect(out).toBe(note('Tags: [GUIDES]\nnombre: 007\ncreated: 2026-08-03T22:36:16.094Z'));
  });
});
