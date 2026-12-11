// ✒️ 123ECRITURE — lib/graph/graphRender.test.ts — culling, arêtes groupées, budget d'étiquettes
//////////////////////////////////////////////////////////////////////////////

import { describe, expect, it } from 'vitest';

import { applyCachedPositions, batchEdges, pickLabels, pointInRect, screenRect, segmentInRect, serializePositions } from './graphRender';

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
