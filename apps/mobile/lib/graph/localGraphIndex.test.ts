import { beforeEach, describe, expect, it } from 'vitest';

import { computeLocalSubgraph } from './localGraph';
import { loadLocalGraphData, LOCAL_INDEX_TTL_MS, refreshFromContent, resetLocalGraphCache } from './localGraphIndex';

function note(relPath: string, modifiedAt = 10, kind: VaultEntryKind = 'markdown'): VaultNoteNode {
  return { type: 'note', relPath, name: relPath.split('/').pop() ?? relPath, modifiedAt, kind };
}

function counted(files: Record<string, string>) {
  const reads: string[] = [];
  return {
    reads,
    files,
    readNote: async (p: string) => {
      reads.push(p);
      if (!(p in files)) throw new Error('absent');
      return files[p];
    },
  };
}

const opts = { depth: 1, tags: true, attachments: true };

beforeEach(() => resetLocalGraphCache());

describe('loadLocalGraphData', () => {
  it('liens, rétroliens, tags (frontmatter et texte) et pièces jointes de toutes les notes', async () => {
    const c = counted({
      'A.md': '---\ntags: [Perso]\n---\nvoir [[B]] #idée ![[img/plan.png]]',
      'B.md': 'retour [[A]]\n![vue](vue.jpg) ![[A]] ![[introuvable.md]]',
    });
    const data = await loadLocalGraphData({ vaultKey: 'v', tree: [note('A.md'), note('B.md')], readNote: c.readNote });
    expect(data.index.out.get('A.md')).toEqual(['B.md']);
    expect(data.index.in.get('A.md')).toEqual(['B.md']);
    expect(data.meta.get('A.md')).toMatchObject({ tags: ['perso', 'idée'], attachments: ['img/plan.png'] });
    // `![[A]]` est une note du coffre, `introuvable.md` une note (pas un fichier joint).
    expect(data.meta.get('B.md')?.attachments).toEqual(['vue.jpg']);
    const sub = computeLocalSubgraph(data, 'A.md', opts);
    expect(sub?.nodes.map((n) => n.label).sort()).toEqual(['#idée', '#perso', 'A', 'B', 'img/plan.png'.split('/')[1]].sort());
  });

  it('un embed qui mène à un fichier de l’arborescence (code) n’est pas une pièce jointe', async () => {
    const c = counted({ 'A.md': '![[script.js]] ![[photo.png]]' });
    const data = await loadLocalGraphData({ vaultKey: 'v', tree: [note('A.md'), note('script.js', 10, 'code')], readNote: c.readNote });
    expect(data.meta.get('A.md')?.attachments).toEqual(['photo.png']);
    expect(c.reads).toEqual(['A.md']);
  });

  it('les toiles et autres fichiers non Markdown sont des nœuds mais ne sont pas lus', async () => {
    const c = counted({ 'A.md': '[[Plan]]' });
    const data = await loadLocalGraphData({ vaultKey: 'v', tree: [note('A.md'), note('Plan.canvas', 10, 'canvas')], readNote: c.readNote });
    expect(c.reads).toEqual(['A.md']);
    expect(data.index.in.get('Plan.canvas')).toEqual(['A.md']);
  });

  it('ne relit pas une note dont la date n’a pas changé, relit celle qui a changé', async () => {
    const c = counted({ 'A.md': '[[B]]', 'B.md': '' });
    const now = 1_000_000;
    await loadLocalGraphData({ vaultKey: 'v', tree: [note('A.md'), note('B.md')], readNote: c.readNote, now: () => now });
    expect(c.reads).toHaveLength(2);
    await loadLocalGraphData({ vaultKey: 'v', tree: [note('A.md'), note('B.md')], readNote: c.readNote, now: () => now + 1 });
    expect(c.reads).toHaveLength(2);
    c.files['B.md'] = '[[A]] #nouveau';
    const data = await loadLocalGraphData({ vaultKey: 'v', tree: [note('A.md'), note('B.md', 20)], readNote: c.readNote, now: () => now + 2 });
    expect(c.reads).toEqual(['A.md', 'B.md', 'B.md']);
    expect(data.meta.get('B.md')?.tags).toEqual(['nouveau']);
  });

  it('date « maintenant » (Android) : gardée en cache 2 min puis relue', async () => {
    const c = counted({ 'A.md': '' });
    const now = 5_000_000;
    const tree = () => [note('A.md', now)];
    await loadLocalGraphData({ vaultKey: 'v', tree: tree(), readNote: c.readNote, now: () => now });
    await loadLocalGraphData({ vaultKey: 'v', tree: tree(), readNote: c.readNote, now: () => now + 1000 });
    expect(c.reads).toHaveLength(1);
    await loadLocalGraphData({ vaultKey: 'v', tree: tree(), readNote: c.readNote, now: () => now + LOCAL_INDEX_TTL_MS + 1 });
    expect(c.reads).toHaveLength(2);
  });

  it('un échec de lecture donne une note sans lien, sans bloquer le reste', async () => {
    const c = counted({ 'B.md': '[[A]]' });
    const data = await loadLocalGraphData({ vaultKey: 'v', tree: [note('A.md'), note('B.md')], readNote: c.readNote });
    expect(data.index.in.get('A.md')).toEqual(['B.md']);
    expect(data.meta.get('A.md')?.tags).toEqual([]);
  });

  it('un autre coffre ou d’autres groupes repartent de zéro ; les groupes classent les notes', async () => {
    const c = counted({ 'A.md': '#perso', 'B.md': '' });
    const tree = [note('A.md'), note('B.md')];
    await loadLocalGraphData({ vaultKey: 'v1', tree, readNote: c.readNote });
    await loadLocalGraphData({ vaultKey: 'v2', tree, readNote: c.readNote });
    expect(c.reads).toHaveLength(4);
    const groups = [{ id: 'g', query: 'tag:perso', color: '#e5484d' }];
    const data = await loadLocalGraphData({ vaultKey: 'v2', tree, readNote: c.readNote, groups });
    expect(c.reads).toHaveLength(6);
    expect(data.meta.get('A.md')?.group).toBe(0);
    expect(data.meta.get('B.md')?.group).toBe(-1);
  });

  it('plafond de lecture : les notes non lues restent des nœuds et sont comptées', async () => {
    const tree = [note('A.md'), note('B.md'), note('C.md')];
    const data = await loadLocalGraphData({ vaultKey: 'v', tree, readNote: counted({ 'A.md': '[[C]]' }).readNote, maxNotes: 2 });
    expect(data.index.notes.size).toBe(3);
    expect(data.unreadNotes).toBe(1);
  });

  it('annulation : lance AbortError et garde ce qui est déjà lu', async () => {
    const c = counted({ 'A.md': '', 'B.md': '' });
    const control = new AbortController();
    const slow = async (p: string) => {
      const text = await c.readNote(p);
      control.abort();
      return text;
    };
    const tree = [note('A.md'), note('B.md')];
    await expect(loadLocalGraphData({ vaultKey: 'v', tree, readNote: slow, signal: control.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('refreshFromContent', () => {
  it('même liens, tags et pièces jointes : même objet (aucun recalcul)', async () => {
    const c = counted({ 'A.md': 'texte [[B]] #t', 'B.md': '' });
    const tree = [note('A.md'), note('B.md')];
    const data = await loadLocalGraphData({ vaultKey: 'v', tree, readNote: c.readNote });
    expect(refreshFromContent(data, tree, 'A.md', 'texte AUTRE [[B]] #t et la suite…')).toBe(data);
  });

  it('un lien, un tag ou une pièce jointe change : index reconstruit, sans relire le disque', async () => {
    const c = counted({ 'A.md': '[[B]]', 'B.md': '', 'C.md': '' });
    const tree = [note('A.md'), note('B.md'), note('C.md')];
    const data = await loadLocalGraphData({ vaultKey: 'v', tree, readNote: c.readNote });
    const next = refreshFromContent(data, tree, 'A.md', '[[B]] [[C]] #neuf ![[a.png]]');
    expect(next).not.toBe(data);
    expect(next.index.out.get('A.md')).toEqual(['B.md', 'C.md']);
    expect(next.index.in.get('C.md')).toEqual(['A.md']);
    expect(next.meta.get('A.md')).toMatchObject({ tags: ['neuf'], attachments: ['a.png'] });
    expect(c.reads).toHaveLength(3);
    // Et un nouveau chargement (rien d'autre n'a changé) conserve cette version.
    const again = await loadLocalGraphData({ vaultKey: 'v', tree, readNote: c.readNote });
    expect(again).toBe(next);
    expect(c.reads).toHaveLength(3);
  });

  it('note inconnue, coffre différent ou groupes différents : inchangé', async () => {
    const c = counted({ 'A.md': '' });
    const tree = [note('A.md')];
    const data = await loadLocalGraphData({ vaultKey: 'v', tree, readNote: c.readNote });
    expect(refreshFromContent(data, tree, 'Z.md', '[[A]]')).toBe(data);
    expect(refreshFromContent(data, tree, 'A.md', '#x', [{ id: 'g', query: 'tag:x', color: '#e5484d' }])).toBe(data);
  });
});
