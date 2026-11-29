// ✒️ 123ECRITURE — lib/ui/tabBarScroll.ts — défilement horizontal de la barre d'onglets
//////////////////////////////////////////////////////////////////////////////
//
// Calculs purs pour la barre d'onglets du bas (écrans étroits, voir
// AppShell.tsx) : ramener l'onglet actif dans le viewport, et savoir s'il
// faut afficher un dégradé à gauche ou à droite (d'autres onglets sont
// hors écran). Isolés ici pour être testables sans un vrai ScrollView —
// même idée que scrollTargetForItem (useScrollIntoView.ts), mais en
// horizontal.
//
// SOMMAIRE :
//   1. scrollTargetForTab — position de scroll pour un onglet
//   2. tabBarOverflowHints — dégradés gauche / droite
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. scrollTargetForTab — position de scroll pour un onglet ////////////

// Offset horizontal à appliquer pour que l'onglet soit entièrement
// visible, ou null s'il l'est déjà — au plus juste (pas de recentrage
// systématique). Si l'onglet est plus large que le viewport, on aligne
// son début. Le résultat est toujours ≥ 0.
export function scrollTargetForTab(
  tab: { x: number; width: number },
  scrollOffset: number,
  viewportWidth: number,
): number | null {
  if (viewportWidth <= 0) return null;
  if (tab.width >= viewportWidth) {
    return tab.x === scrollOffset ? null : Math.max(0, tab.x);
  }
  if (tab.x < scrollOffset) return Math.max(0, tab.x);
  if (tab.x + tab.width > scrollOffset + viewportWidth) {
    return Math.max(0, tab.x + tab.width - viewportWidth);
  }
  return null;
}

//////// 2. tabBarOverflowHints — dégradés gauche / droite ////////////////////

// `true` quand du contenu dépasse de ce côté. `epsilon` absorbe les
// arrondis de layout (sous-pixels) pour ne pas laisser un dégradé
// fantôme une fois arrivé au bout.
export function tabBarOverflowHints(
  contentWidth: number,
  viewportWidth: number,
  scrollOffset: number,
  epsilon = 1,
): { left: boolean; right: boolean } {
  const maxScroll = Math.max(0, contentWidth - viewportWidth);
  return {
    left: scrollOffset > epsilon,
    right: scrollOffset < maxScroll - epsilon,
  };
}
