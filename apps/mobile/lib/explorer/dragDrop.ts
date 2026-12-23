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

import { resolveRenameName } from '../notes/renameTarget';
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
export const EXPLORER_ROW_HEIGHT = 32;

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

/**
 * Calcule le nouveau `relPath` d'un nœud déplacé dans `destinationFolderRelPath`
 * (ou à la racine si omis / vide).
 */
export function computeMovedRelPath(
  sourceRelPath: string,
  destinationFolderRelPath?: string,
): string {
  const baseName = sourceRelPath.slice(sourceRelPath.lastIndexOf('/') + 1);
  const dest = destinationFolderRelPath?.replace(/^\/+|\/+$/g, '') ?? '';
  return dest ? `${dest}/${baseName}` : baseName;
}

/**
 * Réécrit récursivement le `relPath` d'un nœud (et de tous ses descendants
 * s'il s'agit d'un dossier) à la suite d'un déplacement.
 */
export function rewriteNodePaths(node: VaultTreeNode, newRelPath: string): VaultTreeNode {
  if (node.type === 'note') {
    return { ...node, relPath: newRelPath };
  }
  const oldPrefix = `${node.relPath}/`;
  return {
    ...node,
    relPath: newRelPath,
    children: node.children.map((child) => {
      const childNewPath = child.relPath.startsWith(oldPrefix)
        ? `${newRelPath}${child.relPath.slice(node.relPath.length)}`
        : `${newRelPath}/${child.relPath.slice(child.relPath.lastIndexOf('/') + 1)}`;
      return rewriteNodePaths(child, childNewPath);
    }),
  };
}

function normalizePathKey(relPath: string): string {
  return relPath.normalize('NFC').toLowerCase();
}

function insertNodeIntoList(
  list: readonly VaultTreeNode[],
  node: VaultTreeNode,
): VaultTreeNode[] {
  const isFolder = node.type === 'folder';
  const result = [...list];
  let insertAt = result.length;
  for (let i = 0; i < result.length; i++) {
    const item = result[i];
    if (isFolder && item.type !== 'folder') {
      insertAt = i;
      break;
    }
    if (item.type === node.type && node.name.localeCompare(item.name, undefined, { sensitivity: 'base' }) < 0) {
      insertAt = i;
      break;
    }
  }
  result.splice(insertAt, 0, node);
  return result;
}

function removeNodeByPath(
  nodes: readonly VaultTreeNode[],
  targetRelPath: string,
): { nodes: VaultTreeNode[]; removed: VaultTreeNode | null } {
  let removed: VaultTreeNode | null = null;
  const next: VaultTreeNode[] = [];
  for (const node of nodes) {
    if (node.relPath === targetRelPath) {
      removed = node;
      continue;
    }
    if (node.type === 'folder' && !removed && targetRelPath.startsWith(`${node.relPath}/`)) {
      const sub = removeNodeByPath(node.children, targetRelPath);
      if (sub.removed) {
        removed = sub.removed;
        next.push({ ...node, children: sub.nodes });
        continue;
      }
    }
    next.push(node);
  }
  return { nodes: next, removed };
}

function insertNodeAtFolder(
  nodes: readonly VaultTreeNode[],
  destinationFolderRelPath: string,
  nodeToInsert: VaultTreeNode,
): { nodes: VaultTreeNode[]; inserted: boolean } {
  if (destinationFolderRelPath === '') {
    return { nodes: insertNodeIntoList(nodes, nodeToInsert), inserted: true };
  }
  let inserted = false;
  const next = nodes.map((node) => {
    if (inserted || node.type !== 'folder') return node;
    if (node.relPath === destinationFolderRelPath) {
      inserted = true;
      return { ...node, children: insertNodeIntoList(node.children, nodeToInsert) };
    }
    if (destinationFolderRelPath.startsWith(`${node.relPath}/`)) {
      const sub = insertNodeAtFolder(node.children, destinationFolderRelPath, nodeToInsert);
      if (sub.inserted) {
        inserted = true;
        return { ...node, children: sub.nodes };
      }
    }
    return node;
  });
  return { nodes: next, inserted };
}

function findFolderChildren(
  nodes: readonly VaultTreeNode[],
  folderRelPath: string,
): readonly VaultTreeNode[] | null {
  if (folderRelPath === '') return nodes;
  for (const node of nodes) {
    if (node.type !== 'folder') continue;
    if (node.relPath === folderRelPath) return node.children;
    if (folderRelPath.startsWith(`${node.relPath}/`)) {
      return findFolderChildren(node.children, folderRelPath);
    }
  }
  return null;
}

