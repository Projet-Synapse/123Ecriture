import { describe, expect, it, vi } from 'vitest';

import { createVaultLinkIndex, type LinkIndexStorage } from './vaultLinkIndex';

const OLD = 1_600_000_000_000;
const note = (relPath: string, modifiedAt = OLD): VaultTreeNode => ({
  type: 'note',
  relPath,
  name: relPath.slice(relPath.lastIndexOf('/') + 1),
  kind: relPath.endsWith('.md') ? 'markdown' : ('image' as VaultEntryKind),
  modifiedAt,
});

function setup(files: Record<string, string>) {
  const reads: string[] = [];
  const saved = new Map<string, string>();
  const storage: LinkIndexStorage = {
    load: async (k) => saved.get(k) ?? null,
    save: async (k, json) => {
      saved.set(k, json);
    },
  };
  const make = () =>
    createVaultLinkIndex({
      readNote: async (p) => {
        reads.push(p);
        if (!(p in files)) throw new Error('absent');
        return files[p];
      },
      storage,
      saveDelayMs: 0,
      now: () => OLD + 3_600_000,
    });
  return { reads, saved, make, files };
}

describe('vaultLinkIndex', () => {
  it('construit sortants et rétroliens', async () => {
    const env = setup({ 'A.md': '[[B]] [[C|alias]]', 'B.md': '[[A#titre]]', 'd/C.md': '![[img.png]]' });
    const index = env.make();
    await index.open('coffre');
    await index.syncTree([note('A.md'), note('B.md'), { type: 'folder', relPath: 'd', name: 'd', children: [note('d/C.md'), note('d/img.png')] }]);
    expect(index.outgoing('A.md')).toEqual(['B.md', 'd/C.md']);
    expect(index.backlinks('A.md')).toEqual(['B.md']);
    expect(index.backlinks('d/C.md')).toEqual(['A.md']);
    expect(index.getSnapshot().entries.get('d/C.md')?.embeds).toEqual(['img.png']);
    expect(env.reads.sort()).toEqual(['A.md', 'B.md', 'd/C.md']);
  });

  it('relit seulement ce qui a changé ; renommage et suppression', async () => {
    const env = setup({ 'A.md': '[[B]]', 'B.md': 'rien' });
    const index = env.make();
    await index.open('coffre');
    await index.syncTree([note('A.md'), note('B.md')]);
    env.reads.length = 0;
    // Rien de changé : aucune lecture.
    await index.syncTree([note('A.md'), note('B.md')]);
    expect(env.reads).toEqual([]);
    // B renommé en C (contenu inchangé) : C lu, B oublié, le lien [[B]] ne mène plus à rien.
    env.files['C.md'] = 'rien';
    await index.syncTree([note('A.md'), note('C.md')]);
    expect(env.reads).toEqual(['C.md']);
    expect(index.getSnapshot().entries.has('B.md')).toBe(false);
    expect(index.outgoing('A.md')).toEqual([]);
    // A modifiée (nouvelle date) : relue.
    env.files['A.md'] = '[[C]]';
    env.reads.length = 0;
    await index.syncTree([note('A.md', OLD + 1000), note('C.md')]);
    expect(env.reads).toEqual(['A.md']);
    expect(index.backlinks('C.md')).toEqual(['A.md']);
    // Suppression de C.
    await index.syncTree([note('A.md', OLD + 1000)]);
    expect(index.getSnapshot().entries.has('C.md')).toBe(false);
    expect(index.outgoing('A.md')).toEqual([]);
  });

  it('date non fiable (« maintenant ») : pas de relecture d’une note déjà indexée', async () => {
    const env = setup({ 'A.md': '[[B]]', 'B.md': '' });
    const index = env.make();
    await index.open('coffre');
    const nowish = OLD + 3_600_000;
    await index.syncTree([note('A.md', nowish), note('B.md', nowish)]);
    env.reads.length = 0;
    await index.syncTree([note('A.md', nowish + 10), note('B.md', nowish + 10)]);
    expect(env.reads).toEqual([]);
  });

  it('mise à jour depuis l’éditeur, sans lecture ; republie seulement si les liens changent', async () => {
    const env = setup({ 'A.md': '[[B]]', 'B.md': '' });
    const index = env.make();
    await index.open('coffre');
    await index.syncTree([note('A.md'), note('B.md')]);
    env.reads.length = 0;
    expect(index.updateFromContent('A.md', '[[B]] du texte en plus')).toBe(false);
    expect(index.updateFromContent('A.md', 'plus de lien')).toBe(true);
    expect(index.backlinks('B.md')).toEqual([]);
    expect(env.reads).toEqual([]);
  });

  it('cache persisté : la session suivante a l’index sans lire', async () => {
    const env = setup({ 'A.md': '[[B]]', 'B.md': '' });
    const first = env.make();
    await first.open('coffre');
    await first.syncTree([note('A.md'), note('B.md')]);
    await new Promise((r) => setTimeout(r, 5));
    expect(env.saved.has('coffre')).toBe(true);
    env.reads.length = 0;
    const second = env.make();
    await second.open('coffre');
    expect(second.getSnapshot().fromCache).toBe(true);
    expect(second.backlinks('B.md')).toEqual(['A.md']);
    await second.syncTree([note('A.md'), note('B.md')]);
    expect(env.reads).toEqual([]);
  });

  it('lecture en échec : note ignorée, jamais bloquante', async () => {
    const env = setup({ 'A.md': '[[B]]' });
    const index = env.make();
    await index.open('coffre');
    await index.syncTree([note('A.md'), note('B.md')]);
    expect(index.getSnapshot().entries.has('B.md')).toBe(false);
    expect(index.backlinks('B.md')).toEqual(['A.md']);
    expect(index.getSnapshot().progress.running).toBe(false);
  });

  it("prévient les écouteurs de texte à chaque réanalyse depuis l'éditeur, même sans changement de liens", async () => {
    const env = setup({ 'A.md': '[[B]]', 'B.md': 'rien' });
    const index = env.make();
    await index.open('coffre');
    await index.syncTree([note('A.md'), note('B.md')]);
    let texts = 0;
    let publishes = 0;
    index.subscribeText(() => (texts += 1));
    index.subscribe(() => (publishes += 1));
    expect(index.updateFromContent('B.md', 'rien du tout')).toBe(false); // liens inchangés : pas de republication
    expect(texts).toBe(1);
    expect(publishes).toBe(0);
    expect(index.textRevision()).toBe(1);
  });
});

