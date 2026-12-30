// ✒️ 123ECRITURE — lib/graph/graphViewport.ts — zoom et déplacement de la vue graphique (calculs purs)
//////////////////////////////////////////////////////////////////////////////
//
// Les mathématiques du zoom/déplacement de GraphView, sans écran : zoom
// centré sur un POINT (curseur de la souris, centre du pincement à deux
// doigts, centre du cadre pour les boutons +/−), pincement, et conversion
// d'un évènement de molette en facteur de zoom.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN), testé dans graphViewport.test.ts.
//   • Le dessin place un nœud en `(x − minX) × échelle + ORIGIN + pan`, où
//     `échelle = ajustement × zoom` : zoomer autour d'un point fixe revient à
//     garder le POINT DU GRAPHE sous ce point immobile, c'est-à-dire
//     `pan' = p − ORIGIN − (p − ORIGIN − pan) × (zoom' / zoom)`.
//   • Le zoom est BORNÉ (MIN_ZOOM…MAX_ZOOM) ; quand la borne est atteinte le
//     point ne dérive pas (le facteur effectif est recalculé après borne).
//   • Aucune valeur non finie ne sort jamais d'ici (évènement dégénéré →
//     vue inchangée).
//
//////////////////////////////////////////////////////////////////////////////

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;
// Décalage du graphe dans son cadre (voir toScreenX/Y de GraphView).
export const ORIGIN = { x: 30, y: 40 };
// Pas des boutons + / − (multiplicatif : même sensation à 20 % et à 500 %).
export const BUTTON_ZOOM_STEP = 1.25;

export type Point = { x: number; y: number };
export type Viewport = { zoom: number; pan: Point };

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

// Zoom ×factor autour de `focus` (coordonnées dans le cadre du graphe).
export function zoomAtPoint(view: Viewport, factor: number, focus: Point): Viewport {
  if (!Number.isFinite(factor) || factor <= 0 || !Number.isFinite(focus.x) || !Number.isFinite(focus.y)) return view;
  const zoom = clampZoom(view.zoom * factor);
  if (zoom === view.zoom) return view;
  const ratio = zoom / view.zoom;
  return {
    zoom,
    pan: {
      x: focus.x - ORIGIN.x - (focus.x - ORIGIN.x - view.pan.x) * ratio,
      y: focus.y - ORIGIN.y - (focus.y - ORIGIN.y - view.pan.y) * ratio,
    },
  };
}

export function panBy(view: Viewport, dx: number, dy: number): Viewport {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return view;
  return { zoom: view.zoom, pan: { x: view.pan.x + dx, y: view.pan.y + dy } };
}

// Pincement : `start` = vue et doigts au début du geste ; `now` = doigts
// maintenant. Le point du graphe qui était sous le centre initial suit le
// centre courant (zoom ET déplacement à deux doigts).
export type PinchStart = { view: Viewport; distance: number; center: Point };

export function pinchTo(start: PinchStart, now: { distance: number; center: Point }): Viewport {
  if (!(start.distance > 0) || !Number.isFinite(now.distance) || now.distance <= 0) return start.view;
  const zoom = clampZoom(start.view.zoom * (now.distance / start.distance));
  const ratio = zoom / start.view.zoom;
  const pan = {
    x: now.center.x - ORIGIN.x - (start.center.x - ORIGIN.x - start.view.pan.x) * ratio,
    y: now.center.y - ORIGIN.y - (start.center.y - ORIGIN.y - start.view.pan.y) * ratio,
  };
  if (!Number.isFinite(pan.x) || !Number.isFinite(pan.y)) return start.view;
  return { zoom, pan };
}

export function touchDistance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function touchCenter(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

// Molette (souris : crans de ±100 ; pavé tactile : petits deltas, et
// ctrlKey = pincement du pavé, plus sensible) → facteur de zoom, borné par
// évènement pour qu'un coup de molette violent ne « saute » pas.
export function wheelZoomFactor(e: { deltaY: number; deltaMode?: number; ctrlKey?: boolean }): number {
  if (!Number.isFinite(e.deltaY) || e.deltaY === 0) return 1;
  // deltaMode 1 = lignes (Firefox), 2 = pages.
  const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
  const factor = Math.exp(-pixels * (e.ctrlKey ? 0.01 : 0.0015));
  return Math.min(1.4, Math.max(1 / 1.4, factor));
}

//////// Conversions monde ⇄ cadre ///////////////////////////////////////////

// Paramètres du dessin de GraphView : un nœud (x, y) est placé en
// `(x − minX) × scale + ORIGIN.x + pan.x`.
export type ViewMapping = { minX: number; minY: number; scale: number; pan: Point };

export function worldToScreen(point: Point, m: ViewMapping): Point {
  return { x: (point.x - m.minX) * m.scale + ORIGIN.x + m.pan.x, y: (point.y - m.minY) * m.scale + ORIGIN.y + m.pan.y };
}

// Inverse : où dans le graphe se trouve ce point du cadre (déposer un nœud
// sous le doigt). Échelle nulle ou non finie : le point du cadre tel quel.
export function screenToWorld(point: Point, m: ViewMapping): Point {
  if (!Number.isFinite(m.scale) || m.scale <= 0) return { x: point.x, y: point.y };
  return { x: (point.x - ORIGIN.x - m.pan.x) / m.scale + m.minX, y: (point.y - ORIGIN.y - m.pan.y) / m.scale + m.minY };
}

// TAILLE DES NŒUDS ET DES NOMS SELON LE ZOOM (30/12/2026).
// Avant, le rayon des nœuds et la taille des noms étaient fixes en pixels
// d'écran : pendant la molette, la transformation CSS provisoire les
// agrandissait avec le reste, puis le redessin (140 ms après) les ramenait
// à leur taille fixe — « le nœud et son nom deviennent petits tout seuls ».
// Désormais ils suivent le zoom, comme dans Obsidian : facteur = zoom
// (1 à 100 %), borné pour rester lisible très dézoomé et ne pas devenir
// énorme très zoomé. Le facteur ne dépend QUE du zoom : la transformation
// provisoire (k = zoom1/zoom0) donne donc exactement la taille finale.
export const MIN_NODE_ZOOM_FACTOR = 0.5;
export const MAX_NODE_ZOOM_FACTOR = 4;

export function nodeZoomFactor(zoom: number): number {
  if (!Number.isFinite(zoom) || zoom <= 0) return 1;
  return Math.min(MAX_NODE_ZOOM_FACTOR, Math.max(MIN_NODE_ZOOM_FACTOR, zoom));
}

// Apparence d'un nœud mise à l'échelle du zoom (rayon et contour).
export function scaleNodeLook<T extends { r: number; strokeWidth?: number }>(look: T, factor: number): T {
  if (factor === 1) return look;
  const out: T = { ...look, r: look.r * factor };
  if (typeof look.strokeWidth === 'number') out.strokeWidth = look.strokeWidth * factor;
  return out;
}
