// ✒️ 123ECRITURE — lib/editor/toolbarLayout.ts — réorganisation de la barre d'outils (logique pure)
//////////////////////////////////////////////////////////////////////////////
//
// Opérations sur les GROUPES de la barre d'outils Notes (déplacer un
// bouton, un groupe, renommer, créer, supprimer, réinitialiser) et
// résolution « où tombe le doigt/la souris » pour le glisser-déposer de
// Paramètres → Éditeur. Aucune dépendance React / React Native : testé
// seul (toolbarLayout.test.ts).
//
// Invariants du fichier :
//   • Les groupes sont la SEULE source de vérité (preferences.
//     notesToolbarGroups) : l'éditeur les rend via buildNotesToolbarItems
//     (toolbarItems.ts), Paramètres les édite ici. Rien d'autre n'est
//     stocké.
//   • Un bouton est dans AU PLUS un groupe ; « masqué » = dans aucun groupe
//     (destination `groupId: null`). Une opération ne perd ni ne duplique
//     jamais un bouton.
//   • Toutes les fonctions renvoient de NOUVEAUX tableaux (pas de mutation
//     des défauts ni de l'état React).
//   • `index` d'une destination = position dans la liste cible APRÈS
//     retrait de l'élément déplacé (pas d'ajustement à faire côté appelant).
//
// SOMMAIRE :
//   1. Opérations sur les groupes et les boutons
//   2. Résolution du dépôt (géométrie)
//
//////////////////////////////////////////////////////////////////////////////

import {
  DEFAULT_NOTES_TOOLBAR_GROUPS,
  NOTES_TOOLBAR_ACTION_IDS,
  type NotesToolbarGroup,
  type ToolbarActionId,
} from './notesToolbarActions';

//////// 1. Opérations sur les groupes et les boutons ///////////////////////

// Destination d'un bouton : un groupe (à une position) ou « masqués ».
export type ButtonDestination = { groupId: string | null; index: number };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function copyGroups(groups: readonly NotesToolbarGroup[]): NotesToolbarGroup[] {
  return groups.map((group) => ({ ...group, buttons: [...group.buttons] }));
}

// Déplace un bouton (depuis un groupe ou depuis les masqués) vers un groupe
// à une position, ou le masque (`groupId: null`). Bouton inconnu ou groupe
// cible introuvable : groupes inchangés.
export function moveButton(
  groups: readonly NotesToolbarGroup[],
  buttonId: string,
  destination: ButtonDestination,
): NotesToolbarGroup[] {
  if (!(NOTES_TOOLBAR_ACTION_IDS as string[]).includes(buttonId)) return copyGroups(groups);
  if (destination.groupId !== null && !groups.some((group) => group.id === destination.groupId)) {
    return copyGroups(groups);
  }
  const next = groups.map((group) => ({
    ...group,
    buttons: group.buttons.filter((id) => id !== buttonId),
  }));
  if (destination.groupId === null) return next;
  const target = next.find((group) => group.id === destination.groupId);
  if (target) target.buttons.splice(clamp(destination.index, 0, target.buttons.length), 0, buttonId as ToolbarActionId);
  return next;
}

// Déplace un groupe à une position (index dans la liste sans lui).
export function moveGroup(groups: readonly NotesToolbarGroup[], groupId: string, index: number): NotesToolbarGroup[] {
  const from = groups.findIndex((group) => group.id === groupId);
  if (from < 0) return copyGroups(groups);
  const next = copyGroups(groups);
  const [moved] = next.splice(from, 1);
  next.splice(clamp(index, 0, next.length), 0, moved);
  return next;
}

// Décale d'un cran (boutons ▲ ▼ : repli accessible sans glisser).
export function shiftGroup(groups: readonly NotesToolbarGroup[], groupId: string, delta: -1 | 1): NotesToolbarGroup[] {
  const from = groups.findIndex((group) => group.id === groupId);
  if (from < 0) return copyGroups(groups);
  return moveGroup(groups, groupId, clamp(from + delta, 0, groups.length - 1));
}

// Nouveau groupe vide, ouvert, à la fin : id et nom uniques (« Groupe 3 »…).
export function addGroup(groups: readonly NotesToolbarGroup[]): NotesToolbarGroup[] {
  const ids = new Set(groups.map((group) => group.id));
  const labels = new Set(groups.map((group) => group.label.trim()));
  let n = groups.length + 1;
  while (ids.has(`groupe-${n}`) || labels.has(`Groupe ${n}`)) n += 1;
  return [
    ...copyGroups(groups),
    {
      id: `groupe-${n}`,
      label: `Groupe ${n}`,
      collapsible: false,
      buttons: [],
    },
  ];
}

