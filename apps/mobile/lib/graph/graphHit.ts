// ✒️ 123ECRITURE — lib/graph/graphHit.ts — quel nœud ou fil de liaison se trouve sous le doigt / curseur ?
//////////////////////////////////////////////////////////////////////////////
//
// Test de proximité en coordonnées d'écran, utilisé par les gestes de la vue
// graphique qui visent un NŒUD (menu du nœud : clic droit sur PC, appui long
// sur mobile ; double-clic) ou un FIL DE LIAISON (survol, sélection et
// nommage des liens entre notes). Fait à la main plutôt que par les
// évènements des éléments SVG : react-native-svg ne propose pas partout les
// mêmes gestes (clic droit, appui long) sur web et sur natif, et les liens
// web sont dessinés sur <canvas>.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN), testé dans graphHit.test.ts.
//   • Une zone de tolérance (`slop`) s'ajoute au rayon : un nœud de 4 px reste
//     touchable au doigt.
//   • Plusieurs nœuds touchés : le plus PROCHE gagne ; à égalité, le dernier
//     de la liste (dessiné au-dessus).
//   • Priorité absolue aux nœuds : si le pointeur est sur un nœud (ou dans
//     sa zone d'exclusion aux extrémités d'un fil), `hitTestEdges` renvoie
//     `null` pour ne jamais gêner la sélection ou le glissement d'un nœud.
//
//////////////////////////////////////////////////////////////////////////////

export type HitNode = { id: string; x: number; y: number; r: number };

export type HitEdge = {
  key: string;
  source: string;
  target: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  r1?: number;
  r2?: number;
};

export function hitTestNodes(nodes: readonly HitNode[], point: { x: number; y: number }, slop = 8): string | null {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const node of nodes) {
    const distance = Math.hypot(node.x - point.x, node.y - point.y);
    if (distance <= node.r + slop && distance <= bestDistance) {
      best = node.id;
      bestDistance = distance;
    }
  }
  return best;
}

// Distance euclidienne d'un point (px, py) à un segment [(x1, y1), (x2, y2)],
// avec projection orthogonale bornée t ∈ [0, 1].
export function pointToSegmentDistance(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): { distance: number; t: number; projX: number; projY: number } {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    return { distance: Math.hypot(px - x1, py - y1), t: 0, projX: x1, projY: y1 };
  }
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return { distance: Math.hypot(px - projX, py - projY), t, projX, projY };
}

export const EDGE_HIT_THRESHOLD_WEB = 9;
export const EDGE_HIT_THRESHOLD_TOUCH = 14;

// Sélection du fil de liaison le plus proche sous `point`, en donnant
// TOUJOURS priorité aux nœuds (et en excluant un rayon de sécurité autour
// des extrémités du fil).
export function hitTestEdges(
  edges: readonly HitEdge[],
  point: { x: number; y: number },
  nodes: readonly HitNode[] = [],
  options?: { threshold?: number; nodeExclusionSlop?: number; endpointMargin?: number },
): HitEdge | null {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  const threshold = options?.threshold ?? EDGE_HIT_THRESHOLD_WEB;
  const nodeExclusionSlop = options?.nodeExclusionSlop ?? 8;
  const endpointMargin = options?.endpointMargin ?? 6;

  // Priorité aux nœuds : si le pointeur est sur un nœud, aucun lien n'est sélectionné.
  if (nodes.length > 0 && hitTestNodes(nodes, point, nodeExclusionSlop) !== null) return null;

  let best: HitEdge | null = null;
  let bestDistance = Infinity;
  for (const edge of edges) {
    // Rejet rapide par boîte englobante élargie.
    if (
      point.x < Math.min(edge.x1, edge.x2) - threshold ||
      point.x > Math.max(edge.x1, edge.x2) + threshold ||
      point.y < Math.min(edge.y1, edge.y2) - threshold ||
      point.y > Math.max(edge.y1, edge.y2) + threshold
    ) {
      continue;
    }
    // Exclusion autour des deux extrémités (nœuds source/cible).
    const r1 = (edge.r1 ?? 5) + endpointMargin;
    const r2 = (edge.r2 ?? 5) + endpointMargin;
    if (Math.hypot(point.x - edge.x1, point.y - edge.y1) <= r1) continue;
    if (Math.hypot(point.x - edge.x2, point.y - edge.y2) <= r2) continue;

    const { distance } = pointToSegmentDistance(point.x, point.y, edge.x1, edge.y1, edge.x2, edge.y2);
    if (distance <= threshold && distance < bestDistance) {
      best = edge;
      bestDistance = distance;
    }
  }
  return best;
}

// Position d'une fenêtre ouverte au point visé, bornée au cadre du graphe
// (jamais coupée sur un bord).
export const NODE_MENU_WIDTH = 230;

export function clampMenuPosition(
  point: { x: number; y: number },
  box: { w: number; h: number },
  size: { w: number; h: number } = { w: NODE_MENU_WIDTH, h: 190 },
): { left: number; top: number } {
  const left = Math.max(4, Math.min(point.x + 8, box.w - size.w - 4));
  const top = Math.max(4, Math.min(point.y + 8, box.h - size.h - 4));
  return { left, top };
}
