import { beforeEach, describe, expect, it } from 'vitest';

import { GRAPH_INDEX_TTL_MS, loadEllieGraph, resetEllieGraphCache } from './ellieGraphIndex';

function note(relPath: string, modifiedAt = 1000, kind: VaultEntryKind = 'markdown'): VaultNoteNode {
  return { type: 'note', relPath, name: relPath.split('/').pop()?.replace(/\.[^.]+$/, '') ?? relPath, modifiedAt, kind };
}

function counted(files: Record<string, string>) {
  const reads: string[] = [];
  return { reads, readNote: async (p: string) => { reads.push(p); if (!(p in files)) throw new Error('absent'); return files[p]; } };
}

beforeEach(() => resetEllieGraphCache());

describe('loadEllieGraph', () => {
  it('construit les liens de toutes les notes markdown (pas les toiles)', async () => {
    const { readNote } = counted({ 'A.md': 'voir [[B]]', 'B.md': 'retour [[A]]', 'C.canvas': '{"x":"[[A]]"}' });
    const g = await loadEllieGraph({ vaultKey: 'v', tree: [note('A.md'), note('B.md'), note('C.canvas', 1000, 'canvas')], readNote });
    expect([...g.index.notes.keys()]).toEqual(['A.md', 'B.md']);
    expect(g.index.out.get('A.md')).toEqual(['B.md']);
    expect(g.index.in.get('A.md')).toEqual(['B.md']);
    expect(g.truncated).toBeNull();
  });

  it('lève la limite des 500 notes de la vue graphique', async () => {
    const tree = Array.from({ length: 700 }, (_, i) => note(`N${String(i).padStart(3, '0')}.md`));
    const files = Object.fromEntries(tree.map((n, i) => [n.relPath, i + 1 < 700 ? `[[N${String(i + 1).padStart(3, '0')}]]` : '']));
    const g = await loadEllieGraph({ vaultKey: 'v', tree, readNote: counted(files).readNote });
    expect(g.index.notes.size).toBe(700);
    expect(g.index.out.get('N650.md')).toEqual(['N651.md']);
  });

  it('au-delà du plafond, l’index est partiel et le dit', async () => {
    const tree = [note('A.md'), note('B.md'), note('C.md')];
    const g = await loadEllieGraph({ vaultKey: 'v', tree, readNote: counted({}).readNote, maxNotes: 2 });
    expect(g.index.notes.size).toBe(2);
    expect(g.truncated).toEqual({ kept: 2, total: 3 });
  });

  it('ne relit pas une note dont la date n’a pas changé, relit celle qui a changé', async () => {
    const files = { 'A.md': '[[B]]', 'B.md': '' };
    const c = counted(files);
    const now = 1_000_000;
    // Dates anciennes (fiables) : relecture seulement si elles changent.
    await loadEllieGraph({ vaultKey: 'v', tree: [note('A.md', 10), note('B.md', 10)], readNote: c.readNote, now: () => now });
    expect(c.reads).toHaveLength(2);
    await loadEllieGraph({ vaultKey: 'v', tree: [note('A.md', 10), note('B.md', 10)], readNote: c.readNote, now: () => now + 1 });
    expect(c.reads).toHaveLength(2);
    files['B.md'] = '[[A]]';
    const g = await loadEllieGraph({ vaultKey: 'v', tree: [note('A.md', 10), note('B.md', 99)], readNote: c.readNote, now: () => now + 2 });
    expect(c.reads).toHaveLength(3);
    expect(g.index.out.get('B.md')).toEqual(['A.md']);
  });

  it('date « maintenant » (Android/SAF) : cache pendant 2 min, puis relecture', async () => {
    const c = counted({ 'A.md': '[[B]]', 'B.md': '' });
    let now = 5_000_000;
    const tree = () => [note('A.md', now), note('B.md', now)];
    await loadEllieGraph({ vaultKey: 'v', tree: tree(), readNote: c.readNote, now: () => now });
    now += 30_000;
    await loadEllieGraph({ vaultKey: 'v', tree: tree(), readNote: c.readNote, now: () => now });
    expect(c.reads).toHaveLength(2);
    now += GRAPH_INDEX_TTL_MS;
    await loadEllieGraph({ vaultKey: 'v', tree: tree(), readNote: c.readNote, now: () => now });
    expect(c.reads).toHaveLength(4);
  });

  it('rend le même index tant que rien n’a changé, en reconstruit un si une note est relue', async () => {
    const files = { 'A.md': '[[B]]', 'B.md': '' };
    const c = counted(files);
    const run = (modifiedAt: number) => loadEllieGraph({ vaultKey: 'v', tree: [note('A.md', 10), note('B.md', modifiedAt)], readNote: c.readNote, now: () => 7_000_000 });
    const first = await run(10);
    expect(await run(10)).toBe(first);
    files['B.md'] = '[[A]]';
    const changed = await run(99);
    expect(changed).not.toBe(first);
    expect(changed.index.out.get('B.md')).toEqual(['A.md']);
  });

  it('un autre coffre ou d’autres groupes vident le cache', async () => {
    const c = counted({ 'A.md': '#perso' });
    const args = { tree: [note('A.md', 10)], readNote: c.readNote, now: () => 9_000_000 };
    await loadEllieGraph({ vaultKey: 'v1', ...args });
    await loadEllieGraph({ vaultKey: 'v2', ...args });
    expect(c.reads).toHaveLength(2);
    await loadEllieGraph({ vaultKey: 'v2', ...args, groups: [{ id: 'g', query: 'tag:#perso', color: '#e5484d' }] });
    expect(c.reads).toHaveLength(3);
  });

  it('classe les notes dans les groupes de couleur (premier qui gagne), sans garder le contenu', async () => {
    const files = { 'Persos/Aelis.md': '---\ntags: [perso]\n---\nTexte', 'Lieux/Port.md': 'un port', 'Idées/Vrac.md': 'rien' };
    const g = await loadEllieGraph({
      vaultKey: 'v',
      tree: Object.keys(files).map((p) => note(p, 10)),
      readNote: counted(files).readNote,
      groups: [
        { id: 'a', query: 'path:Persos', color: '#e5484d' },
        { id: 'b', query: 'port', color: '#3e8fd6' },
        { id: 'c', query: '', color: '#30a46c' },
      ],
    });
    expect(g.groups.map((x) => x.id)).toEqual(['a', 'b']);
    expect(g.groupOf.get('Persos/Aelis.md')).toBe(0);
    expect(g.groupOf.get('Lieux/Port.md')).toBe(1);
    expect(g.groupOf.has('Idées/Vrac.md')).toBe(false);
  });

  it('une note illisible compte comme sans lien', async () => {
    const g = await loadEllieGraph({ vaultKey: 'v', tree: [note('A.md'), note('B.md')], readNote: counted({ 'A.md': '[[B]]' }).readNote });
    expect(g.index.out.get('A.md')).toEqual(['B.md']);
    expect(g.index.out.get('B.md')).toEqual([]);
  });
});
