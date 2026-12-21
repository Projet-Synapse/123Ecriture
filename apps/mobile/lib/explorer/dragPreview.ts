// ✒️ 123ECRITURE — lib/explorer/dragPreview.ts — logique pure de l'aperçu de glissement
//////////////////////////////////////////////////////////////////////////////
//
// Helpers purs pour la pilule flottante qui suit le curseur pendant le
// glisser-déposer de l'explorateur (calcul de position bornée dans la fenêtre,
// libellé de l'élément glissé et indication du dossier cible).
//
//////////////////////////////////////////////////////////////////////////////

import type { DragInsertion } from './dragDrop';

export const DRAG_PREVIEW_OFFSET_X = 14;
export const DRAG_PREVIEW_OFFSET_Y = 12;
export const DRAG_PREVIEW_MARGIN_PX = 8;

export type DragPreviewPositionParams = {
  clientX: number;
  clientY: number;
  viewportWidth: number;
  viewportHeight: number;
  previewWidth: number;
  previewHeight: number;
};

/**
 * Calcule la position (x, y) de la pilule flottante décalée du curseur et
 * maintenue dans les limites visibles de la fenêtre.
 */
export function computeDragPreviewPosition({
  clientX,
  clientY,
  viewportWidth,
  viewportHeight,
  previewWidth,
  previewHeight,
}: DragPreviewPositionParams): { x: number; y: number } {
  const maxX = Math.max(DRAG_PREVIEW_MARGIN_PX, viewportWidth - previewWidth - DRAG_PREVIEW_MARGIN_PX);
  const maxY = Math.max(DRAG_PREVIEW_MARGIN_PX, viewportHeight - previewHeight - DRAG_PREVIEW_MARGIN_PX);
  const rawX = clientX + DRAG_PREVIEW_OFFSET_X;
  const rawY = clientY + DRAG_PREVIEW_OFFSET_Y;
  return {
    x: Math.round(Math.min(Math.max(DRAG_PREVIEW_MARGIN_PX, rawX), maxX)),
    y: Math.round(Math.min(Math.max(DRAG_PREVIEW_MARGIN_PX, rawY), maxY)),
  };
}

/**
 * Retourne le nom du dossier cible à afficher dans la pilule lorsque l'on
 * survole une cible d'insertion 'inside' (ou 'Racine' pour la racine), et
 * null sinon (réordonnancement above/below ou hors cible).
 */
export function formatDragPreviewTarget(
  insertion: DragInsertion | null | undefined,
  nodeMap: ReadonlyMap<string, VaultTreeNode>,
): string | null {
  if (!insertion || insertion.edge !== 'inside') return null;
  if (insertion.relPath === '') return 'Racine';
  const target = nodeMap.get(insertion.relPath);
  return target ? target.name : null;
}

export type DragPreviewLabel = {
  name: string;
  extension: string;
  isFolder: boolean;
};

/**
 * Extrait le nom affichable et l'extension éventuelle d'un nœud pour la pilule.
 */
export function formatDragPreviewLabel(node: VaultTreeNode): DragPreviewLabel {
  if (node.type === 'folder') {
    return { name: node.name, extension: '', isFolder: true };
  }
  const filename = node.relPath.split('/').pop() ?? '';
  const dot = filename.lastIndexOf('.');
  const extension = dot > 0 ? filename.slice(dot) : '';
  return { name: node.name, extension, isFolder: false };
}
