import { describe, expect, it } from 'vitest';

import { boxOf, resizeHandlesOf, resizeRoomPoints, snapAxis, resizeCursor } from './mapResize';
import { roomShapeFromCorners } from './mapPlan';

const rect: [number, number][] = [[0.2, 0.2], [0.6, 0.2], [0.6, 0.5], [0.2, 0.5]];
const near = (a: [number, number][], b: number[][]) => a.forEach((p, i) => { expect(p[0]).toBeCloseTo(b[i][0], 9); expect(p[1]).toBeCloseTo(b[i][1], 9); });

describe('poignées de redimensionnement des pièces', () => {
  it('8 poignées : 4 angles et 4 milieux de côtés de la boîte englobante', () => {
    const h = resizeHandlesOf(rect);
    expect(h.map((x) => x.id)).toEqual(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']);
    expect(h[0]).toMatchObject({ x: 0.2, y: 0.2 });
    expect(h[1]).toMatchObject({ x: 0.4, y: 0.2 });
    expect(h[3]).toMatchObject({ x: 0.6, y: 0.35 });
    expect(resizeHandlesOf([])).toEqual([]);
  });

  it('angle sud-est : le coin nord-ouest reste fixe', () => {
    near(resizeRoomPoints(rect, 'se', 0.8, 0.8), [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]]);
  });

  it('angle nord-ouest : le coin sud-est reste fixe', () => {
    near(resizeRoomPoints(rect, 'nw', 0.1, 0.1), [[0.1, 0.1], [0.6, 0.1], [0.6, 0.5], [0.1, 0.5]]);
  });

  it('milieu d’un côté : un seul axe change', () => {
    near(resizeRoomPoints(rect, 'e', 0.9, 0.05), [[0.2, 0.2], [0.9, 0.2], [0.9, 0.5], [0.2, 0.5]]);
    near(resizeRoomPoints(rect, 'n', 0.9, 0.1), [[0.2, 0.1], [0.6, 0.1], [0.6, 0.5], [0.2, 0.5]]);
    near(resizeRoomPoints(rect, 'w', 0.3, 0.9), [[0.3, 0.2], [0.6, 0.2], [0.6, 0.5], [0.3, 0.5]]);
    near(resizeRoomPoints(rect, 's', 0, 0.7), [[0.2, 0.2], [0.6, 0.2], [0.6, 0.7], [0.2, 0.7]]);
  });

  it('pièce en L : la forme est conservée (mise à l’échelle proportionnelle)', () => {
    const L = roomShapeFromCorners([0, 0], [0.4, 0.4], 'l');
    const out = resizeRoomPoints(L, 'e', 0.8, 0.2);
    const b = boxOf(out);
    expect(b.x1).toBeCloseTo(0.8, 9);
    expect(b.y1).toBeCloseTo(0.4, 9);
    // Le sommet rentrant reste au milieu en x et en y.
    expect(out[1][0]).toBeCloseTo(0.4, 9);
    expect(out[2][1]).toBeCloseTo(0.2, 9);
  });

  it('pas de retournement : taille minimale respectée, bornes 0..1', () => {
    const out = resizeRoomPoints(rect, 'w', 0.95, 0.3, { minW: 0.05 });
    expect(boxOf(out).x0).toBeCloseTo(0.55, 9);
    const big = resizeRoomPoints(rect, 'se', 1.5, 2);
    expect(boxOf(big).x1).toBeCloseTo(1, 9);
    expect(boxOf(big).y1).toBeCloseTo(1, 9);
  });

  it('aimantation du côté déplacé', () => {
    const out = resizeRoomPoints(rect, 'e', 0.73, 0.3, { snapX: (v) => Math.round(v * 10) / 10 });
    expect(boxOf(out).x1).toBeCloseTo(0.7, 9);
    expect(snapAxis(103, [100, 300], 10, 25)).toBe(100);
    expect(snapAxis(140, [100], 10, 25)).toBe(150);
    expect(snapAxis(141, [], 10, 0)).toBe(141);
  });
});

describe('resizeCursor', () => {
  it('curseur adapté à la direction de chaque poignée', () => {
    expect(resizeCursor('nw')).toBe('nwse-resize');
    expect(resizeCursor('se')).toBe('nwse-resize');
    expect(resizeCursor('ne')).toBe('nesw-resize');
    expect(resizeCursor('sw')).toBe('nesw-resize');
    expect(resizeCursor('n')).toBe('ns-resize');
    expect(resizeCursor('s')).toBe('ns-resize');
    expect(resizeCursor('e')).toBe('ew-resize');
    expect(resizeCursor('w')).toBe('ew-resize');
  });
});
