// ✒️ 123ECRITURE — lib/graph/graphExport.ts — export de la vue graphique en SVG
//////////////////////////////////////////////////////////////////////////////
//
// Construit un fichier SVG AUTONOME à partir de ce que dessine la vue
// graphique (bulles imbriquées, liens + noms de liens, nœuds avec leur
// forme/couleur/taille/opacité, épingles, étiquettes). Le cadre est calculé
// sur le contenu (marge comprise) : on exporte tout le graphe visible, quel
// que soit le zoom/déplacement courant.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN), testé dans graphExport.test.ts.
//   • Textes échappés (XML) : un nom de note avec « < & " » ne casse pas le
//     fichier.
//   • Coordonnées arrondies au centième (fichier compact, diff stable).
//   • Graphe vide → SVG valide de taille minimale.
//
//////////////////////////////////////////////////////////////////////////////

import { shapeVertices, verticesToPoints, type NodeShape } from './graphShapes';
import { arrowHeadsOf } from './graphArrows';
import {
  BUBBLE_LABEL_OPACITY,
  BUBBLE_STROKE_WIDTH,
  bubbleFillOpacity,
  bubbleStrokeOpacity,
  resolveBubbleLabelPositions,
} from './groupBubbles';

export type ExportNode = {
  x: number;
  y: number;
  r: number;
  shape: NodeShape;
  fill: string;
  opacity?: number;
  label?: string;
  bold?: boolean;
  pinned?: boolean;
  // Contour supplémentaire (nœud mis en évidence), facultatif.
  stroke?: string;
  strokeWidth?: number;
};

export type ExportEdge = {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  opacity: number;
  color: string;
  label?: string;
  // Pointes de flèche : rayons des nœuds aux extrémités et sens (voir graphArrows.ts).
  r1?: number;
  r2?: number;
  arrowAtEnd?: boolean;
  arrowAtStart?: boolean;
};

export type ExportBubble = {
  x: number;
  y: number;
  r: number;
  color: string;
  label?: string;
  depth?: number;
  labelX?: number;
  labelY?: number;
};

export type GraphSvg = { svg: string; width: number; height: number };

export const EXPORT_MARGIN = 24;
export const LABEL_FONT_SIZE = 11;
// Largeur moyenne d'un caractère (estimation pour le cadre).
const CHAR_WIDTH = LABEL_FONT_SIZE * 0.62;

export function escapeXml(text: string): string {
  return text.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] ?? c);
}

const n2 = (v: number) => String(Math.round(v * 100) / 100);

