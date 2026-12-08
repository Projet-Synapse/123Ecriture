// ✒️ 123ECRITURE — lib/graph/graphHit.ts — quel nœud sous le doigt / le curseur ?
//////////////////////////////////////////////////////////////////////////////
//
// Test de proximité en coordonnées d'écran, utilisé par les gestes de la vue
// graphique qui visent un NŒUD (menu du nœud : clic droit sur PC, appui long
// sur mobile ; double-clic). Fait à la main plutôt que par les évènements des
// éléments SVG : react-native-svg ne propose pas partout les mêmes gestes
// (clic droit, appui long) sur web et sur natif.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN), testé dans graphHit.test.ts.
//   • Une zone de tolérance (`slop`) s'ajoute au rayon : un nœud de 4 px reste
//     touchable au doigt.
//   • Plusieurs nœuds touchés : le plus PROCHE gagne ; à égalité, le dernier
//     de la liste (dessiné au-dessus).
//
//////////////////////////////////////////////////////////////////////////////

export type HitNode = { id: string; x: number; y: number; r: number };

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
