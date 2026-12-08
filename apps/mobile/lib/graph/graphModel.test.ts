import { describe, expect, it } from 'vitest';

import {
  buildGraph,
  createForceSimulation,
  createGraphModel,
  DEFAULT_FORCES,
  folderColor,
  runForceLayout,
  type GraphNode,
} from './graphModel';

const note = (relPath: string, kind: VaultEntryKind = 'markdown'): VaultTreeNode => ({
  type: 'note',
  relPath,
  name: relPath.slice(relPath.lastIndexOf('/') + 1),
  kind,
} as VaultTreeNode);

const tree: VaultTreeNode[] = [
  note('A.md'),
  { type: 'folder', relPath: 'Dossier', name: 'Dossier', children: [note('Dossier/B.mdx'), note('Dossier/C.md')] },
  note('Seule.md'),
];

describe('createGraphModel / buildGraph', () => {
  it('pose un nœud par note immédiatement, sans lien', () => {
    const model = createGraphModel(tree);
    expect(model.nodes.map((n) => n.id)).toEqual(['A.md', 'Dossier/B.mdx', 'Dossier/C.md', 'Seule.md']);
    expect(model.nodes[1]).toMatchObject({ name: 'B', folder: 'Dossier', links: 0 });
    expect(model.edges).toEqual([]);
  });

  it('ajoute les liens par note : avec ou sans extension, casse ignorée, sans doublon ni lien à soi-même', () => {
    const model = createGraphModel(tree);
    const first = model.addLinks('A.md', 'voir [[B]] et [[dossier/inconnue]] et [[A]] et [[C.md|alias]]');
    expect(first).toEqual([
      { source: 'A.md', target: 'Dossier/B.mdx' },
      { source: 'A.md', target: 'Dossier/C.md' },
    ]);
    // B → A : même arête non orientée, pas de doublon.
    expect(model.addLinks('Dossier/B.mdx', '[[a]] [[A.md]]')).toEqual([]);
    expect(model.edges).toHaveLength(2);
    expect(model.nodes.find((n) => n.id === 'A.md')?.links).toBe(2);
    expect(model.nodes.find((n) => n.id === 'Seule.md')?.links).toBe(0);
  });

  it('ignore une note inconnue ou un contenu vide', () => {
    const model = createGraphModel(tree);
    expect(model.addLinks('Nulle.md', '[[A]]')).toEqual([]);
    expect(model.addLinks('A.md', '')).toEqual([]);
  });

  it('buildGraph (tout d’un coup) donne le même graphe que l’ajout incrémental', () => {
    const contents = { 'A.md': '[[B]] [[Seule]]', 'Dossier/B.mdx': '[[C]]', 'Dossier/C.md': '[[A]]' };
    const full = buildGraph(tree, contents);
    const model = createGraphModel(tree);
    for (const [path, content] of Object.entries(contents).reverse()) model.addLinks(path, content);
    const key = (e: { source: string; target: string }) => [e.source, e.target].sort().join('|');
    expect(model.edges.map(key).sort()).toEqual(full.edges.map(key).sort());
    expect(model.nodes.map((n) => n.links)).toEqual(full.nodes.map((n) => n.links));
  });
});

describe('simulation de forces', () => {
  const sample = () => {
    const model = createGraphModel(tree, () => 0.5);
    model.addLinks('A.md', '[[B]] [[C]]');
    return model;
  };

  it('createForceSimulation par tranches = runForceLayout d’un coup', () => {
    const a = sample();
    const b = sample();
    const nodesA = a.nodes.map((n, i) => ({ ...n, x: i * 7 - 10, y: i * 3 }));
    const nodesB = nodesA.map((n) => ({ ...n }));
    runForceLayout(nodesA, a.edges, DEFAULT_FORCES);
    const sim = createForceSimulation(nodesB, () => b.edges, DEFAULT_FORCES, 250, () => 0);
    let guard = 0;
    while (!sim.step(5) && guard++ < 1000);
    expect(sim.done).toBe(true);
    nodesA.forEach((n, i) => {
      expect(nodesB[i].x).toBeCloseTo(n.x, 8);
      expect(nodesB[i].y).toBeCloseTo(n.y, 8);
    });
  });

  it('progresse toujours d’au moins une itération et se réchauffe sans repartir de zéro', () => {
    const model = sample();
    const nodes = model.nodes.map((n) => ({ ...n }));
    // Horloge qui avance de 100 ms par lecture : la tranche est « écoulée » aussitôt.
    let t = 0;
    const sim = createForceSimulation(nodes, () => model.edges, DEFAULT_FORCES, 100, () => (t += 100));
    sim.step(1);
    expect(sim.iteration).toBe(1);
    while (!sim.step(1000));
    expect(sim.iteration).toBe(100);
    sim.reheat();
    expect(sim.done).toBe(false);
    expect(sim.iteration).toBe(50);
  });

  it('graphes dégénérés : aucun nœud, un nœud, tous au même point', () => {
    for (const nodes of [
      [],
      [{ id: 'x', name: 'x', folder: '', kind: 'markdown' as const, links: 0, x: 0, y: 0, vx: 0, vy: 0 }],
      ['a', 'b', 'c'].map((id) => ({ id, name: id, folder: '', kind: 'markdown' as const, links: 0, x: 5, y: 5, vx: 0, vy: 0 })),
    ]) {
      const sim = createForceSimulation(nodes, () => [], DEFAULT_FORCES);
      while (!sim.step(1000));
      for (const n of nodes) {
        expect(Number.isFinite(n.x)).toBe(true);
        expect(Number.isFinite(n.y)).toBe(true);
      }
    }
  });
});

describe('folderColor', () => {
  it('est stable pour un même dossier', () => {
    expect(folderColor('Monde')).toBe(folderColor('Monde'));
    expect(folderColor('')).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('nœuds épinglés', () => {
  it('un nœud épinglé ne bouge pas mais agit encore sur les autres', () => {
    const mk = (id: string, x: number, pinned = false): GraphNode => ({ id, name: id, folder: '', kind: 'markdown', links: 1, x, y: 0, vx: 0, vy: 0, pinned });
    const nodes = [mk('a', 0, true), mk('b', 10)];
    runForceLayout(nodes, [{ source: 'a', target: 'b' }], DEFAULT_FORCES, 120);
    expect(nodes[0].x).toBe(0);
    expect(nodes[0].y).toBe(0);
    expect(nodes[1].x).not.toBe(10); // b s'est éloigné/rapproché de a
    expect(Math.abs(nodes[1].x)).toBeGreaterThan(20);
  });
});
