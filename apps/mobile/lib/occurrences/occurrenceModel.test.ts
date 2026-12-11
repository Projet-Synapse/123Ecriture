import { describe, expect, it } from 'vitest';

import { renderDefinitionHtml } from './definitionHtml';
import { applyOccurrencePatch, cleanKeywords, createOccurrenceRecord, effectiveKeywords, normalizeOccurrenceRecords } from './occurrenceModel';
import { createOccurrencesBridge, OCCURRENCES_PATH } from './occurrencesBridgeCore';

const now = new Date('2026-12-11T10:00:00.000Z');

describe('modèle des occurrences', () => {
  it('lecture tolérante et compatibilité des anciennes entrées', () => {
    const out = normalizeOccurrenceRecords([
      { id: 'a', word: 'Merlin', description: 'Mage', createdAt: 'x' },
      { id: '', word: 'X' },
      'n’importe quoi',
      { id: 'b', word: 'Dame', keywords: ['la Dame du Lac', 3, ' la  dame du lac '], color: '#f00', notePath: 'P/Dame.mdx' },
    ]);
    expect(out).toHaveLength(2);
    expect(effectiveKeywords(out[0])).toEqual(['Merlin']);
    expect(out[1].keywords).toEqual(['la Dame du Lac']);
    expect(out[1].color).toBe('#f00');
    expect(normalizeOccurrenceRecords({})).toEqual([]);
  });
  it('dédoublonne sans casse mais garde les accents distincts', () => {
    expect(cleanKeywords(['Élan', 'élan', 'elan', '  '])).toEqual(['Élan', 'elan']);
  });
  it('création puis modification (mots-clés, note, couleur, date)', () => {
    let entries = createOccurrenceRecord([], 'Merlin', 'Un mage', 'id1', now);
    expect(entries[0].keywords).toEqual(['Merlin']);
    expect(() => createOccurrenceRecord(entries, 'merlin', '', 'id2', now)).toThrow();
    const later = new Date('2026-12-12T10:00:00.000Z');
    const res = applyOccurrencePatch(entries, 'id1', { word: 'Myrddin', keywords: ['Merlin', 'Myrddin'], notePath: 'Merlin.mdx', color: '#0af' }, later);
    expect(res.renamed).toEqual({ from: 'Merlin', to: 'Myrddin' });
    entries = res.entries;
    expect(entries[0]).toMatchObject({ word: 'Myrddin', keywords: ['Merlin', 'Myrddin'], notePath: 'Merlin.mdx', color: '#0af', updatedAt: later.toISOString() });
    const cleared = applyOccurrencePatch(entries, 'id1', { notePath: null, color: '' }, later).entries[0];
    expect(cleared.notePath).toBeUndefined();
    expect(cleared.color).toBeUndefined();
  });
});

describe('pont générique (Android)', () => {
  it('écrit seulement occurrences.json, et ne réécrit que les notes avec {{ancien}}', async () => {
    const files = new Map<string, string>([
      ['A.mdx', 'Texte avec {{Merlin}}'],
      ['B.mdx', 'Merlin sans accolades'],
    ]);
    const writes: string[] = [];
    let n = 0;
    const bridge = createOccurrencesBridge({
      readText: async (p) => {
        const v = files.get(p);
        if (v === undefined) throw new Error('absent');
        return v;
      },
      writeText: async (p, c) => {
        writes.push(p);
        files.set(p, c);
      },
      listNotes: async () => ['A.mdx', 'B.mdx'],
      newId: () => `id${++n}`,
    });
    const created = await bridge.create('Merlin');
    expect(writes).toEqual([OCCURRENCES_PATH]);
    await bridge.update(created[0].id, { word: 'Myrddin' });
    expect(writes).toEqual([OCCURRENCES_PATH, 'A.mdx', OCCURRENCES_PATH]);
    expect(files.get('A.mdx')).toBe('Texte avec {{Myrddin}}');
    expect(files.get('B.mdx')).toBe('Merlin sans accolades');
    expect(await bridge.findNotes('Myrddin')).toEqual(['A.mdx']);
    const before = writes.length;
    await bridge.remove('inconnu');
    expect(writes.length).toBe(before);
  });
});

describe('aperçu de définition (HTML sûr)', () => {
  it('échappe le HTML et rend un petit sous-ensemble Markdown', () => {
    const html = renderDefinitionHtml('# Titre\n**gras** et *ital* <script>x</script>\n- un [[Note|alias]]\n- [lien](http://x)');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<strong>Titre</strong>');
    expect(html).toContain('<strong>gras</strong>');
    expect(html).toContain('<em>ital</em>');
    expect(html).toContain('<li>un <span class="cm-occ-link">alias</span></li>');
    expect(html).not.toContain('href');
    expect(renderDefinitionHtml('')).toBe('');
  });
});