export function buildGraphSvg(input: {
  nodes: readonly ExportNode[];
  edges: readonly ExportEdge[];
  bubbles?: readonly ExportBubble[];
  background: string;
  textColor: string;
  surfaceColor?: string;
  borderColor?: string;
}): GraphSvg {
  const { nodes, edges, bubbles = [], background, textColor, surfaceColor = background, borderColor = '#c98a9a' } = input;

  // Positions d'étiquettes sans chevauchement pour les bulles (si non déjà fournies).
  const autoLabels = resolveBubbleLabelPositions(
    bubbles.map((b) => ({
      sx: b.x,
      sy: b.y,
      sr: b.r,
      label: b.label ?? '',
      fontSize: Math.max(10, LABEL_FONT_SIZE + 1 - Math.min(2, b.depth ?? 0)),
      depth: b.depth ?? 0,
    })),
  );
  const resolvedBubbles = bubbles.map((b, i) => ({
    ...b,
    depth: b.depth ?? 0,
    labelX: b.labelX ?? autoLabels[i].labelX,
    labelY: b.labelY ?? autoLabels[i].labelY,
    fontSize: Math.max(10, LABEL_FONT_SIZE + 1 - Math.min(2, b.depth ?? 0)),
  }));

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    const labelW = n.label ? n.r + 4 + n.label.length * CHAR_WIDTH : 0;
    minX = Math.min(minX, n.x - n.r);
    minY = Math.min(minY, n.y - n.r - LABEL_FONT_SIZE);
    maxX = Math.max(maxX, n.x + Math.max(n.r, labelW));
    maxY = Math.max(maxY, n.y + Math.max(n.r, LABEL_FONT_SIZE));
  }
  for (const b of resolvedBubbles) {
    const labelHalf = b.label ? (b.label.length * CHAR_WIDTH) / 2 : 0;
    minX = Math.min(minX, b.x - b.r, b.labelX - labelHalf);
    minY = Math.min(minY, b.y - b.r, b.label ? b.labelY - b.fontSize - 4 : b.y - b.r);
    maxX = Math.max(maxX, b.x + b.r, b.labelX + labelHalf);
    maxY = Math.max(maxY, b.y + b.r, b.label ? b.labelY + 2 : b.y + b.r);
  }
  for (const e of edges) {
    if (!e.label) continue;
    const mx = (e.x1 + e.x2) / 2;
    const my = (e.y1 + e.y2) / 2;
    const halfW = (e.label.length * CHAR_WIDTH) / 2 + 8;
    minX = Math.min(minX, mx - halfW);
    maxX = Math.max(maxX, mx + halfW);
    minY = Math.min(minY, my - 10);
    maxY = Math.max(maxY, my + 10);
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 0;
    maxY = 0;
  }
  const ox = EXPORT_MARGIN - minX;
  const oy = EXPORT_MARGIN - minY;
  const width = Math.max(1, Math.ceil(maxX - minX + 2 * EXPORT_MARGIN));
  const height = Math.max(1, Math.ceil(maxY - minY + 2 * EXPORT_MARGIN));
  const out: string[] = [];
  out.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="sans-serif">`);
  out.push(`<rect width="100%" height="100%" fill="${escapeXml(background)}"/>`);
  if (resolvedBubbles.length > 0) {
    out.push(`<g>`);
    for (const b of resolvedBubbles) {
      const cx = b.x + ox;
      const cy = b.y + oy;
      out.push(
        `<circle cx="${n2(cx)}" cy="${n2(cy)}" r="${n2(b.r)}" fill="${escapeXml(b.color)}" fill-opacity="${n2(bubbleFillOpacity(b.depth))}" stroke="${escapeXml(b.color)}" stroke-opacity="${n2(bubbleStrokeOpacity(b.depth))}" stroke-width="${BUBBLE_STROKE_WIDTH}"/>`,
      );
      if (b.label) {
        out.push(
          `<text x="${n2(b.labelX + ox)}" y="${n2(b.labelY + oy)}" text-anchor="middle" font-size="${b.fontSize}" font-weight="600" fill="${escapeXml(b.color)}" opacity="${BUBBLE_LABEL_OPACITY}">${escapeXml(b.label)}</text>`,
        );
      }
    }
    out.push(`</g>`);
  }
  out.push(`<g stroke-linecap="round">`);
  for (const e of edges) {
    out.push(
      `<line x1="${n2(e.x1 + ox)}" y1="${n2(e.y1 + oy)}" x2="${n2(e.x2 + ox)}" y2="${n2(e.y2 + oy)}" stroke="${escapeXml(e.color)}" stroke-width="${n2(e.width)}" opacity="${n2(e.opacity)}"/>`,
    );
  }
  out.push(`</g>`);
  const arrowEdges = edges.filter((e) => e.arrowAtEnd || e.arrowAtStart);
  if (arrowEdges.length > 0) {
    const byStyle = new Map<string, { color: string; opacity: number; d: string[] }>();
    for (const e of arrowEdges) {
      const heads = arrowHeadsOf({
        x1: e.x1 + ox,
        y1: e.y1 + oy,
        x2: e.x2 + ox,
        y2: e.y2 + oy,
        width: e.width,
        opacity: e.opacity,
        r1: e.r1 ?? 5,
        r2: e.r2 ?? 5,
        arrowAtEnd: e.arrowAtEnd,
        arrowAtStart: e.arrowAtStart,
      });
      if (heads.length === 0) continue;
      const key = `${e.color}|${e.opacity}`;
      const batch = byStyle.get(key) ?? { color: e.color, opacity: e.opacity, d: [] };
      for (const h of heads) {
        batch.d.push(`M${n2(h.tipX)} ${n2(h.tipY)}L${n2(h.leftX)} ${n2(h.leftY)}L${n2(h.rightX)} ${n2(h.rightY)}Z`);
      }
      byStyle.set(key, batch);
    }
    for (const b of byStyle.values()) {
      out.push(`<path d="${b.d.join('')}" fill="${escapeXml(b.color)}" opacity="${n2(b.opacity)}"/>`);
    }
  }
  const labelledEdges = edges.filter((e) => Boolean(e.label));
  if (labelledEdges.length > 0) {
    out.push(`<g>`);
    for (const e of labelledEdges) {
      const label = e.label;
      if (!label) continue;
      const mx = (e.x1 + e.x2) / 2 + ox;
      const my = (e.y1 + e.y2) / 2 + oy;
      const pillW = Math.max(24, label.length * (LABEL_FONT_SIZE - 1) * 0.62 + 12);
      const pillH = LABEL_FONT_SIZE + 5;
      const opacityAttr = e.opacity < 0.2 ? ' opacity="0.25"' : '';
      out.push(
        `<rect x="${n2(mx - pillW / 2)}" y="${n2(my - pillH / 2)}" width="${n2(pillW)}" height="${n2(pillH)}" rx="${n2(pillH / 2)}" fill="${escapeXml(surfaceColor)}" fill-opacity="0.88" stroke="${escapeXml(borderColor)}" stroke-opacity="0.7" stroke-width="1"${opacityAttr}/>`,
      );
      out.push(
        `<text x="${n2(mx)}" y="${n2(my + 3.5)}" text-anchor="middle" font-size="${LABEL_FONT_SIZE - 1}" font-weight="500" fill="${escapeXml(textColor)}"${opacityAttr}>${escapeXml(label)}</text>`,
      );
    }
    out.push(`</g>`);
  }
  for (const n of nodes) {
    const cx = n.x + ox;
    const cy = n.y + oy;
    const opacity = n.opacity !== undefined && n.opacity < 1 ? ` opacity="${n2(n.opacity)}"` : '';
    const stroke = n.stroke ? ` stroke="${escapeXml(n.stroke)}" stroke-width="${n2(n.strokeWidth ?? 2)}"` : '';
    const vertices = shapeVertices(n.shape, cx, cy, n.r);
    if (vertices) out.push(`<polygon points="${verticesToPoints(vertices)}" fill="${escapeXml(n.fill)}"${stroke}${opacity}/>`);
    else out.push(`<circle cx="${n2(cx)}" cy="${n2(cy)}" r="${n2(n.r)}" fill="${escapeXml(n.fill)}"${stroke}${opacity}/>`);
    if (n.pinned) out.push(`<text x="${n2(cx + n.r * 0.5)}" y="${n2(cy - n.r * 0.5)}" font-size="10">📌</text>`);
    if (n.label) {
      const weight = n.bold ? ' font-weight="bold"' : '';
      out.push(`<text x="${n2(cx + n.r + 4)}" y="${n2(cy + 4)}" font-size="${LABEL_FONT_SIZE}" fill="${escapeXml(textColor)}"${weight}${opacity}>${escapeXml(n.label)}</text>`);
    }
  }
  out.push(`</svg>`);
  return { svg: out.join('\n'), width, height };
}

// « graphe-2026-12-08-14h05.svg » (heure locale).
export function exportFileName(date: Date, extension: 'svg' | 'png'): string {
  const p = (v: number) => String(v).padStart(2, '0');
  return `graphe-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}h${p(date.getMinutes())}.${extension}`;
}
