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
