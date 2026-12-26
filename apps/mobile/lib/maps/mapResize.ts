// ✒️ 123ECRITURE — lib/maps/mapResize.ts — poignées de redimensionnement des pièces (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Pièce sélectionnée : 8 poignées sur sa boîte englobante — 4 angles et
// 4 milieux de côtés. Glisser une poignée déplace le ou les côtés qu'elle
// porte ; le côté opposé reste fixe et tous les sommets suivent
// proportionnellement (la forme — rectangle, L, ronde, polygone — est
// conservée). Coordonnées RELATIVES (0..1), comme les pièces.
//
//////////////////////////////////////////////////////////////////////////////

import type { Pt } from './mapShapes';

export type ResizeHandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export type ResizeHandle = { id: ResizeHandleId; x: number; y: number };
export type Box = { x0: number; y0: number; x1: number; y1: number };

const MOVES: Record<ResizeHandleId, { l: boolean; r: boolean; t: boolean; b: boolean }> = {
  nw: { l: true, r: false, t: true, b: false },
  n: { l: false, r: false, t: true, b: false },
  ne: { l: false, r: true, t: true, b: false },
  e: { l: false, r: true, t: false, b: false },
  se: { l: false, r: true, t: false, b: true },
  s: { l: false, r: false, t: false, b: true },
  sw: { l: true, r: false, t: false, b: true },
  w: { l: true, r: false, t: false, b: false },
};

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

export function boxOf(pts: readonly Pt[]): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
}

// Les 8 poignées, dans le sens horaire depuis l'angle haut-gauche.
export function resizeHandlesOf(pts: readonly Pt[]): ResizeHandle[] {
  if (pts.length < 3) return [];
  const { x0, y0, x1, y1 } = boxOf(pts);
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  return [
    { id: 'nw', x: x0, y: y0 },
    { id: 'n', x: mx, y: y0 },
    { id: 'ne', x: x1, y: y0 },
    { id: 'e', x: x1, y: my },
    { id: 'se', x: x1, y: y1 },
    { id: 's', x: mx, y: y1 },
    { id: 'sw', x: x0, y: y1 },
    { id: 'w', x: x0, y: my },
  ];
}

export type ResizeOptions = {
  // Taille minimale (relative) en largeur et en hauteur.
  minW?: number;
  minH?: number;
  // Aimantation d'un côté déplacé (coordonnée relative), par axe.
  snapX?: (v: number) => number;
  snapY?: (v: number) => number;
};

// Nouvelle géométrie de la pièce quand la poignée « handle » est amenée
// en (px, py). Le côté opposé ne bouge pas ; pas de retournement : la
// taille ne descend pas sous le minimum.
export function resizeRoomPoints(pts: readonly Pt[], handle: ResizeHandleId, px: number, py: number, opts: ResizeOptions = {}): Pt[] {
  const b = boxOf(pts);
  const ow = b.x1 - b.x0;
  const oh = b.y1 - b.y0;
  if (!(ow > 1e-9) || !(oh > 1e-9)) return pts.map(([x, y]) => [x, y] as Pt);
  const m = MOVES[handle];
  const minW = Math.min(opts.minW ?? 0.005, ow);
  const minH = Math.min(opts.minH ?? 0.005, oh);
  let { x0, y0, x1, y1 } = b;
  if (m.l) x0 = clamp01(opts.snapX ? opts.snapX(px) : px);
  if (m.r) x1 = clamp01(opts.snapX ? opts.snapX(px) : px);
  if (m.t) y0 = clamp01(opts.snapY ? opts.snapY(py) : py);
  if (m.b) y1 = clamp01(opts.snapY ? opts.snapY(py) : py);
  if (m.l && x0 > x1 - minW) x0 = Math.max(0, x1 - minW);
  if (m.r && x1 < x0 + minW) x1 = Math.min(1, x0 + minW);
  if (m.t && y0 > y1 - minH) y0 = Math.max(0, y1 - minH);
  if (m.b && y1 < y0 + minH) y1 = Math.min(1, y0 + minH);
  const nw = x1 - x0;
  const nh = y1 - y0;
  return pts.map(([x, y]) => [clamp01(x0 + ((x - b.x0) / ow) * nw), clamp01(y0 + ((y - b.y0) / oh) * nh)] as Pt);
}

// Aimantation d'une coordonnée (unités du plan) : sommet voisin le plus
// proche sur cet axe (murs alignés), sinon la grille (si step > 0).
export function snapAxis(v: number, candidates: readonly number[], thresh: number, step: number): number {
  let best: number | null = null;
  let d0 = thresh;
  for (const c of candidates) {
    const d = Math.abs(c - v);
    if (d <= d0) {
      d0 = d;
      best = c;
    }
  }
  if (best !== null) return best;
  return step > 0 ? Math.round(v / step) * step : v;
}

// Curseur (web/desktop) au survol d'une poignée : selon la direction qu'elle déplace.
export function resizeCursor(id: ResizeHandleId): 'nwse-resize' | 'nesw-resize' | 'ns-resize' | 'ew-resize' {
  if (id === 'nw' || id === 'se') return 'nwse-resize';
  if (id === 'ne' || id === 'sw') return 'nesw-resize';
  if (id === 'n' || id === 's') return 'ns-resize';
  return 'ew-resize';
}
