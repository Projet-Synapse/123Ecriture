import { describe, expect, it } from 'vitest';

import { createForceSimulation, DEFAULT_FORCES, type GraphNode } from './graphModel';
import { applyCachedPositions, placeNearNeighbors, serializePositions, settleOffscreen, spiralLayout } from './graphRender';

const node = (id: string, x = 0, y = 0): GraphNode => ({ id, name: id, folder: '', kind: 'markdown', links: 0, x, y, vx: 0, vy: 0 });

describe('graphe instantané', () => {
  it('applyCachedPositions note les nœuds placés', () => {
    const nodes = [node('a'), node('b'), node('c')];
    const ids = new Set<string>();
    const n = applyCachedPositions(nodes, serializePositions([node('a', 10, 20), node('b', -5, 7)]), ids);
    expect(n).toBe(2);
    expect([...ids].sort()).toEqual(['a', 'b']);
    expect(nodes[0]).toMatchObject({ x: 10, y: 20 });
  });

  it('pose un nouveau nœud près de ses voisins placés, même en chaîne', () => {
    const nodes = [node('a', 100, 100), node('b', 120, 100), node('n1', 0, 0), node('n2', 0, 0), node('seul', 3, 4)];
    const placed = new Set(['a', 'b']);
    const edges = [{ source: 'n1', target: 'a' }, { source: 'b', target: 'n1' }, { source: 'n2', target: 'n1' }];
    const count = placeNearNeighbors(nodes, edges, placed, () => 0.5);
    expect(count).toBe(2);
    expect(nodes[2]).toMatchObject({ x: 110, y: 100 });
    expect(nodes[3]).toMatchObject({ x: 110, y: 100 });
    expect(nodes[4]).toMatchObject({ x: 3, y: 4 });
  });

  it('spirale : aucune paire confondue', () => {
    const nodes = Array.from({ length: 500 }, (_, i) => node(String(i)));
    spiralLayout(nodes);
    const keys = new Set(nodes.map((n) => `${Math.round(n.x * 10)}|${Math.round(n.y * 10)}`));
    expect(keys.size).toBe(500);
  });

  it('pré-placement hors écran : s’arrête une fois stable, ou au plafond, ou sur abandon', async () => {
    const nodes = Array.from({ length: 60 }, (_, i) => node(String(i)));
    spiralLayout(nodes);
    const edges = nodes.slice(1).map((n, i) => ({ source: n.id, target: String(i) }));
    const sim = createForceSimulation(nodes, () => edges, DEFAULT_FORCES);
    const res = await settleOffscreen(sim.step, { yieldFn: async () => undefined });
    expect(res.done).toBe(true);
    expect(sim.done).toBe(true);
    let t = 0;
    const capped = await settleOffscreen(() => false, { maxMs: 50, now: () => (t += 10), yieldFn: async () => undefined });
    expect(capped.done).toBe(false);
    const control = new AbortController();
    control.abort();
    const aborted = await settleOffscreen(() => false, { signal: control.signal });
    expect(aborted.done).toBe(false);
  });

  it('réchauffement léger : la simulation reprend froide', () => {
    const nodes = [node('a', 0, 0), node('b', 50, 0)];
    const sim = createForceSimulation(nodes, () => [], DEFAULT_FORCES, 250);
    while (!sim.step(50)) {
      /* jusqu'à stabilité */
    }
    sim.reheat(0.12);
    expect(sim.iteration).toBe(220);
    sim.reheat();
    expect(sim.iteration).toBe(125);
  });
});
