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
}: {
  shape: NodeShape;
  cx: number;
  cy: number;
  r: number;
  fill: string;
}) {
  const vertices = shapeVertices(shape, cx, cy, r);
  if (!vertices) return <Circle cx={cx} cy={cy} r={r} fill={fill} />;
  return <Polygon points={verticesToPoints(vertices)} fill={fill} />;
}
