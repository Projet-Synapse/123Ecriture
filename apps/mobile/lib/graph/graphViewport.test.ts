import { describe, expect, it } from 'vitest';

import {
  nodeZoomFactor,
  scaleNodeLook,
  BUTTON_ZOOM_STEP,
  MAX_ZOOM,
  MIN_ZOOM,
  ORIGIN,
  panBy,
  screenToWorld,
  worldToScreen,
  pinchTo,
  touchCenter,
  touchDistance,
  wheelZoomFactor,
  zoomAtPoint,
  type Viewport,
} from './graphViewport';

// Position d'un point du graphe à l'écran (même formule que GraphView).
const screenOf = (view: Viewport, fit: number, minX: number, x: number) => (x - minX) * fit * view.zoom + ORIGIN.x + view.pan.x;

describe('zoomAtPoint', () => {
  it('garde immobile le point du graphe sous le curseur', () => {
    const fit = 1.7;
    const minX = -120;
    for (const view of [
      { zoom: 1, pan: { x: 0, y: 0 } },
      { zoom: 2.3, pan: { x: -140, y: 55 } },
    ]) {
      const cursor = { x: 310, y: 205 };
      // Point du graphe actuellement sous le curseur.
      const world = (cursor.x - ORIGIN.x - view.pan.x) / (fit * view.zoom) + minX;
      for (const factor of [1.2, 0.6, 3]) {
        const next = zoomAtPoint(view, factor, cursor);
        expect(screenOf(next, fit, minX, world)).toBeCloseTo(cursor.x, 6);
      }
    }
  });

  it('est borné et ne dérive pas aux bornes', () => {
    const near = { zoom: MAX_ZOOM * 0.99, pan: { x: 10, y: 10 } };
    const capped = zoomAtPoint(near, 5, { x: 200, y: 200 });
    expect(capped.zoom).toBe(MAX_ZOOM);
    expect(zoomAtPoint(capped, 5, { x: 200, y: 200 })).toBe(capped);
    expect(zoomAtPoint({ zoom: MIN_ZOOM, pan: { x: 0, y: 0 } }, 0.1, { x: 5, y: 5 }).zoom).toBe(MIN_ZOOM);
  });

  it('ignore les valeurs absurdes', () => {
    const view = { zoom: 1, pan: { x: 3, y: 4 } };
    expect(zoomAtPoint(view, NaN, { x: 1, y: 1 })).toBe(view);
    expect(zoomAtPoint(view, -2, { x: 1, y: 1 })).toBe(view);
    expect(zoomAtPoint(view, 2, { x: NaN, y: 1 })).toBe(view);
  });

  it('les boutons (pas multiplicatif au centre) s’inversent exactement', () => {
    const view = { zoom: 1, pan: { x: 12, y: -7 } };
    const centre = { x: 360, y: 300 };
    const there = zoomAtPoint(view, BUTTON_ZOOM_STEP, centre);
    const back = zoomAtPoint(there, 1 / BUTTON_ZOOM_STEP, centre);
    expect(back.zoom).toBeCloseTo(1, 10);
    expect(back.pan.x).toBeCloseTo(12, 8);
    expect(back.pan.y).toBeCloseTo(-7, 8);
  });
});

describe('panBy', () => {
  it('déplace sans changer le zoom, ignore le déplacement nul', () => {
    const view = { zoom: 2, pan: { x: 1, y: 2 } };
    expect(panBy(view, 5, -3)).toEqual({ zoom: 2, pan: { x: 6, y: -1 } });
    expect(panBy(view, 0, 0)).toBe(view);
    expect(panBy(view, NaN, 1)).toBe(view);
  });
});

describe('pinchTo', () => {
  const view = { zoom: 1, pan: { x: 0, y: 0 } };
  const a = { x: 100, y: 200 };
  const b = { x: 300, y: 200 };
  const start = { view, distance: touchDistance(a, b), center: touchCenter(a, b) };

  it('écarter les doigts zoome autour de leur centre', () => {
    const next = pinchTo(start, { distance: start.distance * 2, center: start.center });
    expect(next.zoom).toBeCloseTo(2, 10);
    // Le point sous le centre initial reste sous le centre.
    const world = (start.center.x - ORIGIN.x) / 1;
    expect(world * next.zoom + ORIGIN.x + next.pan.x).toBeCloseTo(start.center.x, 8);
  });

  it('déplacer les deux doigts ensemble déplace la vue', () => {
    const next = pinchTo(start, { distance: start.distance, center: { x: start.center.x + 40, y: start.center.y - 10 } });
    expect(next.zoom).toBe(1);
    expect(next.pan).toEqual({ x: 40, y: -10 });
  });

  it('geste dégénéré (doigts confondus) : vue inchangée', () => {
    expect(pinchTo(start, { distance: 0, center: start.center })).toBe(view);
    expect(pinchTo({ ...start, distance: 0 }, { distance: 50, center: start.center })).toBe(view);
  });
});

