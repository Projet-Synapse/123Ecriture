// ✒️ 123ECRITURE — lib/explorer/clipboard.ts — logique pure du Couper / Coller de l'explorateur
//////////////////////////////////////////////////////////////////////////////
//
// Fonctions PURES du presse-papiers de coupe (Couper / Coller) dans
// l'explorateur de fichiers — séparées de React et du DOM pour rester
// déterministes, rapides et testables sous vitest sans React Native.
//
// Règles métier :
//   • Couper :
//     - Si l'élément cliqué fait partie d'une sélection multiple (≥ 2 items),
//       toute la sélection est coupée ; sinon uniquement l'élément cliqué.
//     - Les doublons et les descendants d'un dossier déjà coupé sont retirés
//       pour éviter tout déplacement redondant ou conflictuel.
//   • Coller :
//     - Cible = dossier cliqué (si dossier), dossier parent (si fichier), ou
//       racine '' (si clic dans le vide).
//     - Garde-fous stricts : refuse de coller un dossier dans lui-même ou l'un
//       de ses descendants, et évite tout déplacement no-op dans le même
//       dossier parent.
//   • Raccourcis clavier (Ctrl/Cmd+X, Ctrl/Cmd+V) :
//     - Jamais interceptés quand le focus est dans un champ éditable ou
//       l'éditeur de note (CodeMirror, <input>, <textarea>, contenteditable).
//     - Actifs uniquement quand le focus se trouve dans le conteneur de
//       l'explorateur.
//
//////////////////////////////////////////////////////////////////////////////

import { isPathAffected } from '../notes/openTabs';
import { getParentRelPath } from '../notes/vaultTree';

export type ExplorerClipboard = {
  mode: 'cut';
  /** Chemins relatifs uniques et sans descendants redondants. */
  relPaths: string[];
};

export type PasteInvalidReason =
  | 'empty'
  | 'missing'
  | 'self-or-descendant'
  | 'same-parent';

export type PasteEvaluation = {
  canPaste: boolean;
  /** Dossier cible résolu ('' pour la racine du coffre). */
  destinationRelPath: string;
  /** Chemins effectivement déplaçables vers la destination. */
  movableRelPaths: string[];
  /** Motif d'invalidité lorsque canPaste === false. */
  reason?: PasteInvalidReason;
};

/**
 * Normalise la liste des chemins à couper :
 * - si clickedRelPath appartient à une sélection multiple (≥ 2 éléments),
 *   coupe toute la sélection ; sinon uniquement clickedRelPath ;
 * - déduplique et retire tout descendant dont un dossier ancêtre est déjà
 *   coupé (un dossier déplacé emporte déjà tous ses enfants).
 */
export function resolveCutSelection(
  clickedRelPath: string,
  selectedRelPaths?: ReadonlySet<string> | null,
): string[] {
  const raw =
    selectedRelPaths && selectedRelPaths.size >= 2 && selectedRelPaths.has(clickedRelPath)
      ? Array.from(selectedRelPaths)
      : [clickedRelPath];

  const unique = Array.from(new Set(raw.filter((p) => p.length > 0)));
  // Trier du plus court au plus long garantit que les dossiers ancêtres
  // arrivent avant leurs descendants.
  unique.sort((a, b) => a.length - b.length || a.localeCompare(b));

  const pruned: string[] = [];
  for (const candidate of unique) {
    const coveredByAncestor = pruned.some(
      (ancestor) => candidate !== ancestor && isPathAffected(candidate, ancestor),
    );
    if (!coveredByAncestor) {
      pruned.push(candidate);
    }
  }
  return pruned;
}

/**
 * Crée un presse-papiers de coupe pour l'élément cliqué (ou sa sélection).
 */
export function createCutClipboard(
  clickedRelPath: string,
  selectedRelPaths?: ReadonlySet<string> | null,
): ExplorerClipboard | null {
  const relPaths = resolveCutSelection(clickedRelPath, selectedRelPaths);
  if (relPaths.length === 0) return null;
  return { mode: 'cut', relPaths };
}

/**
 * Indique si relPath doit apparaître atténué dans l'explorateur :
 * soit coupé directement, soit descendant d'un dossier coupé.
 */
export function isPathCut(
  relPath: string,
  clipboard: ExplorerClipboard | null | undefined,
): boolean {
  if (!clipboard || clipboard.relPaths.length === 0) return false;
  return clipboard.relPaths.some((cutPath) => isPathAffected(relPath, cutPath));
}

/**
 * Résout le dossier de destination d'un collage :
 * - dossier cliqué → ce dossier (node.relPath)
 * - fichier cliqué → son dossier parent (ou '' à la racine)
 * - fond / zone vide (null) → racine du coffre ('')
 */
export function resolvePasteDestination(targetNode: VaultTreeNode | null | undefined): string {
  if (!targetNode) return '';
  if (targetNode.type === 'folder') return targetNode.relPath;
  return getParentRelPath(targetNode.relPath) ?? '';
}

/**
 * Évalue si un collage est autorisé vers targetNode et renvoie la liste
 * exacte des chemins déplaçables ainsi que le motif éventuel de refus.
 */
