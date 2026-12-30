import { useLayoutEffect, useRef } from 'react';

import {
  drawEdgeLabels,
  drawEdgeSegments,
  drawHighlightedEdge,
  type EdgeLabelSegment,
  type EdgeSegment,
  type ScreenRect,
} from '../../../lib/graph/graphRender';
import { drawEdgeArrows, type ArrowCanvasContext, type ArrowSegment } from '../../../lib/graph/graphArrows';
import { drawGroupBubbles, type ScreenGroupBubble } from '../../../lib/graph/groupBubbles';

// ✒️ 123ECRITURE — components/editors/graph/GraphEdgesCanvas.tsx — arêtes, bulles imbriquées et noms de liens sur canvas (web / Electron)
//////////////////////////////////////////////////////////////////////////////
//
// Calque <canvas> 2D posé SOUS le <Svg> des nœuds :
//   1. Bulles de groupes (de l'extérieur vers l'intérieur, top-down),
//   2. Arêtes par lots (drawEdgeSegments),
//   3. Arête survolée / sélectionnée en surbrillance,
//   4. Pilules des noms de liens au milieu des fils visibles.
//
// Invariants :
//   • WEB SEULEMENT (élément DOM) : GraphView ne le monte que si
//     Platform.OS === 'web' ; Android garde le <Path> SVG.
//   • Aucun évènement : pointerEvents none, les gestes restent ceux du
//     cadre du graphe.
//   • Netteté : taille interne × devicePixelRatio, coordonnées en px CSS.
//
//////////////////////////////////////////////////////////////////////////////

export function GraphEdgesCanvas({
  segments,
  bubbles = [],
  highlightedSegment = null,
  highlightColor,
  edgeLabels = [],
  arrowSegments = [],
  labelColors,
  zoom = 1,
  rect,
  width,
  height,
  color,
  widthCap,
}: {
  segments: readonly EdgeSegment[];
  bubbles?: readonly ScreenGroupBubble[];
  highlightedSegment?: EdgeSegment | null;
  highlightColor?: string;
  edgeLabels?: readonly EdgeLabelSegment[];
  // Pointes de flèche (sens des liens), dessinées après les arêtes.
  arrowSegments?: readonly ArrowSegment[];
  labelColors?: { background: string; border: string; text: string; accent: string };
  zoom?: number;
  rect: ScreenRect | null;
  width: number;
  height: number;
  color: string;
  // Épaisseur maximale (px) : traits fins pendant le placement du graphe.
  widthCap?: number;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas || width <= 0 || height <= 0) return;
    const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (bubbles.length > 0) drawGroupBubbles(ctx, bubbles, rect);
    ctx.lineCap = 'butt';
    drawEdgeSegments(ctx, segments, rect, color, widthCap);
    if (highlightedSegment && highlightColor) {
      ctx.lineCap = 'round';
      drawHighlightedEdge(ctx, highlightedSegment, highlightColor);
    }
    if (arrowSegments.length > 0) {
      drawEdgeArrows(ctx as unknown as ArrowCanvasContext, arrowSegments, rect, color);
    }
    if (edgeLabels.length > 0 && labelColors) {
      drawEdgeLabels(ctx, edgeLabels, rect, labelColors, zoom);
    }
  });
  return (
    <canvas
      ref={ref}
      aria-hidden
      style={{ position: 'absolute', left: 0, top: 0, width, height, pointerEvents: 'none' }}
    />
  );
}
