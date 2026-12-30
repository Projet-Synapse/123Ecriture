import { describe, expect, it } from 'vitest';

import { parseCardMarkdown, readCollapsedSections, toggleCollapsedSection, toggleTaskLine, visibleCardLines } from './canvasMarkdown';

describe('canvasMarkdown', () => {
  it('reconnaît puces, listes numérotées, cases et titres', () => {
    const lines = parseCardMarkdown('# Titre\n- puce\n  - sous\n1. un\n2) deux\n- [ ] à faire\n- [x] fait\ntexte **gras**');
    expect(lines.map((l) => l.kind)).toEqual(['heading', 'bullet', 'bullet', 'number', 'number', 'task', 'task', 'text']);
    expect(lines[2]).toMatchObject({ depth: 1 });
    expect(lines[3]).toMatchObject({ index: '1' });
    expect(lines[6]).toMatchObject({ checked: true });
    expect((lines[7] as { parts: unknown }).parts).toEqual([{ text: 'texte ', bold: false }, { text: 'gras', bold: true }]);
  });

  it('replie une section de titre jusqu’au titre suivant de niveau égal ou inférieur', () => {
    const lines = parseCardMarkdown('# A\ncontenu A\n## A1\nsous A1\n# B\ncontenu B');
    const vis = visibleCardLines(lines, new Set(['h:A']));
    expect(vis.map((v) => v.line.line)).toEqual([0, 4, 5]);
    const vis2 = visibleCardLines(lines, new Set(['h:A1']));
    expect(vis2.map((v) => v.line.line)).toEqual([0, 1, 2, 4, 5]);
  });

  it('replie un bloc <details> et masque les balises', () => {
    const lines = parseCardMarkdown('<details>\n<summary>Infos</summary>\ncaché\n</details>\naprès');
    expect(visibleCardLines(lines, new Set()).map((v) => v.line.line)).toEqual([1, 2, 4]);
    expect(visibleCardLines(lines, new Set(['d:0'])).map((v) => v.line.line)).toEqual([1, 4]);
  });

  it('bascule une case à cocher sans toucher au reste', () => {
    const t = '- [ ] a\n- [x] b';
    expect(toggleTaskLine(t, 0)).toBe('- [x] a\n- [x] b');
    expect(toggleTaskLine(t, 1)).toBe('- [ ] a\n- [ ] b'.replace('- [ ] a', '- [ ] a'));
    expect(toggleTaskLine('texte', 0)).toBe('texte');
  });

  it('lit et bascule collapsedSections', () => {
    expect([...readCollapsedSections({ collapsedSections: ['h:A', 3] })]).toEqual(['h:A']);
    expect(toggleCollapsedSection(new Set(), 'h:A')).toEqual(['h:A']);
    expect(toggleCollapsedSection(new Set(['h:A']), 'h:A')).toBeUndefined();
  });
});