describe('vaultLinkIndex — plafonnement taille et pauses Android', () => {
  it('ignore les notes au-dessus de maxFileBytes sans appeler readNote', async () => {
    const readNote = vi.fn(async (relPath: string) => `Lien vers [[Cible]] depuis ${relPath}`);
    const index = createVaultLinkIndex({
      readNote,
      maxFileBytes: 1_500_000,
      concurrency: 1,
      pauseMs: 1,
    });
    const tree: VaultTreeNode[] = [
      { type: 'note', relPath: 'Petite.md', name: 'Petite', kind: 'markdown', modifiedAt: 1000, size: 500 },
      { type: 'note', relPath: 'Geante.md', name: 'Geante', kind: 'markdown', modifiedAt: 1000, size: 36_288_103 },
    ];
    await index.syncTree(tree);
    expect(readNote).toHaveBeenCalledTimes(1);
    expect(readNote).toHaveBeenCalledWith('Petite.md');
    expect(index.getSnapshot().entries.has('Petite.md')).toBe(true);
    expect(index.getSnapshot().entries.has('Geante.md')).toBe(false);

    // updateFromContent ignore aussi un contenu géant
    const changed = index.updateFromContent('Petite.md', 'x'.repeat(1_600_000));
    expect(changed).toBe(false);
  });
});
