// ✒️ 123ECRITURE — lib/ui/navigationLayout.ts — ordre & visibilité de la navigation
//////////////////////////////////////////////////////////////////////////////
//
// Logique pure de personnalisation (glisser-déposer, afficher/masquer,
// réinitialiser) partagée entre la barre latérale principale (AppShell) et
// les sections de l'écran Paramètres (SettingsScreen).
//
// Invariants du fichier :
//   • Aucune dépendance React / DOM : testable directement sous Vitest.
//   • Rétrocompatibilité totale : un champ absent, vide ou contenant des
//     identifiants obsolètes retombe proprement sur l'ordre par défaut ;
//     toute nouvelle section ajoutée dans une future version apparaît
//     automatiquement à la fin sans disparaître ni planter.
//   • Garde-fou anti-verrouillage : les identifiants protégés (Notes et
//     Paramètres dans la barre latérale ; Personnalisation de l'UI dans
//     les Paramètres) ne peuvent JAMAIS être masqués.
//
//////////////////////////////////////////////////////////////////////////////

export type NavItemLike = {
  id: string;
};

export type ResolvedNavItem<T extends NavItemLike> = T & {
  visible: boolean;
  protected: boolean;
};

export type ResolvedNavLayout<T extends NavItemLike> = {
  all: ResolvedNavItem<T>[];
  visible: T[];
  order: string[];
  hidden: string[];
  isCustomized: boolean;
};

export type VerticalRect = {
  id: string;
  top: number;
  height: number;
};

export type HorizontalRect = {
  id: string;
  left: number;
  width: number;
};

// Sections impossibles à masquer pour ne jamais se bloquer hors de l'app
// ou des réglages.
export const PROTECTED_SIDEBAR_IDS: readonly string[] = ['notes', 'settings'];
export const PROTECTED_SETTINGS_IDS: readonly string[] = ['personalization'];

/**
 * Normalise une liste d'identifiants enregistrée par rapport aux défauts :
 * - ignore les valeurs non-chaînes, doublons et identifiants inconnus/obsolètes ;
 * - ajoute à la fin tout nouvel identifiant présent dans defaultIds.
 */
export function normalizeOrder(
  storedOrder: readonly string[] | null | undefined,
  defaultIds: readonly string[],
): string[] {
  const validSet = new Set(defaultIds);
  const seen = new Set<string>();
  const result: string[] = [];

  if (Array.isArray(storedOrder)) {
    for (const id of storedOrder) {
      if (typeof id !== 'string' || !validSet.has(id) || seen.has(id)) continue;
      seen.add(id);
      result.push(id);
    }
  }

  for (const id of defaultIds) {
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }

  return result;
}

/**
 * Normalise la liste des sections masquées :
 * - ignore les valeurs non-chaînes, doublons et identifiants inconnus ;
 * - retire systématiquement tout identifiant protégé.
 */
export function normalizeHiddenIds(
  storedHidden: readonly string[] | null | undefined,
  defaultIds: readonly string[],
  protectedIds: readonly string[],
): string[] {
  if (!Array.isArray(storedHidden) || storedHidden.length === 0) return [];
  const validSet = new Set(defaultIds);
  const protectedSet = new Set(protectedIds);
  const seen = new Set<string>();
  const result: string[] = [];

  for (const id of storedHidden) {
    if (typeof id !== 'string' || !validSet.has(id) || protectedSet.has(id) || seen.has(id)) {
      continue;
    }
    seen.add(id);
    result.push(id);
  }

  return result;
}

/**
 * Résout la liste complète (avec état visible/protégé) et la liste visible
 * à partir des sections par défaut et des préférences enregistrées.
 */
export function resolveNavItems<T extends NavItemLike>(
  defaults: readonly T[],
  storedOrder: readonly string[] | null | undefined,
  storedHidden: readonly string[] | null | undefined,
  protectedIds: readonly string[],
): ResolvedNavLayout<T> {
  const defaultIds = defaults.map((item) => item.id);
  const byId = new Map(defaults.map((item) => [item.id, item]));
  const order = normalizeOrder(storedOrder, defaultIds);
  const hidden = normalizeHiddenIds(storedHidden, defaultIds, protectedIds);
  const hiddenSet = new Set(hidden);
  const protectedSet = new Set(protectedIds);

  const all: ResolvedNavItem<T>[] = [];
  const visible: T[] = [];

  for (const id of order) {
    const item = byId.get(id);
    if (!item) continue;
    const isVisible = !hiddenSet.has(id);
    all.push({
      ...item,
      visible: isVisible,
      protected: protectedSet.has(id),
    });
    if (isVisible) {
      visible.push(item);
    }
  }

  const orderChanged = order.some((id, index) => id !== defaultIds[index]);
  const isCustomized = orderChanged || hidden.length > 0;

  return { all, visible, order, hidden, isCustomized };
}

/**
 * Déplace draggedId à l'index cible targetIndex (borné à [0, n - 1]).
 */
