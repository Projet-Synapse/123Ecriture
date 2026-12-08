import { describe, expect, it } from 'vitest';

import {
  betweenness,
  computeNodeMetric,
  degreeOf,
  linkFactor,
  normalizeMetric,
  pageRank,
  pairCount,
  radiusFromNorm,
  RADIUS_MAX,
  RADIUS_MIN,
  type StatsInput,
} from './graphStats';

const dir = (pairs: [string, string, number?][]) => {
  const m = new Map<string, Map<string, number>>();
  for (const [a, b, n] of pairs) {
    const out = m.get(a) ?? new Map<string, number>();
    out.set(b, n ?? 1);
    m.set(a, out);
  }
  return m;
};

// Étoile : C au centre, A, B, D pointent vers C ; C pointe vers A. E isolé.
const star: StatsInput = { ids: ['A', 'B', 'C', 'D', 'E'], directed: dir([['A', 'C'], ['B', 'C'], ['D', 'C'], ['C', 'A', 3]]) };

describe('degrés', () => {
  it('voisins, entrants, sortants', () => {
    expect(Object.fromEntries(degreeOf(star, 'degree'))).toEqual({ A: 1, B: 1, C: 3, D: 1, E: 0 });
    expect(Object.fromEntries(degreeOf(star, 'backlinks'))).toEqual({ A: 1, B: 0, C: 3, D: 0, E: 0 });
    expect(Object.fromEntries(degreeOf(star, 'outlinks'))).toEqual({ A: 1, B: 1, C: 1, D: 1, E: 0 });
  });

  it('liens vers des notes inconnues ou vers soi ignorés', () => {
    const input = { ids: ['A'], directed: dir([['A', 'A'], ['A', 'Z'], ['Z', 'A']]) };
    expect(degreeOf(input, 'degree').get('A')).toBe(0);
    expect(degreeOf(input, 'backlinks').get('A')).toBe(0);
  });
});

describe('centralité', () => {
  it('PageRank : le centre domine, somme ≈ 1', async () => {
    const pr = await pageRank(star);
    const total = [...pr.values()].reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(1, 6);
    expect(pr.get('C')).toBeGreaterThan(pr.get('B') ?? 0);
    expect(pr.get('A')).toBeGreaterThan(pr.get('B') ?? 0); // C pointe vers A
  });

  it('intermédiarité : chemin A–B–C, B seul intermédiaire', async () => {
    const path = { ids: ['A', 'B', 'C'], directed: dir([['A', 'B'], ['B', 'C']]) };
    const bc = await betweenness(path);
    expect(bc.get('B')).toBe(1);
    expect(bc.get('A')).toBe(0);
    expect((await betweenness(star)).get('C')).toBe(3); // 3 paires de feuilles
  });

  it('abandonnable', async () => {
    const control = new AbortController();
    control.abort();
    await expect(betweenness(star, { signal: control.signal, sliceMs: 0 })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('500 nœuds liés : intermédiarité calculée par tranches, rend la main', async () => {
    const ids = Array.from({ length: 500 }, (_, i) => `N${i}`);
    const pairs: [string, string][] = [];
    for (let i = 0; i < 500; i++) {
      pairs.push([`N${i}`, `N${(i * 7 + 1) % 500}`], [`N${i}`, `N${(i + 1) % 500}`], [`N${i}`, `N${(i * 3) % 500}`]);
    }
    let yielded = 0;
    const timer = setInterval(() => (yielded += 1), 0);
    const started = Date.now();
    const bc = await betweenness({ ids, directed: dir(pairs) }, { sliceMs: 8 });
    clearInterval(timer);
    expect(bc.size).toBe(500);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(yielded).toBeGreaterThan(0);
  });
});

describe('fichiers', () => {
  it('taille et date : inconnu = minimum', async () => {
    const input = { ids: ['A', 'B'], directed: new Map(), fileSize: new Map([['A', 1000]]), modifiedAt: new Map([['B', 5]]) };
    expect(Object.fromEntries(await computeNodeMetric('filesize', input))).toEqual({ A: 1000, B: 0 });
    expect(Object.fromEntries(await computeNodeMetric('modified', input))).toEqual({ A: 0, B: 5 });
    expect(Object.fromEntries(await computeNodeMetric('uniform', input))).toEqual({ A: 0, B: 0 });
  });
});

describe('échelles bornées', () => {
  it('normalisation [0, 1], valeurs égales → 0, non finies → 0', () => {
    const n = normalizeMetric(new Map([['a', 0], ['b', 25], ['c', 100], ['d', NaN]]));
    expect(n.get('a')).toBe(0);
    expect(n.get('b')).toBeCloseTo(0.5);
    expect(n.get('c')).toBe(1);
    expect(n.get('d')).toBe(0);
    expect([...normalizeMetric(new Map([['x', 3], ['y', 3]])).values()]).toEqual([0, 0]);
  });

  it('rayon borné', () => {
    expect(radiusFromNorm(0)).toBe(RADIUS_MIN);
    expect(radiusFromNorm(1)).toBe(RADIUS_MAX);
    expect(radiusFromNorm(7)).toBe(RADIUS_MAX);
    expect(radiusFromNorm(undefined)).toBe(RADIUS_MIN);
  });

  it('épaisseur des liens bornée, comptée dans les deux sens', () => {
    expect(linkFactor('uniform', 50)).toBe(1);
    expect(linkFactor('count', 1)).toBe(1);
    expect(linkFactor('count', 2)).toBe(2);
    expect(linkFactor('count', 1000)).toBe(4);
    expect(pairCount(star.directed, 'A', 'C')).toBe(4);
    expect(pairCount(star.directed, 'B', 'D')).toBe(0);
  });
});
