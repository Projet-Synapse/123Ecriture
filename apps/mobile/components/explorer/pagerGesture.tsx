import { createContext, useContext } from 'react';

// Verrou du pager mobile explorateur ⇄ éditeur.
// Le pager est un ScrollView horizontal : sur Android, il prend le geste
// horizontal avant les barres défilantes placées dans la page éditeur
// (barre d'outils des notes, du canvas, des graphiques). Comme pour la
// barre d'onglets, la barre touchée coupe le pager tant que le doigt est
// posé dessus, pour que son propre défilement reçoive le glissement.
export type PagerGestureLock = {
  lock: () => void;
  unlock: () => void;
};

export const PagerGestureContext = createContext<PagerGestureLock | null>(null);

export function usePagerGestureLock(): PagerGestureLock | null {
  return useContext(PagerGestureContext);
}