export type OptimisticMoveResult = {
  tree: VaultTreeNode[];
  movedRelPath: string;
};

/**
 * Transformation pure et déterministe de l'arbre pour un déplacement optimiste
 * immédiat (fichier ou dossier, vers un dossier cible ou la racine).
 * Retourne `null` si le déplacement est invalide, sans effet (même parent) ou
 * présente une collision de nom à destination (laissé à `vault.move` pour le
 * renommage automatique " 2"/" 3").
 */
export function applyOptimisticMove(
  tree: readonly VaultTreeNode[],
  sourceRelPath: string,
  destinationFolderRelPath?: string,
): OptimisticMoveResult | null {
  if (!sourceRelPath) return null;
  const dest = destinationFolderRelPath?.replace(/^\/+|\/+$/g, '') ?? '';
  const currentParent = getParentRelPath(sourceRelPath) ?? '';

  // Déjà dans le dossier cible → no-op.
  if (currentParent === dest) return null;

  // Impossible de déplacer un dossier dans lui-même ou l'un de ses descendants.
  if (dest !== '' && isPathAffected(dest, sourceRelPath)) return null;

  // La destination doit exister en tant que dossier (ou être la racine '').
  const destChildren = findFolderChildren(tree, dest);
  if (!destChildren) return null;

  const movedRelPath = computeMovedRelPath(sourceRelPath, dest);
  const movedKey = normalizePathKey(movedRelPath);

  // Collision de nom à destination : on laisse vault.move résoudre le nom
  // disponible (" 2", " 3", …) afin d'éviter un doublon de clé React.
  if (destChildren.some((child) => normalizePathKey(child.relPath) === movedKey)) {
    return null;
  }

  const { nodes: withoutSource, removed } = removeNodeByPath(tree, sourceRelPath);
  if (!removed) return null;

  const rewritten = rewriteNodePaths(removed, movedRelPath);
  const { nodes: withMoved, inserted } = insertNodeAtFolder(withoutSource, dest, rewritten);
  if (!inserted) return null;

  return { tree: withMoved, movedRelPath };
}

/**
 * Transformation pure et déterministe de l'arbre pour un réordonnancement
 * optimiste immédiat des enfants d'un dossier (ou de la racine si
 * `parentRelPath` est omis / vide).
 * Retourne `null` si le dossier cible n'existe pas ou si l'ordre est inchangé.
 */
export function applyOptimisticReorder(
  tree: readonly VaultTreeNode[],
  parentRelPath: string | undefined,
  orderedNames: readonly string[],
): VaultTreeNode[] | null {
  const parent = parentRelPath?.replace(/^\/+|\/+$/g, '') ?? '';

  const reorderChildren = (children: readonly VaultTreeNode[]): VaultTreeNode[] | null => {
    const orderMap = new Map<string, number>();
    orderedNames.forEach((name, idx) => {
      if (!orderMap.has(name)) orderMap.set(name, idx);
    });
    const indexed = children.map((node, originalIndex) => ({
      node,
      rank: orderMap.get(node.name) ?? orderedNames.length + originalIndex,
      originalIndex,
    }));
    indexed.sort((a, b) => a.rank - b.rank || a.originalIndex - b.originalIndex);
    const changed = indexed.some((entry, idx) => entry.originalIndex !== idx);
    if (!changed) return null;
    return indexed.map((entry) => entry.node);
  };

  if (parent === '') {
    return reorderChildren(tree);
  }

  let updated = false;
  const visit = (nodes: readonly VaultTreeNode[]): VaultTreeNode[] =>
    nodes.map((node) => {
      if (updated || node.type !== 'folder') return node;
      if (node.relPath === parent) {
        const nextChildren = reorderChildren(node.children);
        if (!nextChildren) return node;
        updated = true;
        return { ...node, children: nextChildren };
      }
      if (parent.startsWith(`${node.relPath}/`)) {
        const nextChildren = visit(node.children);
        if (updated) return { ...node, children: nextChildren };
      }
      return node;
    });

  const nextTree = visit(tree);
  return updated ? nextTree : null;
}

export type ExplorerRowCursor = 'pointer' | 'grabbing';

/**
 * Curseur d'une ligne de l'explorateur :
 *   • Au repos / simple survol / sélection : `pointer` (jamais `grab`).
 *   • Pendant un déplacement réel (`dragstart` → `drop`/`dragend`) : `grabbing`.
 */
