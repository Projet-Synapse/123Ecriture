// ✒️ 123ECRITURE — lib/graph/graphHighlight.ts — mise en évidence de nœuds
//////////////////////////////////////////////////////////////////////////////
//
// Apparence d'un nœud MIS EN ÉVIDENCE dans la vue graphique. La note ACTIVE
// (la dernière ouverte dans l'éditeur, `vault.getLastOpened()`) est
// agrandie, remplie de la couleur d'accent, cerclée de la couleur du texte,
// et son nom est toujours affiché, en gras.
//
// Se reflètent aussi dans le graphe :
//   • les RÉSULTATS DE RECHERCHE (mode « surligner » de la recherche du
//     graphe) : légèrement agrandis, cerclés d'ambre, nom affiché ; les
//     autres nœuds sont estompés ;
//   • les NOTES OUVERTES (onglets de l'éditeur, vault.getOpenTabs) :
//     cerclées de la couleur d'accent, nom affiché.
// Priorité : note active > résultat de recherche > note ouverte.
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
  // Estompé (recherche surlignée : le nœud n'en fait pas partie).
  faded?: boolean;
};

export const ACTIVE_RADIUS_FACTOR = 1.5;
export const MIN_ACTIVE_RADIUS = 8;
export const ACTIVE_STROKE_WIDTH = 2.5;
export const SEARCH_RADIUS_FACTOR = 1.25;
export const SEARCH_STROKE = '#f59e0b';
export const SEARCH_STROKE_WIDTH = 2.5;
export const OPEN_STROKE_WIDTH = 2;
export const FADED_OPACITY = 0.3;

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

export type HighlightState = {
  activePath: string | null;
  highlightActive: boolean;
  // Notes ouvertes (onglets) — absent ou option coupée : rien.
  openPaths?: ReadonlySet<string>;
  highlightOpen?: boolean;
  // Recherche surlignée : `searching` = une recherche est en cours,
  // `searchHit` = ce nœud en fait partie.
  searching?: boolean;
  searchHit?: boolean;
};

// Apparence finale d'un nœud (voir la priorité en tête de fichier).
export function nodeLook(id: string, base: NodeLook, state: HighlightState, colors: HighlightColors): NodeLook {
  if (state.highlightActive && state.activePath === id) return activeLook(base, colors);
  if (state.searching && state.searchHit) {
    return { ...base, r: base.r * SEARCH_RADIUS_FACTOR, stroke: SEARCH_STROKE, strokeWidth: SEARCH_STROKE_WIDTH, forceLabel: true };
  }
  const faded = Boolean(state.searching && !state.searchHit);
  if (state.highlightOpen && state.openPaths?.has(id)) {
    return { ...base, stroke: colors.accent, strokeWidth: OPEN_STROKE_WIDTH, forceLabel: !faded, faded: faded || undefined };
  }
  if (faded) return { ...base, faded: true };
  return base;
}

// Opacité d'un nœud : focus (hors focus = très estompé) puis recherche.
export function nodeOpacity(outOfFocus: boolean, look: NodeLook): number {
  if (outOfFocus) return 0.15;
  return look.faded ? FADED_OPACITY : 1;
}
