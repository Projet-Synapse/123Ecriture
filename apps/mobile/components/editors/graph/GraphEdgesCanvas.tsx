import { useLayoutEffect, useRef } from 'react';

import { drawEdgeSegments, type EdgeSegment, type ScreenRect } from '../../../lib/graph/graphRender';
import { drawGroupBubbles, type ScreenGroupBubble } from '../../../lib/graph/groupBubbles';

// ✒️ 123ECRITURE — components/editors/graph/GraphEdgesCanvas.tsx — arêtes du graphe sur canvas (web / Electron)
//////////////////////////////////////////////////////////////////////////////
//
// Calque <canvas> 2D posé SOUS le <Svg> des nœuds : les arêtes y sont
// tracées à chaque rendu (une image de la simulation, un zoom…) par
// drawEdgeSegments (lib/graph/graphRender.ts, où est notée la mesure qui a
// motivé ce calque : le <Path> SVG de milliers de segments saturait la
// rastérisation et figeait l'interface pendant le placement).
//
// Invariants :
//   • WEB SEULEMENT (élément DOM) : GraphView ne le monte que si
//     Platform.OS === 'web' ; Android garde le <Path> SVG.
//   • Aucun évènement : pointerEvents none, les gestes restent ceux du
//     cadre du graphe (même test de clic sur les nœuds qu'avant).
//   • Netteté : taille interne × devicePixelRatio, coordonnées en px CSS.
//
//////////////////////////////////////////////////////////////////////////////

export function GraphEdgesCanvas({
  segments,
  bubbles = [],
  rect,
  width,
  height,
  color,
  widthCap,
}: {
  segments: readonly EdgeSegment[];
  bubbles?: readonly ScreenGroupBubble[];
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
  });
  return (
    <canvas
      ref={ref}
      aria-hidden
      style={{ position: 'absolute', left: 0, top: 0, width, height, pointerEvents: 'none' }}
    />
  );
}
