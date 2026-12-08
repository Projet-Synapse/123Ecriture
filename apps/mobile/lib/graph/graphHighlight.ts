// ✒️ 123ECRITURE — lib/graph/graphHighlight.ts — mise en évidence de nœuds
//////////////////////////////////////////////////////////////////////////////
//
// Apparence d'un nœud MIS EN ÉVIDENCE dans la vue graphique. La note ACTIVE
// (la dernière ouverte dans l'éditeur, `vault.getLastOpened()`) est
// agrandie, remplie de la couleur d'accent, cerclée de la couleur du texte,
// et son nom est toujours affiché, en gras.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN), testé dans graphHighlight.test.ts.
//   • Sans mise en évidence, l'apparence de base est rendue telle quelle
//     (même objet de valeurs) : aucun changement pour les autres nœuds.
//
//////////////////////////////////////////////////////////////////////////////

export type NodeLook = {
  r: number;
  fill: string;
  stroke?: string;
  strokeWidth?: number;
  // Nom toujours affiché (quel que soit le zoom), en gras ou non.
  forceLabel: boolean;
  bold: boolean;
};

export const ACTIVE_RADIUS_FACTOR = 1.5;
export const MIN_ACTIVE_RADIUS = 8;
export const ACTIVE_STROKE_WIDTH = 2.5;

export type HighlightColors = { accent: string; text: string };

export function baseLook(r: number, fill: string): NodeLook {
  return { r, fill, forceLabel: false, bold: false };
}

export function activeLook(base: NodeLook, colors: HighlightColors): NodeLook {
  return {
    r: Math.max(base.r * ACTIVE_RADIUS_FACTOR, MIN_ACTIVE_RADIUS),
    fill: colors.accent,
    stroke: colors.text,
    strokeWidth: ACTIVE_STROKE_WIDTH,
    forceLabel: true,
    bold: true,
  };
}

// Apparence finale d'un nœud selon qu'il est la note active ou non.
export function nodeLook(
  id: string,
  base: NodeLook,
  state: { activePath: string | null; highlightActive: boolean },
  colors: HighlightColors,
): NodeLook {
  if (state.highlightActive && state.activePath === id) return activeLook(base, colors);
  return base;
}