// Supprime un groupe : ses boutons deviennent masqués (jamais perdus, ils
// restent proposés dans la zone « Boutons masqués »).
export function removeGroup(groups: readonly NotesToolbarGroup[], groupId: string): NotesToolbarGroup[] {
  return copyGroups(groups.filter((group) => group.id !== groupId));
}

export function renameGroup(groups: readonly NotesToolbarGroup[], groupId: string, label: string): NotesToolbarGroup[] {
  return copyGroups(groups).map((group) => (group.id === groupId ? { ...group, label } : group));
}

export function setGroupCollapsible(
  groups: readonly NotesToolbarGroup[],
  groupId: string,
  collapsible: boolean,
): NotesToolbarGroup[] {
  return copyGroups(groups).map((group) => (group.id === groupId ? { ...group, collapsible } : group));
}

// Retour aux groupes par défaut (tous les boutons visibles, rangés).
export function resetGroups(): NotesToolbarGroup[] {
  return copyGroups(DEFAULT_NOTES_TOOLBAR_GROUPS);
}

// Nom affiché d'un groupe : jamais vide (un groupe dépliant sans nom
// donnerait un bouton de barre invisible).
export function groupDisplayLabel(group: Pick<NotesToolbarGroup, 'label'>): string {
  const label = group.label.trim();
  return label.length > 0 ? label : 'Groupe';
}

//////// 2. Résolution du dépôt (géométrie) //////////////////////////////////

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; height: number };

// Un conteneur de boutons mesuré : un groupe, ou la zone des masqués
// (`groupId: null`). `buttons` dans l'ordre d'affichage.
export type ContainerLayout = {
  groupId: string | null;
  rect: Rect;
  buttons: { id: string; rect: Rect }[];
  // Contenu non affiché (groupe dépliant replié dans Paramètres) : tout
  // dépôt ajoute en FIN de groupe.
  appendOnly?: boolean;
};

// Au-delà de cette distance à tout conteneur, un dépôt est annulé (on a
// lâché dans le vide : rien ne bouge).
export const DROP_SLACK = 48;

function distanceToRect(point: Point, rect: Rect): number {
  const dx = Math.max(rect.x - point.x, 0, point.x - (rect.x + rect.width));
  const dy = Math.max(rect.y - point.y, 0, point.y - (rect.y + rect.height));
  return Math.hypot(dx, dy);
}

// Où déposer le bouton `draggedId` lâché au point `point` ? Conteneur le
// plus proche (celui qui contient le point, sinon le plus proche dans la
// marge), puis position = avant le premier bouton « après » le point dans
// le sens de lecture (rangée plus basse, ou même rangée et à droite du
// centre). Le bouton déplacé est ignoré (index APRÈS retrait).
export function resolveButtonDrop(
  point: Point,
  containers: readonly ContainerLayout[],
  draggedId: string,
): ButtonDestination | null {
  let best: ContainerLayout | null = null;
  let bestDistance = Infinity;
  for (const container of containers) {
    const distance = distanceToRect(point, container.rect);
    if (distance < bestDistance) {
      best = container;
      bestDistance = distance;
    }
  }
  if (!best || bestDistance > DROP_SLACK) return null;
  if (best.groupId === null) return { groupId: null, index: 0 };
  const others = best.buttons.filter((button) => button.id !== draggedId);
  if (best.appendOnly) return { groupId: best.groupId, index: others.length };
  const firstAfter = others.findIndex(({ rect }) => {
    if (point.y < rect.y) return true;
    return point.y <= rect.y + rect.height && point.x < rect.x + rect.width / 2;
  });
  return {
    groupId: best.groupId,
    index: firstAfter < 0 ? others.length : firstAfter,
  };
}

// Position d'un groupe lâché au point `point` : après tous les autres
// groupes dont le centre est au-dessus. Index APRÈS retrait du groupe.
export function resolveGroupDrop(
  point: Point,
  groups: readonly { id: string; rect: Rect }[],
  draggedId: string,
): number {
  return groups.filter((group) => group.id !== draggedId && group.rect.y + group.rect.height / 2 < point.y).length;
}

// Repère visuel d'un dépôt : devant quel bouton (`before`) ou derrière quel
// bouton (`after`, fin de liste) l'indicateur d'insertion s'affiche. `null`
// pour les masqués ou un groupe vide (c'est alors le conteneur qu'on
// surligne).
export function dropMarker(
  groups: readonly NotesToolbarGroup[],
  draggedId: string,
  destination: ButtonDestination | null,
): { buttonId: string; side: 'before' | 'after' } | null {
  if (!destination || destination.groupId === null) return null;
  const group = groups.find((candidate) => candidate.id === destination.groupId);
  if (!group) return null;
  const others = group.buttons.filter((id) => id !== draggedId);
  if (others.length === 0) return null;
  return destination.index < others.length
    ? { buttonId: others[destination.index], side: 'before' }
    : { buttonId: others[others.length - 1], side: 'after' };
}
