import { Circle, Polygon } from 'react-native-svg';

import { shapeVertices, verticesToPoints, type NodeShape } from '../../../lib/graph/graphShapes';

// ✒️ 123ECRITURE — components/editors/graph/GraphNodeShape.tsx — dessin d'un nœud
//////////////////////////////////////////////////////////////////////////////
//
// Un nœud du graphe : cercle ou polygone (voir lib/graph/graphShapes.ts), de
// rayon `r` centré en (cx, cy).
//
//////////////////////////////////////////////////////////////////////////////

export function GraphNodeShape({
  shape,
  cx,
  cy,
  r,
  fill,
  opacity = 1,
  stroke,
  strokeWidth,
}: {
  shape: NodeShape;
  cx: number;
  cy: number;
  r: number;
  fill: string;
  opacity?: number;
  // Contour (nœud mis en évidence, lib/graph/graphHighlight.ts).
  stroke?: string;
  strokeWidth?: number;
}) {
  const vertices = shapeVertices(shape, cx, cy, r);
  if (!vertices) return <Circle cx={cx} cy={cy} r={r} fill={fill} opacity={opacity} stroke={stroke} strokeWidth={stroke ? strokeWidth : undefined} />;
  return <Polygon points={verticesToPoints(vertices)} fill={fill} opacity={opacity} stroke={stroke} strokeWidth={stroke ? strokeWidth : undefined} />;
}
