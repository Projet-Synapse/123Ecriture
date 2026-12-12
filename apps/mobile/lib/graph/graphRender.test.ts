// ✒️ 123ECRITURE — lib/graph/graphRender.test.ts — culling, arêtes groupées, budget d'étiquettes
//////////////////////////////////////////////////////////////////////////////

import { describe, expect, it } from 'vitest';

import {
  applyCachedPositions,
  batchEdges,
  drawEdgeSegments,
  pickLabels,
  pointInRect,
  publishInterval,
  PUBLISH_MAX_MS,
  PUBLISH_MIN_MS,
  screenRect,
  segmentInRect,
  serializePositions,
  smoothRenderMs,
} from './graphRender';

describe('culling', () => {
  const rect = screenRect(100, 100, 10);
  it('garde ce qui touche l’écran plus la marge', () => {
    expect(pointInRect(105, 50, rect)).toBe(true);
    expect(pointInRect(200, 50, rect)).toBe(false);
  });
  it('garde un segment qui traverse l’écran même si ses deux bouts sont dehors', () => {
    expect(segmentInRect(-500, 50, 500, 50, rect)).toBe(true);
    expect(segmentInRect(-500, -500, -300, -300, rect)).toBe(false);
  });
});

describe('batchEdges', () => {
  it('regroupe par épaisseur et opacité, ignore le hors-écran', () => {
    const batches = batchEdges(
      [
        { x1: 0, y1: 0, x2: 10, y2: 10, width: 1, opacity: 0.55 },
        { x1: 5, y1: 5, x2: 20, y2: 20, width: 1, opacity: 0.55 },
        { x1: 0, y1: 0, x2: 10, y2: 0, width: 2, opacity: 0.55 },
        { x1: 1000, y1: 1000, x2: 2000, y2: 2000, width: 1, opacity: 0.55 },
      ],
      screenRect(100, 100),
    );
    expect(batches).toHaveLength(2);
    expect(batches[0].d).toBe('M0 0L10 10M5 5L20 20');
    expect(batches[1].width).toBe(2);
  });
  it('sans rectangle, garde tout', () => {
    expect(batchEdges([{ x1: 1e5, y1: 0, x2: 2e5, y2: 0, width: 1, opacity: 1 }], null)).toHaveLength(1);
  });
});

describe('pickLabels', () => {
  it('garde les nœuds les plus liés dans la limite du budget', () => {
    const picked = pickLabels(
      [
        { id: 'a', links: 1 },
        { id: 'b', links: 9 },
        { id: 'c', links: 5 },
      ],
      2,
    );
    expect([...picked].sort()).toEqual(['b', 'c']);
  });
  it('garde tout sous le budget', () => {
    expect(pickLabels([{ id: 'a', links: 0 }], 5).size).toBe(1);
  });
});

describe('positions en cache', () => {
  it('aller-retour, nœuds inconnus ignorés, cache illisible sans effet', () => {
    const json = serializePositions([{ id: 'a.md', x: 10.4, y: -3.6 }, { id: 'b.md', x: NaN, y: 0 }]);
    const nodes = [{ id: 'a.md', x: 0, y: 0 }, { id: 'b.md', x: 1, y: 1 }, { id: 'c.md', x: 2, y: 2 }];
    expect(applyCachedPositions(nodes, json)).toBe(1);
    expect(nodes[0]).toEqual({ id: 'a.md', x: 10, y: -4 });
    expect(nodes[1]).toEqual({ id: 'b.md', x: 1, y: 1 });
    expect(applyCachedPositions(nodes, '{pas du json')).toBe(0);
    expect(applyCachedPositions(nodes, '{"v":2,"p":{}}')).toBe(0);
  });
});

// Contexte 2D factice : enregistre les tracés (un stroke par lot).
function fakeCtx() {
  const strokes: { width: number; alpha: number; style: unknown; moves: number; lines: number }[] = [];
  let cur = { moves: 0, lines: 0 };
  const ctx = {
    lineWidth: 0,
    globalAlpha: 1,
    strokeStyle: '' as unknown,
    beginPath: () => {
      cur = { moves: 0, lines: 0 };
    },
    moveTo: () => {
      cur.moves += 1;
    },
    lineTo: () => {
      cur.lines += 1;
    },
    stroke: () => {
      strokes.push({ width: ctx.lineWidth, alpha: ctx.globalAlpha, style: ctx.strokeStyle, ...cur });
    },
  };
  return { ctx, strokes };
}

describe('drawEdgeSegments', () => {
  const segs = [
    { x1: 0, y1: 0, x2: 10, y2: 10, width: 2.5, opacity: 0.55 },
    { x1: 5, y1: 5, x2: 20, y2: 0, width: 2.5, opacity: 0.55 },
    { x1: 1, y1: 1, x2: 2, y2: 2, width: 2.5, opacity: 0.08 },
    { x1: 5000, y1: 5000, x2: 6000, y2: 6000, width: 2.5, opacity: 0.55 },
  ];
  it('un stroke par lot (épaisseur, opacité), mêmes lots que batchEdges, hors-écran écarté', () => {
    const { ctx, strokes } = fakeCtx();
    const rect = screenRect(100, 100);
    expect(drawEdgeSegments(ctx, segs, rect, '#c98a9a')).toBe(3);
    expect(strokes).toHaveLength(batchEdges(segs, rect).length);
    expect(strokes.map((s) => [s.width, s.alpha, s.moves, s.lines, s.style])).toEqual([
      [2.5, 0.55, 2, 2, '#c98a9a'],
      [2.5, 0.08, 1, 1, '#c98a9a'],
    ]);
    expect(ctx.globalAlpha).toBe(1);
  });
  it('widthCap : traits fins pendant le placement, opacités conservées', () => {
    const { ctx, strokes } = fakeCtx();
    drawEdgeSegments(ctx, [...segs, { x1: 0, y1: 0, x2: 1, y2: 1, width: 0.5, opacity: 0.55 }], null, '#000', 1);
    expect(strokes.map((s) => [s.width, s.alpha])).toEqual([
      [1, 0.55],
      [1, 0.08],
      [0.5, 0.55],
    ]);
  });
  it('rien à dessiner : aucun stroke', () => {
    const { ctx, strokes } = fakeCtx();
    expect(drawEdgeSegments(ctx, [], null, '#000')).toBe(0);
    expect(strokes).toHaveLength(0);
  });
});

describe('budget de dessin adaptatif', () => {
  it('dessin bon marché : 50 ms ; cher : ~3× son coût ; plafonné', () => {
    expect(publishInterval(0)).toBe(PUBLISH_MIN_MS);
    expect(publishInterval(Number.NaN)).toBe(PUBLISH_MIN_MS);
    expect(publishInterval(10)).toBe(PUBLISH_MIN_MS);
    expect(publishInterval(40)).toBe(120);
    expect(publishInterval(1000)).toBe(PUBLISH_MAX_MS);
  });
  it('moyenne glissante : un pic isolé ne fait pas tout ralentir', () => {
    expect(smoothRenderMs(0, 30)).toBe(30);
    expect(smoothRenderMs(30, 130)).toBeCloseTo(70);
    expect(smoothRenderMs(30, -1)).toBe(30);
  });
});