export function resolveExplorerRowCursor(params: {
  isDraggingRow: boolean;
  isTreeDragging: boolean;
}): ExplorerRowCursor {
  return params.isDraggingRow || params.isTreeDragging ? 'grabbing' : 'pointer';
}

export type SiblingDropSlot = {
  /** Index d'interstice dans `siblings` (de `0` avant le 1er élément à `siblings.length` après le dernier). */
  index: number;
  /** Cible d'insertion canonique (`above` ou `below`) associée à cet interstice. */
  insertion: DragInsertion;
};

/**
 * Détermine quel interstice visuel ouvrir entre deux éléments frères pendant
 * un glissement fluide. Retourne `null` si l'insertion cible un autre dossier,
 * un dépôt `inside` (dans un dossier), ou un emplacement no-op adjacent à
 * l'élément déjà glissé.
 */
export function resolveSiblingDropSlot(params: {
  siblings: readonly VaultTreeNode[];
  draggingRelPath: string | null | undefined;
  dragOverInsertion: DragInsertion | null | undefined;
}): SiblingDropSlot | null {
  const { siblings, draggingRelPath, dragOverInsertion } = params;
  if (!draggingRelPath || !dragOverInsertion || dragOverInsertion.edge === 'inside') {
    return null;
  }

  const targetIndex = siblings.findIndex((node) => node.relPath === dragOverInsertion.relPath);
  if (targetIndex === -1) return null;

  const slotIndex = dragOverInsertion.edge === 'above' ? targetIndex : targetIndex + 1;
  const draggedIndex = siblings.findIndex((node) => node.relPath === draggingRelPath);
  if (draggedIndex !== -1 && (slotIndex === draggedIndex || slotIndex === draggedIndex + 1)) {
    return null;
  }

  return {
    index: slotIndex,
    insertion: dragOverInsertion,
  };
}

/**
 * Hauteur en pixels de l'interstice animé entre deux lignes voisines.
 */
export function computeSiblingSlotGapPx(isActiveSlot: boolean, rowHeight = EXPLORER_ROW_HEIGHT): number {
  if (!isActiveSlot || rowHeight <= 0) return 0;
  return rowHeight;
}

export type OptimisticRenameResult = {
  tree: VaultTreeNode[];
  renamedRelPath: string;
  renamedName: string;
};

/**
 * Transformation pure et déterministe de l'arbre pour un renommage optimiste
 * immédiat (fichier ou dossier, sans changer de dossier parent).
 * Retourne `null` si le nom est invalide, identique, change de format de façon
 * refusée ou entre en collision avec un frère (laissé à `vault.rename` pour
 * le message d'erreur habituel).
 */
export function applyOptimisticRename(
  tree: readonly VaultTreeNode[],
  sourceRelPath: string,
  rawNewName: string,
): OptimisticRenameResult | null {
  if (!sourceRelPath) return null;
  const parent = getParentRelPath(sourceRelPath) ?? '';
  const siblings = findFolderChildren(tree, parent);
  if (!siblings) return null;
  const currentNode = siblings.find((child) => child.relPath === sourceRelPath);
  if (!currentNode) return null;

  const isFolder = currentNode.type === 'folder';
  const currentFileName = sourceRelPath.slice(sourceRelPath.lastIndexOf('/') + 1);
  let resolution;
  try {
    resolution = resolveRenameName(currentFileName, rawNewName, { isDirectory: isFolder });
  } catch {
    return null;
  }

  const renamedRelPath = parent ? `${parent}/${resolution.finalName}` : resolution.finalName;
  if (renamedRelPath === sourceRelPath) return null;

  const renamedKey = normalizePathKey(renamedRelPath);
  if (
    siblings.some(
      (child) => child.relPath !== sourceRelPath && normalizePathKey(child.relPath) === renamedKey,
    )
  ) {
    return null;
  }

  const { nodes: withoutSource, removed } = removeNodeByPath(tree, sourceRelPath);
  if (!removed) return null;

  const renamedNode = rewriteNodePaths(
    { ...removed, name: resolution.displayName },
    renamedRelPath,
  );
  const { nodes: withRenamed, inserted } = insertNodeAtFolder(withoutSource, parent, renamedNode);
  if (!inserted) return null;

  return {
    tree: withRenamed,
    renamedRelPath,
    renamedName: resolution.displayName,
  };
}
