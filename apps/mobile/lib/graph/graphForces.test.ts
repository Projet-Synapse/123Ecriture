// ✒️ 123ECRITURE — lib/graph/graphForces.test.ts — Barnes-Hut et arrêt de la simulation
//////////////////////////////////////////////////////////////////////////////
//
// Vérifie que la répulsion de Barnes-Hut (grands graphes) reste proche du
// calcul exact, qu'elle tient sur des cas dégénérés, et que la simulation
// s'arrête d'elle-même une fois stable (puis repart si on la réchauffe).
//
//////////////////////////////////////////////////////////////////////////////

import { describe, expect, it } from 'vitest';

import {
  BARNES_HUT_MIN_NODES,
  createForceSimulation,
  DEFAULT_FORCES,
  repulseBarnesHut,
  type GraphNode,
} from './graphModel';

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function makeNodes(n: number, seed = 1): GraphNode[] {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => ({
    id: `n${i}.md`,
    name: `n${i}`,
    folder: '',
    kind: 'markdown' as VaultEntryKind,
    links: 0,
    x: r() * 2000 - 1000,
    y: r() * 2000 - 1000,
    vx: 0,
    vy: 0,
  }));
}

function exact(nodes: GraphNode[], k: number) {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const f = k / (dist * dist);
      a.vx -= (dx / dist) * f;
      a.vy -= (dy / dist) * f;
      b.vx += (dx / dist) * f;
      b.vy += (dy / dist) * f;
    }
  }
}

describe('repulseBarnesHut', () => {
  it('reste proche de la répulsion exacte (erreur médiane < 5 %)', () => {
    const a = makeNodes(600);
    const b = a.map((n) => ({ ...n }));
    exact(a, 1000);
    repulseBarnesHut(b, 1000);
    const errors = a.map((n, i) => {
      const norm = Math.hypot(n.vx, n.vy) || 1;
      return Math.hypot(n.vx - b[i].vx, n.vy - b[i].vy) / norm;
    });
    errors.sort((x, y) => x - y);
    expect(errors[Math.floor(errors.length / 2)]).toBeLessThan(0.05);
  });

  it('supporte des nœuds confondus (aucune boucle infinie, aucun NaN)', () => {
    const nodes = makeNodes(300).map((n, i) => ({ ...n, x: i % 2 ? 5 : 0, y: 0 }));
    repulseBarnesHut(nodes, 1000);
    expect(nodes.every((n) => Number.isFinite(n.vx) && Number.isFinite(n.vy))).toBe(true);
  });

  it('ne fait rien avec 0 ou 1 nœud', () => {
    const one = makeNodes(1);
    repulseBarnesHut(one, 1000);
    expect(one[0].vx).toBe(0);
    repulseBarnesHut([], 1000);
  });
});

describe('createForceSimulation', () => {
  it("s'arrête une fois stable et repart quand on la réchauffe", () => {
    const nodes = makeNodes(BARNES_HUT_MIN_NODES + 50, 7);
    const edges = nodes.slice(1).map((n, i) => ({ source: nodes[i].id, target: n.id }));
    const sim = createForceSimulation(nodes, () => edges, DEFAULT_FORCES, 2000);
    let guard = 0;
    while (!sim.step(1000) && guard < 100) guard += 1;
    expect(sim.done).toBe(true);
    sim.reheat();
    expect(sim.done).toBe(false);
  });

  it('part plus froide avec une chaleur de départ réduite (positions en cache)', () => {
    const sim = createForceSimulation(makeNodes(10), () => [], DEFAULT_FORCES, 100, undefined, 0.2);
    expect(sim.iteration).toBe(80);
  });
});
