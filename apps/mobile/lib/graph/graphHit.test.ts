import { describe, expect, it } from 'vitest';

import { clampMenuPosition, hitTestEdges, hitTestNodes, pointToSegmentDistance } from './graphHit';

const nodes = [
  { id: 'a', x: 100, y: 100, r: 5 },
  { id: 'b', x: 112, y: 100, r: 5 },
  { id: 'c', x: 300, y: 300, r: 10 },
];

describe('hitTestNodes', () => {
  it('trouve le nœud touché, avec tolérance', () => {
    expect(hitTestNodes(nodes, { x: 101, y: 101 })).toBe('a');
    expect(hitTestNodes(nodes, { x: 300, y: 316 })).toBe('c'); // 16 ≤ 10 + 8
    expect(hitTestNodes(nodes, { x: 300, y: 320 })).toBeNull();
  });

  it('le plus proche gagne ; à égalité, le dernier dessiné', () => {
    expect(hitTestNodes(nodes, { x: 109, y: 100 })).toBe('b');
    expect(hitTestNodes(nodes, { x: 106, y: 100 })).toBe('b');
    expect(hitTestNodes(nodes, { x: 103, y: 100 })).toBe('a');
    expect(hitTestNodes([{ id: 'x', x: 0, y: 0, r: 5 }, { id: 'y', x: 0, y: 0, r: 5 }], { x: 0, y: 0 })).toBe('y');
  });

  it('entrées invalides ou liste vide : null', () => {
    expect(hitTestNodes([], { x: 1, y: 1 })).toBeNull();
    expect(hitTestNodes(nodes, { x: NaN, y: 1 })).toBeNull();
  });
});

describe('clampMenuPosition', () => {
  it('décalé du point, borné au cadre', () => {
    expect(clampMenuPosition({ x: 50, y: 60 }, { w: 800, h: 600 })).toEqual({ left: 58, top: 68 });
    expect(clampMenuPosition({ x: 790, y: 590 }, { w: 800, h: 600 })).toEqual({ left: 566, top: 406 });
    expect(clampMenuPosition({ x: -20, y: -20 }, { w: 800, h: 600 })).toEqual({ left: 4, top: 4 });
    // cadre plus petit que le menu : reste ancré en haut à gauche
    expect(clampMenuPosition({ x: 10, y: 10 }, { w: 100, h: 100 })).toEqual({ left: 4, top: 4 });
  });
});


describe('hitTestEdges & pointToSegmentDistance', () => {
  it('calcule la distance point-segment et la projection bornée', () => {
    const mid = pointToSegmentDistance(50, 15, 0, 10, 100, 10);
    expect(mid.distance).toBeCloseTo(5, 5);
    expect(mid.t).toBeCloseTo(0.5, 5);

    const beyond = pointToSegmentDistance(120, 10, 0, 10, 100, 10);
    expect(beyond.distance).toBeCloseTo(20, 5);
    expect(beyond.t).toBe(1);
  });

  it('sélectionne le fil le plus proche dans le seuil et ignore les points trop loin', () => {
    const edges = [
      { key: 'a↔b', source: 'a.md', target: 'b.md', x1: 0, y1: 0, x2: 100, y2: 0, r1: 6, r2: 6 },
      { key: 'c↔d', source: 'c.md', target: 'd.md', x1: 0, y1: 20, x2: 100, y2: 20, r1: 6, r2: 6 },
    ];
    expect(hitTestEdges(edges, { x: 50, y: 4 })?.key).toBe('a↔b');
    expect(hitTestEdges(edges, { x: 50, y: 17 })?.key).toBe('c↔d');
    expect(hitTestEdges(edges, { x: 50, y: 40 })).toBeNull();
  });

  it('donne toujours priorité aux nœuds et exclut les extrémités du fil', () => {
    const hitNodes = [
      { id: 'a.md', x: 0, y: 0, r: 6 },
      { id: 'b.md', x: 100, y: 0, r: 6 },
    ];
    const edges = [
      { key: 'a↔b', source: 'a.md', target: 'b.md', x1: 0, y1: 0, x2: 100, y2: 0, r1: 6, r2: 6 },
    ];
    // Directement sur le nœud a ou tout près de son extrémité → null (pas d'interférence avec le drag)
    expect(hitTestEdges(edges, { x: 0, y: 0 }, hitNodes)).toBeNull();
    expect(hitTestEdges(edges, { x: 10, y: 0 }, hitNodes)).toBeNull();
    // Au milieu du fil → sélectionné
    expect(hitTestEdges(edges, { x: 50, y: 3 }, hitNodes)?.key).toBe('a↔b');
  });
});
