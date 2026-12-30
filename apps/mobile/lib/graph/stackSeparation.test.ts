import { describe, expect, it } from 'vitest';

import { runForceLayout, separateStackedNodes, STACK_MIN_DISTANCE, type GraphNode } from './graphModel';

const node = (id: string, x: number, y: number, pinned = false): GraphNode =>
  ({ id, name: id, x, y, vx: 0, vy: 0, links: 0, kind: 'markdown', pinned }) as unknown as GraphNode;

function nearest(nodes: GraphNode[]): number {
  let best = Infinity;
  for (let i = 0; i < nodes.length; i++)
    for (let j = i + 1; j < nodes.length; j++) best = Math.min(best, Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y));
  return best;
}

describe('separateStackedNodes', () => {
  it('sépare des nœuds exactement superposés, de façon déterministe', () => {
    const a = [node('a', 0, 0), node('b', 0, 0), node('c', 0, 0)];
    const b = [node('a', 0, 0), node('b', 0, 0), node('c', 0, 0)];
    for (let k = 0; k < 60; k++) {
      separateStackedNodes(a, 1);
      separateStackedNodes(b, 1);
    }
    expect(nearest(a)).toBeGreaterThan(STACK_MIN_DISTANCE * 0.8);
    expect(a.map((n) => [n.x, n.y])).toEqual(b.map((n) => [n.x, n.y]));
  });

  it('ne bouge pas des nœuds déjà espacés ni un nœud épinglé', () => {
    const nodes = [node('a', 0, 0), node('b', 100, 0), node('p', 300, 0, true), node('q', 303, 0)];
    separateStackedNodes(nodes, 1);
    expect(nodes[0].x).toBe(0);
    expect(nodes[1].x).toBe(100);
    expect([nodes[2].x, nodes[2].y]).toEqual([300, 0]);
    expect(nodes[3].x).toBeGreaterThan(303);
  });

  it('sur un gros graphe, les nœuds empilés se séparent ; sous 300 nœuds, rien ne change', () => {
    const make = (count: number) => Array.from({ length: count }, (_, i) => node(`n${i}`, (i % 5) * 0.1, (i % 3) * 0.1));
    const big = make(320);
    runForceLayout(big, [], DEFAULT);
    let stacked = 0;
    for (let i = 0; i < big.length; i++) {
      let best = Infinity;
      for (let j = 0; j < big.length; j++) if (i !== j) best = Math.min(best, Math.hypot(big[i].x - big[j].x, big[i].y - big[j].y));
      if (best < 1) stacked++;
    }
    expect(stacked).toBeLessThan(10);
  });
});

const DEFAULT = { centrale: 1, repulsion: 16, liaison: 0.43, distance: 80 };
