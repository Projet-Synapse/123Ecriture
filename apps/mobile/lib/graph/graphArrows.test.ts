import { describe, expect, it } from 'vitest';

import {
  arrowHeadsOf,
  arrowPathsSvg,
  batchArrowPaths,
  drawEdgeArrows,
  linkDirection,
  type ArrowSegment,
} from './graphArrows';
import { normalizeGraphSettings } from './graphSettings';
import { buildGraphSvg } from './graphExport';

const directed = (pairs: [string, string][]) => {
  const m = new Map<string, Map<string, number>>();
  for (const [a, b] of pairs) {
    const out = m.get(a) ?? new Map<string, number>();
    out.set(b, (out.get(b) ?? 0) + 1);
    m.set(a, out);
  }
  return m;
};

const seg = (extra: Partial<ArrowSegment> = {}): ArrowSegment => ({
  x1: 0,
  y1: 0,
  x2: 100,
  y2: 0,
  width: 2,
  opacity: 0.55,
  r1: 6,
  r2: 8,
  ...extra,
});

describe('sens des liens', () => {
  it('lit le sens dans directed, quel que soit l’ordre source/target de l’arête', () => {
    const d = directed([['B', 'A']]);
    // L'arête affichée va de A vers B, mais le lien va de B vers A.
    expect(linkDirection(d, 'A', 'B')).toEqual({ toTarget: false, toSource: true });
    expect(linkDirection(d, 'B', 'A')).toEqual({ toTarget: true, toSource: false });
  });
  it('détecte un lien réciproque', () => {
    expect(linkDirection(directed([['A', 'B'], ['B', 'A']]), 'A', 'B')).toEqual({ toTarget: true, toSource: true });
  });
});

describe('géométrie des pointes', () => {
  it('pose la pointe côté cible, décalée du rayon du nœud', () => {
    const heads = arrowHeadsOf(seg({ arrowAtEnd: true }));
    expect(heads).toHaveLength(1);
    expect(heads[0].tipX).toBeCloseTo(100 - 8 - 0.5);
    expect(heads[0].tipY).toBeCloseTo(0);
    // La base est derrière la pointe, du côté de la source.
    expect(heads[0].leftX).toBeLessThan(heads[0].tipX);
  });
  it('pose une pointe à chaque bout pour un lien réciproque', () => {
    const heads = arrowHeadsOf(seg({ arrowAtEnd: true, arrowAtStart: true }));
    expect(heads).toHaveLength(2);
    expect(heads[1].tipX).toBeCloseTo(6 + 0.5);
  });
  it('ne dessine rien sur un lien trop court', () => {
    expect(arrowHeadsOf(seg({ x2: 16, arrowAtEnd: true }))).toHaveLength(0);
  });
  it('ne dessine rien sans sens', () => {
    expect(arrowHeadsOf(seg())).toHaveLength(0);
  });
});

describe('regroupement', () => {
  it('regroupe les pointes SVG par opacité et ignore le hors-écran', () => {
    const batches = batchArrowPaths(
      [
        seg({ arrowAtEnd: true }),
        seg({ arrowAtStart: true, opacity: 0.08 }),
        seg({ x1: 5000, x2: 5100, arrowAtEnd: true }),
      ],
      { minX: -50, minY: -50, maxX: 500, maxY: 500 },
    );
    expect(batches.map((b) => b.opacity).sort()).toEqual([0.08, 0.55]);
    expect(batches.reduce((n, b) => n + (b.d.match(/Z/g) ?? []).length, 0)).toBe(2);
  });
  it('dessine sur canvas un remplissage par opacité', () => {
    const fills: number[] = [];
    const ctx = {
      beginPath() {},
      moveTo() {},
      lineTo() {},
      closePath() {},
      fill() {
        fills.push(this.globalAlpha);
      },
      fillStyle: '' as unknown,
      globalAlpha: 1,
    };
    const n = drawEdgeArrows(ctx, [seg({ arrowAtEnd: true }), seg({ arrowAtEnd: true, arrowAtStart: true })], null, '#c98a9a');
    expect(n).toBe(3);
    expect(fills).toEqual([0.55]);
    expect(ctx.fillStyle).toBe('#c98a9a');
  });
  it('produit le SVG des pointes pour l’export', () => {
    const out = arrowPathsSvg([seg({ arrowAtEnd: true })], '#c98a9a');
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('<path');
  });
});

describe('réglage et export', () => {
  it('flèches activées par défaut, désactivation conservée', () => {
    expect(normalizeGraphSettings({}).arrows).toBeUndefined();
    expect(normalizeGraphSettings({ arrows: false }).arrows).toBe(false);
    expect(normalizeGraphSettings({ arrows: true }).arrows).toBeUndefined();
  });
  it('exporte les pointes dans le SVG', () => {
    const base = {
      background: '#fff',
      textColor: '#000',
      nodes: [
        { x: 0, y: 0, r: 6, shape: 'circle' as const, fill: '#c98a9a' },
        { x: 100, y: 0, r: 6, shape: 'circle' as const, fill: '#c98a9a' },
      ],
    };
    const withArrows = buildGraphSvg({
      ...base,
      edges: [{ x1: 0, y1: 0, x2: 100, y2: 0, width: 2, opacity: 0.55, color: '#c98a9a', r1: 6, r2: 6, arrowAtEnd: true }],
    });
    const without = buildGraphSvg({
      ...base,
      edges: [{ x1: 0, y1: 0, x2: 100, y2: 0, width: 2, opacity: 0.55, color: '#c98a9a' }],
    });
    expect((withArrows.svg.match(/<path/g) ?? []).length).toBe((without.svg.match(/<path/g) ?? []).length + 1);
  });
});