describe('wheelZoomFactor', () => {
  it('molette vers le haut zoome, vers le bas dézoome, borné', () => {
    expect(wheelZoomFactor({ deltaY: -100 })).toBeGreaterThan(1);
    expect(wheelZoomFactor({ deltaY: 100 })).toBeLessThan(1);
    expect(wheelZoomFactor({ deltaY: -100000 })).toBeCloseTo(1.4, 10);
    expect(wheelZoomFactor({ deltaY: 100000 })).toBeCloseTo(1 / 1.4, 10);
    expect(wheelZoomFactor({ deltaY: 0 })).toBe(1);
    expect(wheelZoomFactor({ deltaY: NaN })).toBe(1);
  });

  it('un cran puis son contraire s’annulent ; le pincement du pavé est plus sensible', () => {
    expect(wheelZoomFactor({ deltaY: -80 }) * wheelZoomFactor({ deltaY: 80 })).toBeCloseTo(1, 10);
    expect(wheelZoomFactor({ deltaY: -5, ctrlKey: true })).toBeGreaterThan(wheelZoomFactor({ deltaY: -5 }));
    expect(wheelZoomFactor({ deltaY: -3, deltaMode: 1 })).toBeGreaterThan(wheelZoomFactor({ deltaY: -3 }));
  });
});

describe('worldToScreen / screenToWorld', () => {
  it('sont inverses l’un de l’autre', () => {
    const m = { minX: -120.5, minY: 33, scale: 2.4, pan: { x: 17, y: -42 } };
    for (const p of [{ x: 0, y: 0 }, { x: 250.25, y: -90 }, { x: -120.5, y: 33 }]) {
      const back = screenToWorld(worldToScreen(p, m), m);
      expect(back.x).toBeCloseTo(p.x, 9);
      expect(back.y).toBeCloseTo(p.y, 9);
    }
  });

  it('échelle invalide : pas de valeur non finie', () => {
    const r = screenToWorld({ x: 10, y: 20 }, { minX: 0, minY: 0, scale: 0, pan: { x: 0, y: 0 } });
    expect(r).toEqual({ x: 10, y: 20 });
  });
});

describe('nodeZoomFactor — nœuds et noms suivent le zoom', () => {
  it('vaut 1 à 100 % (apparence inchangée)', () => {
    expect(nodeZoomFactor(1)).toBe(1);
  });
  it('grossit avec le zoom et rétrécit en dézoomant', () => {
    expect(nodeZoomFactor(2)).toBe(2);
    expect(nodeZoomFactor(0.8)).toBeCloseTo(0.8);
    expect(nodeZoomFactor(3)).toBeGreaterThan(nodeZoomFactor(1.5));
  });
  it('est borné et tolère les valeurs invalides', () => {
    expect(nodeZoomFactor(MIN_ZOOM)).toBe(0.5);
    expect(nodeZoomFactor(MAX_ZOOM)).toBe(4);
    expect(nodeZoomFactor(Number.NaN)).toBe(1);
  });
  it('la transformation provisoire de la molette donne la taille finale', () => {
    // Pendant le geste, le calque est mis à l’échelle k = zoom1/zoom0 :
    // taille provisoire = facteur(zoom0) × k ; taille finale = facteur(zoom1).
    for (const [z0, z1] of [[1, 1.25], [1.25, 2], [2, 1.6], [0.8, 1]]) {
      expect(nodeZoomFactor(z0) * (z1 / z0)).toBeCloseTo(nodeZoomFactor(z1));
    }
  });
  it('scaleNodeLook met à l’échelle rayon et contour, sans toucher au reste', () => {
    const look = { r: 6, strokeWidth: 2, fill: '#fff' };
    expect(scaleNodeLook(look, 1)).toBe(look);
    expect(scaleNodeLook(look, 2)).toEqual({ r: 12, strokeWidth: 4, fill: '#fff' });
    expect(scaleNodeLook({ r: 6 }, 0.5)).toEqual({ r: 3 });
  });
});
