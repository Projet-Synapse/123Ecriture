// ✒️ 123ECRITURE — lib/graph/graphArrows.ts — pointes de flèche des liens de la vue graphique
//////////////////////////////////////////////////////////////////////////////
//
// Sens d'un lien et géométrie des pointes de flèche, pour les trois rendus :
// canvas web (drawEdgeArrows), SVG Android (batchArrowPaths) et export
// SVG/PNG (graphExport.ts).
//
// Invariants :
//   • Module PUR (aucun import React/RN), testé dans graphArrows.test.ts.
//   • Le sens vient UNIQUEMENT de la table `directed` (source → cible →
//     nombre de liens) : l'arête unique par paire garde le sens du premier
//     lien rencontré, qui dépend de l'ordre de lecture du coffre.
//   • Un lien dans un seul sens : une pointe côté cible. Un lien réciproque
//     (A cite B et B cite A) : une pointe à chaque bout.
//   • La pointe touche le bord du nœud (décalée de son rayon) et reste
//     petite : longueur bornée, réduite si le lien est court.
//   • Regroupement par opacité : un seul chemin SVG (ou un seul remplissage
//     canvas) par opacité, comme les arêtes.
//
//////////////////////////////////////////////////////////////////////////////

import type { Directed } from './graphStats';
import { segmentInRect, type ScreenRect } from './graphRender';

export type LinkDirection = { toTarget: boolean; toSource: boolean };

// Sens des liens entre `source` et `target` (extrémités de l'arête affichée).
export function linkDirection(directed: Directed, source: string, target: string): LinkDirection {
  return {
    toTarget: (directed.get(source)?.get(target) ?? 0) > 0,
    toSource: (directed.get(target)?.get(source) ?? 0) > 0,
  };
}

export type ArrowSegment = {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  opacity: number;
  // Rayons écran des nœuds aux extrémités (x1, y1) et (x2, y2).
  r1: number;
  r2: number;
  // Pointe à l'extrémité (x2, y2) / (x1, y1).
  arrowAtEnd?: boolean;
  arrowAtStart?: boolean;
};

export type ArrowHead = { tipX: number; tipY: number; leftX: number; leftY: number; rightX: number; rightY: number };

export const ARROW_MIN_LENGTH = 6;
export const ARROW_MAX_LENGTH = 11;
// Petit espace entre la pointe et le bord du nœud.
export const ARROW_GAP = 0.5;

export function arrowLength(width: number): number {
  return Math.max(ARROW_MIN_LENGTH, Math.min(ARROW_MAX_LENGTH, 5 + width * 2));
}

// Pointe posée sur le segment, dirigée de (fx, fy) vers (tx, ty), touchant le
// bord du nœud de rayon `rTarget`. null si le lien est trop court.
function headToward(
  fx: number,
  fy: number,
  tx: number,
  ty: number,
  rTarget: number,
  rFrom: number,
  width: number,
  bothEnds: boolean,
): ArrowHead | null {
  const dx = tx - fx;
  const dy = ty - fy;
  const dist = Math.hypot(dx, dy);
  if (!(dist > 0)) return null;
  const free = dist - rTarget - rFrom - 2 * ARROW_GAP;
  // Place pour la pointe (et pour celle de l'autre bout si réciproque).
  const room = bothEnds ? free / 2 : free;
  let len = arrowLength(width);
  if (room < len) len = room;
  if (len < 3) return null;
  const ux = dx / dist;
  const uy = dy / dist;
  const tipX = tx - ux * (rTarget + ARROW_GAP);
  const tipY = ty - uy * (rTarget + ARROW_GAP);
  const baseX = tipX - ux * len;
  const baseY = tipY - uy * len;
  const half = len * 0.42;
  return {
    tipX,
    tipY,
    leftX: baseX - uy * half,
    leftY: baseY + ux * half,
    rightX: baseX + uy * half,
    rightY: baseY - ux * half,
  };
}

export function arrowHeadsOf(s: ArrowSegment): ArrowHead[] {
  const out: ArrowHead[] = [];
  const both = Boolean(s.arrowAtEnd && s.arrowAtStart);
  if (s.arrowAtEnd) {
    const h = headToward(s.x1, s.y1, s.x2, s.y2, s.r2, s.r1, s.width, both);
    if (h) out.push(h);
  }
  if (s.arrowAtStart) {
    const h = headToward(s.x2, s.y2, s.x1, s.y1, s.r1, s.r2, s.width, both);
    if (h) out.push(h);
  }
  return out;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

function visible(s: ArrowSegment, rect: ScreenRect | null): boolean {
  if (!s.arrowAtEnd && !s.arrowAtStart) return false;
  return !rect || segmentInRect(s.x1, s.y1, s.x2, s.y2, rect);
}

export type ArrowPathBatch = { key: string; opacity: number; d: string };

// SVG (Android) : triangles regroupés par opacité.
export function batchArrowPaths(segments: Iterable<ArrowSegment>, rect: ScreenRect | null): ArrowPathBatch[] {
  const parts = new Map<number, string[]>();
  for (const s of segments) {
    if (!visible(s, rect)) continue;
    for (const h of arrowHeadsOf(s)) {
      const list = parts.get(s.opacity) ?? [];
      list.push(
        `M${round1(h.tipX)} ${round1(h.tipY)}L${round1(h.leftX)} ${round1(h.leftY)}L${round1(h.rightX)} ${round1(h.rightY)}Z`,
      );
      parts.set(s.opacity, list);
    }
  }
  return [...parts].map(([opacity, list]) => ({ key: `arrow-${opacity}`, opacity, d: list.join('') }));
}

export type ArrowCanvasContext = {
  beginPath: () => void;
  moveTo: (x: number, y: number) => void;
  lineTo: (x: number, y: number) => void;
  closePath: () => void;
  fill: () => void;
  fillStyle: unknown;
  globalAlpha: number;
};

// Canvas (web / Electron) : un remplissage par opacité.
export function drawEdgeArrows(
  ctx: ArrowCanvasContext,
  segments: Iterable<ArrowSegment>,
  rect: ScreenRect | null,
  color: string,
): number {
  const parts = new Map<number, ArrowHead[]>();
  for (const s of segments) {
    if (!visible(s, rect)) continue;
    const heads = arrowHeadsOf(s);
    if (heads.length === 0) continue;
    const list = parts.get(s.opacity) ?? [];
    list.push(...heads);
    parts.set(s.opacity, list);
  }
  let drawn = 0;
  ctx.fillStyle = color;
  for (const [opacity, heads] of parts) {
    ctx.globalAlpha = opacity;
    ctx.beginPath();
    for (const h of heads) {
      ctx.moveTo(h.tipX, h.tipY);
      ctx.lineTo(h.leftX, h.leftY);
      ctx.lineTo(h.rightX, h.rightY);
      ctx.closePath();
    }
    ctx.fill();
    drawn += heads.length;
  }
  ctx.globalAlpha = 1;
  return drawn;
}

// Export SVG : un <path> par opacité.
export function arrowPathsSvg(segments: Iterable<ArrowSegment>, color: string, ox = 0, oy = 0): string[] {
  const shifted = [...segments].map((s) => ({ ...s, x1: s.x1 + ox, y1: s.y1 + oy, x2: s.x2 + ox, y2: s.y2 + oy }));
  return batchArrowPaths(shifted, null).map(
    (b) => `<path d="${b.d}" fill="${color}"${b.opacity < 1 ? ` opacity="${round1(b.opacity * 100) / 100}"` : ''}/>`,
  );
}