export function evaluatePaste(
  clipboard: ExplorerClipboard | null | undefined,
  targetNode: VaultTreeNode | null | undefined,
  nodeMap: ReadonlyMap<string, VaultTreeNode>,
): PasteEvaluation {
  const destinationRelPath = resolvePasteDestination(targetNode);
  if (!clipboard || clipboard.relPaths.length === 0) {
    return { canPaste: false, destinationRelPath, movableRelPaths: [], reason: 'empty' };
  }

  const existing = clipboard.relPaths.filter((p) => nodeMap.has(p));
  if (existing.length === 0) {
    return { canPaste: false, destinationRelPath, movableRelPaths: [], reason: 'missing' };
  }

  const movableRelPaths: string[] = [];
  let sawSelfOrDescendant = false;
  let sawSameParent = false;

  for (const cutPath of existing) {
    if (destinationRelPath !== '' && isPathAffected(destinationRelPath, cutPath)) {
      sawSelfOrDescendant = true;
      continue;
    }
    if ((getParentRelPath(cutPath) ?? '') === destinationRelPath) {
      sawSameParent = true;
      continue;
    }
    movableRelPaths.push(cutPath);
  }

  if (movableRelPaths.length === 0) {
    return {
      canPaste: false,
      destinationRelPath,
      movableRelPaths: [],
      reason: sawSelfOrDescendant ? 'self-or-descendant' : sawSameParent ? 'same-parent' : 'missing',
    };
  }

  return {
    canPaste: true,
    destinationRelPath,
    movableRelPaths,
  };
}

/**
 * Formate le libellé du bouton « Coller » dans le menu contextuel, ou null
 * si le collage n'est pas autorisé.
 */
export function formatPasteMenuLabel(
  evaluation: PasteEvaluation,
  nodeMap: ReadonlyMap<string, VaultTreeNode>,
): string | null {
  if (!evaluation.canPaste || evaluation.movableRelPaths.length === 0) return null;
  const suffix = evaluation.destinationRelPath === '' ? ' à la racine' : '';
  if (evaluation.movableRelPaths.length === 1) {
    const onlyPath = evaluation.movableRelPaths[0];
    const node = nodeMap.get(onlyPath);
    const displayName = node?.name ?? onlyPath.split('/').pop() ?? onlyPath;
    return `Coller « ${displayName} »${suffix}`;
  }
  return `Coller ${evaluation.movableRelPaths.length} éléments${suffix}`;
}

/**
 * Nettoie le presse-papiers après la suppression d'un fichier ou d'un dossier
 * (retire aussi les éléments qui se trouvaient dans le dossier supprimé).
 */
export function pruneClipboardAfterDelete(
  clipboard: ExplorerClipboard | null | undefined,
  deletedRelPath: string,
): ExplorerClipboard | null {
  if (!clipboard || clipboard.relPaths.length === 0) return null;
  const remaining = clipboard.relPaths.filter((p) => !isPathAffected(p, deletedRelPath));
  if (remaining.length === clipboard.relPaths.length) return clipboard;
  if (remaining.length === 0) return null;
  return { mode: 'cut', relPaths: remaining };
}

/**
 * Synchronise le presse-papiers avec l'arbre courant : retire tout chemin qui
 * n'existe plus (renommé, déplacé ou supprimé ailleurs). Conserve la même
 * référence d'objet si rien n'a changé (évite tout setState inutile).
 */
export function pruneClipboardAgainstTree(
  clipboard: ExplorerClipboard | null | undefined,
  nodeMap: ReadonlyMap<string, VaultTreeNode>,
): ExplorerClipboard | null {
  if (!clipboard || clipboard.relPaths.length === 0) return null;
  const remaining = clipboard.relPaths.filter((p) => nodeMap.has(p));
  if (remaining.length === clipboard.relPaths.length) return clipboard;
  if (remaining.length === 0) return null;
  return { mode: 'cut', relPaths: remaining };
}

export type FocusableElementLike = {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
};

export type ContainerLike<T = FocusableElementLike> = {
  contains: (node: T) => boolean;
};

/**
 * Détermine si un élément DOM est un champ de saisie ou un éditeur de texte
 * (input, textarea, select, contenteditable, CodeMirror).
 */
export function isEditableTarget(target: FocusableElementLike | null | undefined): boolean {
  if (!target) return false;
  const tag = (target.tagName ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  if (typeof target.closest === 'function') {
    if (target.closest('[contenteditable="true"], [contenteditable=""], .cm-editor')) {
      return true;
    }
  }
  return false;
}

/**
 * Autorise les raccourcis clavier explorateur (Ctrl/Cmd+X, Ctrl/Cmd+V)
 * UNIQUEMENT lorsque le focus actif est dans le conteneur de l'explorateur et
 * jamais dans un champ de saisie (ex. renommage inline) ni dans l'éditeur.
 */
export function canHandleExplorerClipboardShortcut<T extends FocusableElementLike>(
  activeElement: T | null | undefined,
  explorerContainer: ContainerLike<T> | null | undefined,
): boolean {
  if (!activeElement || !explorerContainer) return false;
  if (isEditableTarget(activeElement)) return false;
  return explorerContainer.contains(activeElement);
}