export function moveItemInOrder(
  order: readonly string[] | null | undefined,
  defaultIds: readonly string[],
  draggedId: string,
  targetIndex: number,
): string[] {
  const normalized = normalizeOrder(order, defaultIds);
  const fromIndex = normalized.indexOf(draggedId);
  if (fromIndex < 0) return normalized;
  const clamped = Math.max(0, Math.min(normalized.length - 1, Math.trunc(targetIndex)));
  if (clamped === fromIndex) return normalized;
  const next = [...normalized];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(clamped, 0, moved);
  return next;
}

/**
 * Déplace draggedId au créneau d'insertion insertBeforeIndex (0..n),
 * adapté aux barres d'insertion de glisser-déposer (avant l'élément i, ou
 * après le dernier quand insertBeforeIndex === n).
 */
export function reorderItemBySlot(
  order: readonly string[] | null | undefined,
  defaultIds: readonly string[],
  draggedId: string,
  insertBeforeIndex: number,
): string[] {
  const normalized = normalizeOrder(order, defaultIds);
  const fromIndex = normalized.indexOf(draggedId);
  if (fromIndex < 0) return normalized;
  const clampedSlot = Math.max(0, Math.min(normalized.length, Math.trunc(insertBeforeIndex)));
  const destIndex = fromIndex < clampedSlot ? clampedSlot - 1 : clampedSlot;
  if (destIndex === fromIndex) return normalized;
  const next = [...normalized];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(destIndex, 0, moved);
  return next;
}

/**
 * Réordonne un élément parmi les éléments visibles (glisser-déposer direct
 * dans la barre) tout en préservant les emplacements des éléments masqués
 * dans l'ordre complet.
 */
export function reorderVisibleItems(
  fullOrder: readonly string[] | null | undefined,
  defaultIds: readonly string[],
  visibleIds: readonly string[],
  draggedId: string,
  insertBeforeVisibleIndex: number,
): string[] {
  const normalizedFull = normalizeOrder(fullOrder, defaultIds);
  const visibleSet = new Set(visibleIds);
  const orderedVisible = normalizedFull.filter((id) => visibleSet.has(id));
  const nextVisible = reorderItemBySlot(orderedVisible, orderedVisible, draggedId, insertBeforeVisibleIndex);
  const unchanged = nextVisible.every((id, index) => id === orderedVisible[index]);
  if (unchanged) return normalizedFull;

  let cursor = 0;
  return normalizedFull.map((id) => (visibleSet.has(id) ? nextVisible[cursor++] : id));
}

/**
 * Décale id d'un cran vers le haut (-1) ou le bas (+1).
 */
export function shiftItemInOrder(
  order: readonly string[] | null | undefined,
  defaultIds: readonly string[],
  id: string,
  direction: -1 | 1,
): string[] {
  const normalized = normalizeOrder(order, defaultIds);
  const index = normalized.indexOf(id);
  if (index < 0) return normalized;
  return moveItemInOrder(normalized, defaultIds, id, index + direction);
}

/**
 * Bascule la visibilité d'un élément. Les éléments protégés ou inconnus
 * restent intouchés.
 */
export function toggleHiddenItem(
  storedHidden: readonly string[] | null | undefined,
  defaultIds: readonly string[],
  protectedIds: readonly string[],
  id: string,
): string[] {
  const normalized = normalizeHiddenIds(storedHidden, defaultIds, protectedIds);
  const validSet = new Set(defaultIds);
  const protectedSet = new Set(protectedIds);
  if (!validSet.has(id) || protectedSet.has(id)) return normalized;
  if (normalized.includes(id)) {
    return normalized.filter((entry) => entry !== id);
  }
  return [...normalized, id];
}

/**
 * Garantit qu'une section active reste valide lorsqu'on masque la section
 * courante : bascule proprement vers la première section visible.
 */
export function resolveActiveSectionId(
  activeId: string,
  visibleIds: readonly string[],
  fallbackId: string,
): string {
  if (visibleIds.includes(activeId)) return activeId;
  return visibleIds[0] ?? fallbackId;
}

/**
 * Calcule le créneau d'insertion (0..rects.length) pour une liste verticale
 * à partir de la coordonnée Y du pointeur.
 */
export function resolveVerticalDropSlot(rects: readonly VerticalRect[], pointerY: number): number {
  for (let i = 0; i < rects.length; i++) {
    const midY = rects[i].top + rects[i].height / 2;
    if (pointerY < midY) return i;
  }
  return rects.length;
}

/**
 * Calcule le créneau d'insertion (0..rects.length) pour une barre horizontale
 * à partir de la coordonnée X du pointeur.
 */
export function resolveHorizontalDropSlot(rects: readonly HorizontalRect[], pointerX: number): number {
  for (let i = 0; i < rects.length; i++) {
    const midX = rects[i].left + rects[i].width / 2;
    if (pointerX < midX) return i;
  }
  return rects.length;
}

/**
 * Indique si déposer l'élément draggedIndex au créneau dropSlot ne
 * changerait pas sa position.
 */
export function isNoOpDropSlot(draggedIndex: number, dropSlot: number): boolean {
  return draggedIndex < 0 || dropSlot === draggedIndex || dropSlot === draggedIndex + 1;
}
