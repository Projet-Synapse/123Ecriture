import { describe, expect, it } from 'vitest';

import {
  addEdgeIfNew,
  createCanvasHistory,
  createGroupNode,
  createLinkNode,
  createTextNode,
  duplicateNodes,
  getEdgeDirection,
  isImageFile,
  moveNodes,
  nodesInRect,
  normalizeRect,
  pushCanvasHistory,
  redoCanvasHistory,
  removeEdge,
  removeNodeCascade,
  removeNodesCascade,
  resizeNode,
  setEdgeDirection,
  undoCanvasHistory,
  updateEdge,
  updateNodesColor,
} from './canvas';

function makeData(): CanvasData {
  return {
    nodes: [createTextNode('a', 0, 0), createTextNode('b', 100, 100), createTextNode('c', 200, 200)],
    edges: [
      { id: 'e1', fromNode: 'a', toNode: 'b' },
      { id: 'e2', fromNode: 'b', toNode: 'c' },
    ],
  };
}

describe('removeNodeCascade', () => {
  it('retire le nœud et toute arête qui le référence', () => {
    const result = removeNodeCascade(makeData(), 'b');
    expect(result.nodes.map((n) => n.id)).toEqual(['a', 'c']);
    expect(result.edges).toEqual([]);
  });

  it('ne touche pas les arêtes sans lien avec le nœud retiré', () => {
    const data: CanvasData = {
      nodes: [createTextNode('a', 0, 0), createTextNode('b', 0, 0), createTextNode('c', 0, 0)],
      edges: [{ id: 'e1', fromNode: 'a', toNode: 'b' }],
    };
    const result = removeNodeCascade(data, 'c');
    expect(result.edges).toEqual([{ id: 'e1', fromNode: 'a', toNode: 'b' }]);
  });

  it('supprime plusieurs nœuds en cascade', () => {
    const result = removeNodesCascade(makeData(), ['a', 'c']);
    expect(result.nodes.map((n) => n.id)).toEqual(['b']);
    expect(result.edges).toEqual([]);
  });
});

describe('removeEdge', () => {
  it('retire seulement l’arête ciblée', () => {
    const result = removeEdge(makeData(), 'e1');
    expect(result.edges).toEqual([{ id: 'e2', fromNode: 'b', toNode: 'c' }]);
  });
});

describe('addEdgeIfNew & updateEdge', () => {
  it('ajoute une arête entre deux nœuds distincts avec côtés choisis', () => {
    const data = makeData();
    const result = addEdgeIfNew(data, 'e3', 'a', 'c', 'bottom', 'top');
    expect(result.edges).toHaveLength(3);
    expect(result.edges[2]).toMatchObject({
      id: 'e3',
      fromNode: 'a',
      toNode: 'c',
      fromSide: 'bottom',
      toSide: 'top',
    });
  });

  it('refuse une arête vers soi-même', () => {
    const result = addEdgeIfNew(makeData(), 'e3', 'a', 'a');
    expect(result.edges).toHaveLength(2);
  });

  it('ne duplique pas une connexion déjà existante, dans un sens ou l’autre', () => {
    const data = makeData();
    expect(addEdgeIfNew(data, 'e3', 'a', 'b').edges).toHaveLength(2);
    expect(addEdgeIfNew(data, 'e3', 'b', 'a').edges).toHaveLength(2);
  });

  it('modifie le libellé, la couleur et le sens d’un lien', () => {
    let data = updateEdge(makeData(), 'e1', { label: 'cite', color: '4' });
    expect(data.edges[0].label).toBe('cite');
    expect(data.edges[0].color).toBe('4');

    data = setEdgeDirection(data, 'e1', 'both');
    expect(getEdgeDirection(data.edges[0])).toBe('both');

    data = setEdgeDirection(data, 'e1', 'backward');
    expect(getEdgeDirection(data.edges[0])).toBe('backward');

    data = setEdgeDirection(data, 'e1', 'none');
    expect(getEdgeDirection(data.edges[0])).toBe('none');
  });
});

describe('création, couleur, redimensionnement, déplacement, duplication, sélection', () => {
  it('crée des cartes lien (avec https:// automatique) et groupe', () => {
    const link = createLinkNode('l1', 10, 20, 'example.com/biome');
    expect(link.type).toBe('link');
    expect(link.url).toBe('https://example.com/biome');

    const group = createGroupNode('g1', 0, 0, 'Biomes');
    expect(group.type).toBe('group');
    expect(group.label).toBe('Biomes');
  });

  it('applique et efface la couleur de plusieurs cartes', () => {
    let data = updateNodesColor(makeData(), ['a', 'c'], '2');
    expect(data.nodes.find((n) => n.id === 'a')?.color).toBe('2');
    expect(data.nodes.find((n) => n.id === 'b')?.color).toBeUndefined();
    data = updateNodesColor(data, ['a'], undefined);
    expect(data.nodes.find((n) => n.id === 'a')?.color).toBeUndefined();
  });

  it('borne le redimensionnement et déplace une sélection', () => {
    let data = resizeNode(makeData(), 'a', 50, 40);
    expect(data.nodes[0].width).toBe(140);
    expect(data.nodes[0].height).toBe(80);
    data = moveNodes(data, ['a', 'b'], 25, -10);
    expect(data.nodes[0]).toMatchObject({ x: 25, y: -10 });
    expect(data.nodes[1]).toMatchObject({ x: 125, y: 90 });
  });

  it('duplique les cartes sélectionnées et leurs liens internes', () => {
    let seq = 0;
    const { data, newIds } = duplicateNodes(makeData(), ['a', 'b'], () => `dup-${++seq}`, 30);
    expect(newIds).toHaveLength(2);
    expect(data.nodes).toHaveLength(5);
    expect(data.edges).toHaveLength(3);
    expect(data.edges[2]).toMatchObject({ fromNode: newIds[0], toNode: newIds[1] });
  });

  it('détecte les cartes dans un rectangle de sélection et les images', () => {
    const rect = normalizeRect(150, 150, -10, -10);
    expect(nodesInRect(makeData().nodes, rect)).toEqual(['a', 'b']);
    expect(isImageFile('images/carte.png')).toBe(true);
    expect(isImageFile('notes/intro.md')).toBe(false);
  });
});

describe('historique Annuler / Rétablir', () => {
  it('enchaîne push, undo et redo sans perte', () => {
    const d0 = makeData();
    const d1 = removeNodeCascade(d0, 'c');
    let h = createCanvasHistory();
    h = pushCanvasHistory(h, d0);
    const u = undoCanvasHistory(h, d1);
    expect(u).not.toBeNull();
    expect(u?.data.nodes).toHaveLength(3);
    const r = redoCanvasHistory(u!.history, u!.data);
    expect(r).not.toBeNull();
    expect(r?.data.nodes).toHaveLength(2);
  });
});
