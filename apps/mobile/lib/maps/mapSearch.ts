// ✒️ 123ECRITURE — lib/maps/mapSearch.ts — recherche d'épingles et centrage (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Recherche sans accents ni casse dans le nom affiché, le libellé et le
// chemin de la note ; classement : début du nom > début d'un mot > ailleurs.
// centerOn : la vue qui place un point relatif (0..1) au centre de l'écran.
//
//////////////////////////////////////////////////////////////////////////////

import type { MapView } from './mapViewport';

export function foldText(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

export type Searchable = { id: string; title: string; label?: string; note: string };

function rank(hay: string, q: string): number {
  if (hay.startsWith(q)) return 0;
  const i = hay.indexOf(q);
  if (i < 0) return -1;
  return /[\s\-_/'’(]/.test(hay[i - 1] ?? '') ? 1 : 2;
}

export function searchPins<T extends Searchable>(pins: readonly T[], query: string, limit = Infinity): T[] {
  const q = foldText(query);
  if (!q) return [];
  const hits: { p: T; r: number; i: number }[] = [];
  pins.forEach((p, i) => {
    let best = -1;
    for (const h of [p.label ?? '', p.title, p.note]) {
      const r = rank(foldText(h), q);
      if (r >= 0 && (best < 0 || r < best)) best = r;
    }
    if (best >= 0) hits.push({ p, r: best, i });
  });
  hits.sort((a, b) => a.r - b.r || a.p.title.localeCompare(b.p.title, 'fr') || a.i - b.i);
  return hits.slice(0, limit).map((h) => h.p);
}

export function centerOn(v: MapView, imgW: number, imgH: number, w: number, h: number, rx: number, ry: number, minScale = 0): MapView {
  const s = Math.max(v.s, minScale);
  return { s, tx: w / 2 - rx * imgW * s, ty: h / 2 - ry * imgH * s };
}
