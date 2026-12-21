import { describe, expect, it, vi } from 'vitest';

import { loadEllieGraph, resetEllieGraphCache } from '../ai/ellieGraphIndex';
import { parseNote } from '../linkIndex/noteLinks';
import type { IndexEntry } from '../linkIndex/vaultLinkIndex';
import { createOccurrencesBridge } from '../occurrences/occurrencesBridgeCore';
import { runVaultFormulaJob } from '../properties/formulas/vaultFormulas';
import { createPropertiesBridge } from '../properties/propertiesBridgeCore';
import { absorbFrontmatterValues, type PropertyValueIndex } from '../properties/propertyValueSuggestions';

function entryOf(content: string, modifiedAt = 1000): IndexEntry {
  return { ...parseNote(content, true), modifiedAt };
}

describe('Élimination des relectures complètes du coffre', () => {
  it('propertiesBridgeCore.scanVault et migrate réutilisent l’index sans relire les notes déjà indexées', async () => {
    const files: Record<string, string> = {
      '.123ecriture/properties.json': JSON.stringify([{ id: '1', name: 'Statut', type: 'text', createdAt: '2026-01-01' }]),
      'a.md': '---\nStatut: brouillon\n---\nTexte A',
      'b.md': '---\nAuteur: Marianne\n---\nTexte B',
      'c.md': '---\nAuteur: Autre\n---\nTexte C',
    };
    const index = new Map<string, IndexEntry>([
      ['a.md', entryOf(files['a.md'])],
      ['b.md', entryOf(files['b.md'])],
      ['c.md', entryOf(files['c.md'])],
    ]);
    const readText = vi.fn(async (relPath: string) => {
      if (!(relPath in files)) throw new Error('ENOENT');
      return files[relPath];
    });
    const writeText = vi.fn(async (relPath: string, content: string) => {
      files[relPath] = content;
    });

    const bridge = createPropertiesBridge({
      readText,
      writeText,
      listNotes: async () => ['a.md', 'b.md', 'c.md'],
      getIndexedFrontmatter: (relPath) => index.get(relPath)?.data,
      newId: () => 'new-id',
      now: () => '2026-12-21T00:00:00.000Z',
    });

    // 1. scanVault : 0 lecture de note Markdown (seul properties.json est lu)
    const scan = await bridge.scanVault();
    expect(scan.createdCount).toBe(1); // Auteur détecté sans lire a/b/c
    expect(scan.usage['Statut']).toBe(1);
    expect(scan.usage['Auteur']).toBe(2);
    const noteReadsDuringScan = readText.mock.calls.filter(([p]) => !p.startsWith('.123ecriture/'));
    expect(noteReadsDuringScan).toHaveLength(0);

    // 2. migrate (renommage de Statut -> Etat) : seule a.md est lue (1 fichier au lieu de 3)
    readText.mockClear();
    const updated = await bridge.update('1', { name: 'Etat' });
    expect(updated.migration?.migratedCount).toBe(1);
    const noteReadsDuringMigrate = readText.mock.calls.filter(([p]) => !p.startsWith('.123ecriture/'));
    expect(noteReadsDuringMigrate).toEqual([['a.md']]);
  });

  it('occurrencesBridgeCore.findNotes et rename pré-filtrent via wordIndex (1 lecture au lieu de N)', async () => {
    const files: Record<string, string> = {
      '.123ecriture/occurrences.json': JSON.stringify([{ id: 'o1', word: 'Dragon', description: 'Créature' }]),
      'n1.mdx': 'Un {{Dragon}} dort dans la grotte.',
      'n2.mdx': 'Une forêt calme sans monstre.',
      'n3.mdx': 'Un château sur la colline.',
      'n4.mdx': 'Une rivière paisible.',
    };
    const index = new Map<string, IndexEntry>(
      Object.entries(files)
        .filter(([p]) => p.endsWith('.mdx'))
        .map(([p, c]) => [p, entryOf(c)]),
    );
    const readText = vi.fn(async (relPath: string) => files[relPath]);
    const writeText = vi.fn(async (relPath: string, content: string) => {
      files[relPath] = content;
    });

    const bridge = createOccurrencesBridge({
      readText,
      writeText,
      listNotes: async () => ['n1.mdx', 'n2.mdx', 'n3.mdx', 'n4.mdx'],
      getIndexedWords: (relPath) => index.get(relPath)?.words,
      newId: () => 'o-new',
    });

    const found = await bridge.findNotes('Dragon');
    expect(found).toEqual(['n1.mdx']);
    expect(readText.mock.calls.filter(([p]) => p.endsWith('.mdx'))).toEqual([['n1.mdx']]);

    readText.mockClear();
    await bridge.update('o1', { word: 'Wyverne' });
    expect(files['n1.mdx']).toContain('{{Wyverne}}');
    expect(readText.mock.calls.filter(([p]) => p.endsWith('.mdx'))).toEqual([['n1.mdx']]);
  });

  it('loadEllieGraph réutilise linkSnapshot sans lire une seule note sur disque', async () => {
    resetEllieGraphCache();
    const tree: VaultTreeNode[] = [
      { type: 'note', relPath: 'a.md', name: 'a.md', kind: 'markdown', modifiedAt: 1000 },
      { type: 'note', relPath: 'b.md', name: 'b.md', kind: 'markdown', modifiedAt: 2000 },
    ];
    const entries = new Map<string, IndexEntry>([
      ['a.md', entryOf('Lien vers [[b]] #tag1', 1000)],
      ['b.md', entryOf('Contenu B', 2000)],
    ]);
    const readNote = vi.fn(async () => {
      throw new Error('Ne doit pas lire le disque !');
    });

    const graph = await loadEllieGraph({
      vaultKey: '/vault-test',
      tree,
      readNote,
      groups: [{ id: 'g1', query: 'tag:#tag1', color: '#ff0000' }],
      linkSnapshot: { vaultKey: '/vault-test', entries },
      now: () => 50_000,
    });

    expect(readNote).not.toHaveBeenCalled();
    expect(graph.index.out.get('a.md')).toEqual(['b.md']);
    expect(graph.groupOf.get('a.md')).toBe(0);
  });

  it('runVaultFormulaJob saute les notes sans la propriété via hasIndexedProperty', async () => {
    const files: Record<string, string> = {
      'has.md': '---\nScore: 1\n---\nBonjour',
      'no1.md': '---\nAutre: 2\n---\nSans score',
      'no2.md': 'Texte brut',
    };
    const readNote = vi.fn(async (p: string) => files[p]);
    const summary = await runVaultFormulaJob({
      relPaths: ['has.md', 'no1.md', 'no2.md'],
      name: 'Score',
      formula: '2 + 2',
      readNote,
      hasIndexedProperty: (p) => p === 'has.md',
      ctxFor: (_relPath, body) => ({ body, title: 'has', path: 'has.md', fileName: 'has.md', createdAt: null, updatedAt: null, createdAtMs: 0, modifiedAtMs: 0, nowMs: Date.now(), backlinks: null }),
    });

    expect(summary.scanned).toBe(3);
    expect(summary.withProperty).toBe(1);
    expect(summary.changed).toBe(1);
    expect(readNote).toHaveBeenCalledTimes(1);
    expect(readNote).toHaveBeenCalledWith('has.md');
  });

  it('dérivation des valeurs de propriétés depuis un snapshot d’index exclut les clés système', () => {
    const entries = new Map<string, IndexEntry>([
      ['a.md', entryOf('---\nStatut: En cours\ncreated: 2026-01-01\n---\n')],
      ['b.md', entryOf('---\nStatut: En cours\n---\n')],
    ]);
    const idx: PropertyValueIndex = new Map();
    for (const entry of entries.values()) absorbFrontmatterValues(idx, entry.data);
    expect(idx.get('statut')?.get('En cours')).toBe(2);
    expect(idx.has('created')).toBe(false);
  });
});
