import { describe, expect, it } from 'vitest';

import { clampMenuPosition, hitTestNodes } from './graphHit';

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
    expect(clampMenuPosition({ x: 790, y: 590 }, { w: 800, h: 600 })).toEqual({ left: 566, top: 446 });
    expect(clampMenuPosition({ x: -20, y: -20 }, { w: 800, h: 600 })).toEqual({ left: 4, top: 4 });
    // cadre plus petit que le menu : reste ancré en haut à gauche
    expect(clampMenuPosition({ x: 10, y: 10 }, { w: 100, h: 100 })).toEqual({ left: 4, top: 4 });
  });
});
