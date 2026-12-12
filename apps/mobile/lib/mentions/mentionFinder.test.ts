import { describe, expect, it } from 'vitest';

import { createVaultLinkIndex } from '../linkIndex/vaultLinkIndex';
import { createMentionFinder } from './mentionFinder';

const OLD = 1_600_000_000_000;
const node = (relPath: string): VaultTreeNode => ({ type: 'note', relPath, name: relPath, kind: 'markdown', modifiedAt: OLD });

async function setup(files: Record<string, string>) {
  const reads: string[] = [];
  const readNote = async (p: string) => {
    reads.push(p);
    return files[p];
  };
  const index = createVaultLinkIndex({ readNote, now: () => OLD + 3_600_000 });
  await index.open('v');
  await index.syncTree(Object.keys(files).map(node));
  reads.length = 0;
  return { reads, readNote, index, finder: createMentionFinder() };
}

describe('mentionFinder', () => {
  it('ne lit que les notes candidates (pré-filtre par mots)', async () => {
    const env = await setup({
      'a.md': 'Une Enchanteresse arrive.',
      'b.md': 'Rien ici.',
      'c.md': '{{Enchanteresse}} déjà liée, et une enchanteresse non liée.',
      'd.md': 'enchanteresses au pluriel',
      'e.md': 'Du texte.',
    });
    const q = { id: '1', name: 'Enchanteresse', keywords: ['Enchanteresse'], linkedName: 'Enchanteresse' };
    const r = await env.finder.find(q, env.index.getSnapshot(), env.readNote);
    expect(env.reads.sort()).toEqual(['a.md', 'c.md']);
    expect(r.unlinked.map((n) => [n.relPath, n.count])).toEqual([['a.md', 1], ['c.md', 1]]);
    expect(r.linked.map((n) => [n.relPath, n.linked])).toEqual([['c.md', 1]]);
    expect(r.unlinkedTotal).toBe(2);
    expect(r.complete).toBe(true);
  });

  it("met en cache : une 2e recherche ne relit rien ; une note modifiée depuis l'éditeur est la seule relue", async () => {
    const env = await setup({ 'a.md': 'Enchanteresse', 'c.md': 'Enchanteresse aussi' });
    const q = { id: '1', name: 'Enchanteresse', keywords: ['Enchanteresse'] };
    await env.finder.find(q, env.index.getSnapshot(), env.readNote);
    env.reads.length = 0;
    await env.finder.find(q, env.index.getSnapshot(), env.readNote);
    expect(env.reads).toEqual([]);
    env.index.updateFromContent('a.md', 'plus rien');
    const r = await env.finder.find(q, env.index.getSnapshot(), env.readNote);
    expect(r.unlinked.map((n) => n.relPath)).toEqual(['c.md']);
    expect(env.reads).toEqual([]); // a.md n'est plus candidate
    env.index.updateFromContent('a.md', 'Enchanteresse revient');
    await env.finder.find(q, env.index.getSnapshot(), env.readNote);
    expect(env.reads).toEqual(['a.md']);
  });

  it('nouveaux mots-clés : nouvelle recherche (invalidation) ; exclut la note elle-même', async () => {
    const env = await setup({ 'Dragon.md': 'Le Dragon', 'x.md': 'un dragon des mers', 'y.md': 'dragons' });
    const base = { id: 'n', name: 'Dragon', excludePath: 'Dragon.md' };
    const r1 = await env.finder.find({ ...base, keywords: ['Dragon'] }, env.index.getSnapshot(), env.readNote);
    expect(r1.unlinked.map((n) => n.relPath)).toEqual(['x.md']);
    const r2 = await env.finder.find({ ...base, keywords: ['Dragon', 'dragons'] }, env.index.getSnapshot(), env.readNote);
    expect(r2.unlinked.map((n) => n.relPath).sort()).toEqual(['x.md', 'y.md']);
  });

  it('index incomplet : résultat signalé partiel', async () => {
    const files = { 'a.md': 'Enchanteresse' };
    const index = createVaultLinkIndex({ readNote: async (p) => files[p as 'a.md'] });
    await index.open('v');
    const pending = index.syncTree([node('a.md')]); // pas encore terminé
    const finder = createMentionFinder();
    const r = await finder.find({ id: '1', name: 'Enchanteresse', keywords: ['Enchanteresse'] }, index.getSnapshot(), async () => '');
    expect(r.complete).toBe(false);
    await pending;
  });

  it('anciennes entrées de cache (sans mots) : relues une fois par syncTree', async () => {
    const files = { 'a.md': 'Enchanteresse' };
    const saved = new Map<string, string>();
    const storage = { load: async (k: string) => saved.get(k) ?? null, save: async (k: string, j: string) => void saved.set(k, j) };
    const i1 = createVaultLinkIndex({ readNote: async (p) => files[p as 'a.md'], storage, saveDelayMs: 0, now: () => OLD + 3_600_000 });
    await i1.open('v');
    await i1.syncTree([node('a.md')]);
    await new Promise((r) => setTimeout(r, 5));
    const old = JSON.parse(saved.get('v') as string) as { entries: [string, Record<string, unknown>][] };
    for (const [, e] of old.entries) delete e.words;
    saved.set('v', JSON.stringify(old));
    const reads: string[] = [];
    const i2 = createVaultLinkIndex({ readNote: async (p) => (reads.push(p), files[p as 'a.md']), storage, now: () => OLD + 3_600_000 });
    await i2.open('v');
    await i2.syncTree([node('a.md')]);
    expect(reads).toEqual(['a.md']);
    expect(typeof i2.getSnapshot().entries.get('a.md')?.words).toBe('string');
    reads.length = 0;
    await i2.syncTree([node('a.md')]);
    expect(reads).toEqual([]);
  });
});
