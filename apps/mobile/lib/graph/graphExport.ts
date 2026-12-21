// ✒️ 123ECRITURE — lib/graph/graphExport.ts — export de la vue graphique en SVG
//////////////////////////////////////////////////////////////////////////////
//
// Construit un fichier SVG AUTONOME à partir de ce que dessine la vue
// graphique (liens, nœuds avec leur forme/couleur/taille/opacité, épingles,
// étiquettes). Le cadre est calculé sur le contenu (marge comprise) : on
// exporte tout le graphe visible, quel que soit le zoom/déplacement courant.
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
import {
  BUBBLE_FILL_OPACITY,
  BUBBLE_LABEL_OPACITY,
  BUBBLE_STROKE_OPACITY,
  BUBBLE_STROKE_WIDTH,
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

export type ExportEdge = { x1: number; y1: number; x2: number; y2: number; width: number; opacity: number; color: string };

export type ExportBubble = { x: number; y: number; r: number; color: string; label?: string };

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
}): GraphSvg {
  const { nodes, edges, bubbles = [], background, textColor } = input;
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
  for (const b of bubbles) {
    const labelHalf = b.label ? (b.label.length * CHAR_WIDTH) / 2 : 0;
    minX = Math.min(minX, b.x - Math.max(b.r, labelHalf));
    minY = Math.min(minY, b.y - b.r - (b.label ? LABEL_FONT_SIZE + 10 : 0));
    maxX = Math.max(maxX, b.x + Math.max(b.r, labelHalf));
    maxY = Math.max(maxY, b.y + b.r);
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
  if (bubbles.length > 0) {
    out.push(`<g>`);
    for (const b of bubbles) {
      const cx = b.x + ox;
      const cy = b.y + oy;
      out.push(
        `<circle cx="${n2(cx)}" cy="${n2(cy)}" r="${n2(b.r)}" fill="${escapeXml(b.color)}" fill-opacity="${BUBBLE_FILL_OPACITY}" stroke="${escapeXml(b.color)}" stroke-opacity="${BUBBLE_STROKE_OPACITY}" stroke-width="${BUBBLE_STROKE_WIDTH}"/>`,
      );
      if (b.label) {
        out.push(
          `<text x="${n2(cx)}" y="${n2(cy - b.r - 6)}" text-anchor="middle" font-size="${LABEL_FONT_SIZE + 1}" font-weight="600" fill="${escapeXml(b.color)}" opacity="${BUBBLE_LABEL_OPACITY}">${escapeXml(b.label)}</text>`,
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
