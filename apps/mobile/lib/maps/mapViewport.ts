// ✒️ 123ECRITURE — lib/maps/mapViewport.ts — zoom et déplacement de la carte (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Vue = { tx, ty, s } : un point (px, py) de l'image (en pixels de l'image)
// s'affiche à l'écran en (tx + px·s, ty + py·s). Tout le calcul par image
// est en O(1) (+ O(épingles visibles)) : aucune dépendance à la taille de
// l'image, une carte de 8000 px coûte autant qu'une de 800 px.
//
//////////////////////////////////////////////////////////////////////////////

export type MapView = { tx: number; ty: number; s: number };

export const MIN_ZOOM_FACTOR = 0.5; // par rapport à « tout voir »
export const MAX_SCALE = 8; // 8 pixels d'écran par pixel d'image

export function fitView(imgW: number, imgH: number, w: number, h: number, margin = 16): MapView {
  if (imgW <= 0 || imgH <= 0 || w <= 0 || h <= 0) return { tx: 0, ty: 0, s: 1 };
  const s = Math.min((w - margin * 2) / imgW, (h - margin * 2) / imgH);
  const safe = s > 0 ? s : Math.min(w / imgW, h / imgH);
  return { tx: (w - imgW * safe) / 2, ty: (h - imgH * safe) / 2, s: safe };
}

export function scaleBounds(imgW: number, imgH: number, w: number, h: number): { min: number; max: number } {
  const fit = fitView(imgW, imgH, w, h).s;
  return { min: fit * MIN_ZOOM_FACTOR, max: Math.max(MAX_SCALE, fit * 2) };
}

// Garde au moins un quart de l'écran couvert par l'image (jamais « perdue »).
export function clampView(v: MapView, imgW: number, imgH: number, w: number, h: number): MapView {
  const dw = imgW * v.s;
  const dh = imgH * v.s;
  const keepX = Math.min(dw, w) * 0.25;
  const keepY = Math.min(dh, h) * 0.25;
  const tx = Math.min(w - keepX, Math.max(keepX - dw, v.tx));
  const ty = Math.min(h - keepY, Math.max(keepY - dh, v.ty));
  return { tx, ty, s: v.s };
}

export function zoomViewAt(v: MapView, factor: number, x: number, y: number, bounds: { min: number; max: number }): MapView {
  const s = Math.min(bounds.max, Math.max(bounds.min, v.s * factor));
  const k = s / v.s;
  return { s, tx: x - (x - v.tx) * k, ty: y - (y - v.ty) * k };
}

export function panView(v: MapView, dx: number, dy: number): MapView {
  return { ...v, tx: v.tx + dx, ty: v.ty + dy };
}

// Coordonnées relatives (0..1) ↔ écran.
export function toScreen(v: MapView, imgW: number, imgH: number, rx: number, ry: number): { x: number; y: number } {
  return { x: v.tx + rx * imgW * v.s, y: v.ty + ry * imgH * v.s };
}
export function toRelative(v: MapView, imgW: number, imgH: number, x: number, y: number): { rx: number; ry: number; inside: boolean } {
  const rx = (x - v.tx) / (imgW * v.s);
  const ry = (y - v.ty) / (imgH * v.s);
  return { rx, ry, inside: rx >= 0 && rx <= 1 && ry >= 0 && ry <= 1 };
}

// Animation douce vers une cible (zoom molette, boutons) : interpolation
// exponentielle ; done quand l'écart devient invisible.
export function stepView(cur: MapView, target: MapView, dt: number, tauMs = 90): { view: MapView; done: boolean } {
  const a = 1 - Math.exp(-dt / tauMs);
  const next = { tx: cur.tx + (target.tx - cur.tx) * a, ty: cur.ty + (target.ty - cur.ty) * a, s: cur.s + (target.s - cur.s) * a };
  const done = Math.abs(next.tx - target.tx) < 0.3 && Math.abs(next.ty - target.ty) < 0.3 && Math.abs(next.s - target.s) / target.s < 0.001;
  return { view: done ? target : next, done };
}

// Source de dessin selon l'échelle : au-delà de ce que l'écran affiche,
// on dessine une copie réduite (mipmap) plutôt que l'image entière.
export function pickLevel(levels: readonly { scale: number }[], s: number, dpr: number): number {
  // levels[0] = image d'origine (scale 1), puis réductions décroissantes.
  let best = 0;
  for (let i = 1; i < levels.length; i++) if (levels[i].scale >= s * dpr) best = i;
  return best;
}
