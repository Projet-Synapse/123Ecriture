// ✒️ 123ECRITURE — lib/explorer/dragDrop.ts — logique pure du glisser-déposer de l'explorateur
//////////////////////////////////////////////////////////////////////////////
//
// Fonctions PURES du glisser-déposer de l'arborescence (NotesScreen +
// VaultTreeView) — séparées des composants React et du DOM pour rester
// rapides (index O(1) des nœuds, zéro allocation inutile) et testables sous
// vitest sans React Native.
//
// Règles métier :
//   • Index O(1) : buildNodeMap(tree) évite tout parcours complet de l'arbre
//     à chaque événement dragover (~50 ms).
//   • Dossier survolé :
//     - non-frère du nœud glissé → 100 % de la ligne cible 'inside' (déplacer
//       dans ce dossier), au lieu de refuser les tiers haut/bas.
//     - frère du nœud glissé → large zone centrale (25 %..75 %) en 'inside',
//       < 25 % en 'above', > 75 % en 'below' pour le réordonnancement.
//   • Fichier survolé :
//     - frère du nœud glissé → 'above' / 'below' (réordonnancement classique).
//     - d'un autre dossier → résolu vers son dossier parent en 'inside' (ou la
//       racine '' si le fichier survolé est à la racine et le nœud glissé dans
//       un sous-dossier).
//   • Garde-fous : interdit de déposer un dossier dans lui-même ou l'un de ses
//     descendants (isPathAffected), et évite un dépôt no-op dans le même
//     dossier parent sans réordonnancement.
//   • Auto-dépli & auto-scroll : constantes et calcul de delta par frame
//     proportionnel à la proximité des bords (zone de 40 px).
//
//////////////////////////////////////////////////////////////////////////////

import { isPathAffected } from '../notes/openTabs';
import { getParentRelPath } from '../notes/vaultTree';

export type DragInsertionEdge = 'above' | 'below' | 'inside';

export type DragInsertion = {
  /**
   * `relPath` de la ligne ciblée dans VaultTreeView, ou `''` lorsque
   * `edge === 'inside'` vise la racine du coffre.
   */
  relPath: string;
  edge: DragInsertionEdge;
};

export const SIBLING_FOLDER_TOP_RATIO = 0.25;
export const SIBLING_FOLDER_BOTTOM_RATIO = 0.75;
export const AUTO_EXPAND_DELAY_MS = 600;
export const AUTO_SCROLL_EDGE_PX = 40;
export const AUTO_SCROLL_MAX_SPEED_PX = 12;

/**
 * Construit un index `relPath → VaultTreeNode` pour un accès O(1) pendant
 * les événements `dragover` et `drop`.
 */
export function buildNodeMap(nodes: readonly VaultTreeNode[]): Map<string, VaultTreeNode> {
  const map = new Map<string, VaultTreeNode>();
  const visit = (list: readonly VaultTreeNode[]) => {
    for (const node of list) {
      map.set(node.relPath, node);
      if (node.type === 'folder') {
        visit(node.children);
      }
    }
  };
  visit(nodes);
  return map;
}

/**
 * Comparaison structurelle de deux cibles d'insertion — évite tout
 * `setState` et tout re-rendu de l'arbre quand la cible n'a pas changé.
 */
export function isSameDragInsertion(
  a: DragInsertion | null | undefined,
  b: DragInsertion | null | undefined,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.relPath === b.relPath && a.edge === b.edge;
}

export type ResolveDragInsertionParams = {
  draggedRelPath: string;
  hoveredRelPath: string;
  /** Position verticale du pointeur relative au haut de la ligne survolée. */
  relativeY: number;
  /** Hauteur de la ligne survolée en pixels. */
  rowHeight: number;
  /** Index O(1) construit par `buildNodeMap(tree)`. */
  nodeMap: ReadonlyMap<string, VaultTreeNode>;
};

/**
 * Résout la cible d'insertion pour un `dragover` / `drop` sur une ligne
 * de l'explorateur.
 */
export function resolveDragInsertion({
  draggedRelPath,
  hoveredRelPath,
  relativeY,
  rowHeight,
  nodeMap,
}: ResolveDragInsertionParams): DragInsertion | null {
  if (!draggedRelPath || !hoveredRelPath || hoveredRelPath === draggedRelPath || rowHeight <= 0) {
    return null;
  }

  const hoveredNode = nodeMap.get(hoveredRelPath);
  if (!hoveredNode) return null;

  const draggedParent = getParentRelPath(draggedRelPath);
  const hoveredParent = getParentRelPath(hoveredRelPath);
  const areSiblings = draggedParent === hoveredParent;
  const ratio = relativeY / rowHeight;

  if (hoveredNode.type === 'folder') {
    const canDropInside =
      !isPathAffected(hoveredRelPath, draggedRelPath) && draggedParent !== hoveredRelPath;

    if (!areSiblings) {
      return canDropInside ? { relPath: hoveredRelPath, edge: 'inside' } : null;
    }

    if (ratio < SIBLING_FOLDER_TOP_RATIO) {
      return { relPath: hoveredRelPath, edge: 'above' };
    }
    if (ratio > SIBLING_FOLDER_BOTTOM_RATIO) {
      return { relPath: hoveredRelPath, edge: 'below' };
    }
    return canDropInside
      ? { relPath: hoveredRelPath, edge: 'inside' }
      : { relPath: hoveredRelPath, edge: ratio < 0.5 ? 'above' : 'below' };
  }

  // Fichier survolé
  if (areSiblings) {
    return { relPath: hoveredRelPath, edge: ratio < 0.5 ? 'above' : 'below' };
  }

  // Fichier d'un autre dossier → viser son dossier parent (ou la racine '')
  if (hoveredParent === undefined) {
    // Le fichier survolé est à la racine ; le glissé n'est pas à la racine (!areSiblings).
    return { relPath: '', edge: 'inside' };
  }

  if (isPathAffected(hoveredParent, draggedRelPath)) {
    return null;
  }

  const parentNode = nodeMap.get(hoveredParent);
  if (!parentNode || parentNode.type !== 'folder') {
    return null;
  }

  return { relPath: hoveredParent, edge: 'inside' };
}

export type AutoScrollDeltaParams = {
  clientY: number;
  containerTop: number;
  containerBottom: number;
  edgePx?: number;
  maxSpeedPx?: number;
};

/**
 * Calcule le décalage de scroll vertical (en pixels par frame) lorsque le
 * pointeur approche du bord haut ou bas du conteneur scrollable.
 * Retourne 0 dans la zone morte centrale, négatif vers le haut, positif vers le bas.
 */
export function computeAutoScrollDelta({
  clientY,
  containerTop,
  containerBottom,
  edgePx = AUTO_SCROLL_EDGE_PX,
  maxSpeedPx = AUTO_SCROLL_MAX_SPEED_PX,
}: AutoScrollDeltaParams): number {
  if (edgePx <= 0 || maxSpeedPx <= 0 || containerBottom <= containerTop) {
    return 0;
  }

  const distFromTop = clientY - containerTop;
  const distFromBottom = containerBottom - clientY;

  if (distFromTop < edgePx && distFromTop <= distFromBottom) {
    const clamped = Math.max(0, distFromTop);
    const intensity = (edgePx - clamped) / edgePx;
    return -Math.max(1, Math.round(intensity * maxSpeedPx));
  }

  if (distFromBottom < edgePx) {
    const clamped = Math.max(0, distFromBottom);
    const intensity = (edgePx - clamped) / edgePx;
    return Math.max(1, Math.round(intensity * maxSpeedPx));
  }

  return 0;
}
