// ✒️ 123ECRITURE — lib/editor/canvasToolbarActions.ts — registre des actions de la barre d'outils Canvas
//////////////////////////////////////////////////////////////////////////////
//
// Source de vérité unique pour la barre d'outils Canvas (CanvasEditor.tsx ET
// Paramètres → Éditeur). Les préférences stockent uniquement les ids.
//
//////////////////////////////////////////////////////////////////////////////

export type CanvasToolbarActionId =
  | 'add-text'
  | 'add-note'
  | 'add-media'
  | 'add-link'
  | 'add-group'
  | 'undo'
  | 'redo'
  | 'fit';

export type CanvasToolbarAction = {
  id: CanvasToolbarActionId;
  label: string;
};

export const CANVAS_TOOLBAR_ACTIONS: CanvasToolbarAction[] = [
  { id: 'add-text', label: '📝 Texte' },
  { id: 'add-note', label: '📄 Note' },
  { id: 'add-media', label: '🖼️ Média' },
  { id: 'add-link', label: '🌐 Lien' },
  { id: 'add-group', label: '🗂️ Groupe' },
  { id: 'undo', label: '↩️ Annuler' },
  { id: 'redo', label: '↪️ Rétablir' },
  { id: 'fit', label: '⊡ Tout afficher' },
];

export const CANVAS_TOOLBAR_DESCRIPTIONS: Record<CanvasToolbarActionId, string> = {
  'add-text': 'Ajouter une carte texte',
  'add-note': 'Ajouter une note du coffre',
  'add-media': 'Ajouter une image ou un média du coffre',
  'add-link': 'Ajouter un lien web',
  'add-group': 'Ajouter un groupe nommé',
  undo: 'Annuler la dernière modification',
  redo: 'Rétablir la modification annulée',
  fit: 'Recadrer la vue pour tout afficher',
};

export const DEFAULT_CANVAS_TOOLBAR_ORDER: { id: CanvasToolbarActionId; visible: boolean }[] =
  CANVAS_TOOLBAR_ACTIONS.map((action) => ({ id: action.id, visible: true }));

// Complète une barre enregistrée avant l'ajout des boutons (#423) : les
// anciennes préférences ne contenaient que « add-text » et « add-note ».
// L'ordre et la visibilité choisis sont conservés ; les boutons absents
// sont ajoutés à la fin, visibles. Les ids inconnus sont ignorés.
export function mergeCanvasToolbarOrder(
  stored: { id: string; visible: boolean }[] | undefined,
): { id: CanvasToolbarActionId; visible: boolean }[] {
  if (!Array.isArray(stored)) return DEFAULT_CANVAS_TOOLBAR_ORDER.map((item) => ({ ...item }));
  const known = new Set(CANVAS_TOOLBAR_ACTIONS.map((action) => action.id));
  const kept = stored.filter(
    (item): item is { id: CanvasToolbarActionId; visible: boolean } =>
      Boolean(item) && known.has(item.id as CanvasToolbarActionId),
  ).map((item) => ({ id: item.id, visible: item.visible !== false }));
  const seen = new Set(kept.map((item) => item.id));
  const missing = DEFAULT_CANVAS_TOOLBAR_ORDER.filter((item) => !seen.has(item.id)).map((item) => ({ ...item }));
  return [...kept, ...missing];
}
