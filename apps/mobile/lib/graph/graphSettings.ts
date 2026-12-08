// ✒️ 123ECRITURE — lib/graph/graphSettings.ts — réglages persistés de la vue graphique
//////////////////////////////////////////////////////////////////////////////
//
// Les réglages du graphe qui s'enregistrent dans les préférences
// (`preferences.graphSettings`, répliquées dans le coffre et synchronisées
// avec le reste de preferences.json, fusion à trois voix clé par clé — voir
// lib/sync/configMerge.ts). Les groupes de couleurs ont leur propre champ
// (`graphGroups`, lib/graph/graphGroups.ts) ; la forme d'un groupe en fait
// partie.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN), testé dans graphSettings.test.ts.
//   • Lecture TOLÉRANTE (fichier édité à la main, version future, synchro) :
//     entrées invalides écartées, jamais d'exception.
//   • Les tables sont des OBJETS indexés par chemin de note (pas des
//     tableaux) : la fusion de synchronisation travaille clé par clé, deux
//     appareils qui règlent deux notes différentes ne s'écrasent pas.
//   • Un objet vide est retiré : preferences.json ne grossit pas pour rien.
//
// SOMMAIRE :
//   1. Le modèle et sa normalisation
//   2. Formes : priorité et modification
//   3. Épingles
//   4. Filtre
//   5. Focus
//   6. Types de liens masqués
//
//////////////////////////////////////////////////////////////////////////////

import { normalizeGraphFilter, type GraphFilter } from './graphFacets';
import { normalizeGraphFocus, type GraphFocus } from './graphFocus';
import { normalizeHiddenLinkTypes } from './graphLinkTypes';
import { isNodeShape, DEFAULT_NODE_SHAPE, type NodeShape } from './graphShapes';
import { isLinkSizeFunction, isNodeSizeFunction, type LinkSizeFunction, type NodeSizeFunction } from './graphStats';

//////// 1. Le modèle et sa normalisation ///////////////////////////////////

export type GraphSettings = {
  // Forme par défaut de tous les nœuds.
  shape?: NodeShape;
  // Forme choisie pour UNE note (menu du nœud), par chemin relatif.
  noteShapes?: Record<string, NodeShape>;
  // Nœuds ÉPINGLÉS : position (repère du graphe) où ils restent fixes, par
  // chemin de note. Écrite au dépôt du nœud, jamais pendant le glissement.
  pins?: Record<string, GraphPin>;
  // Filtre « tags et propriétés » (lib/graph/graphFacets.ts).
  filter?: GraphFilter;
  // Taille des nœuds / épaisseur des liens selon une fonction statistique
  // (lib/graph/graphStats.ts). Absent = « voisins » / « uniforme ».
  nodeSize?: NodeSizeFunction;
  linkSize?: LinkSizeFunction;
  // Mode focus (lib/graph/graphFocus.ts) : notes choisies, profondeur, rendu.
  focus?: GraphFocus;
  // Images sur les nœuds (lib/graph/graphImages.ts) — désactivé par défaut.
  images?: boolean;
  // Types de liens masqués (lib/graph/graphLinkTypes.ts) : nom de propriété
  // en minuscules, ou « texte » pour les liens du corps.
  hiddenLinkTypes?: string[];
};

export type GraphPin = { x: number; y: number };

// Plafond de sécurité (un fichier corrompu ne fait pas exploser la mémoire).
export const MAX_GRAPH_SETTINGS_ENTRIES = 5000;

function readRecord<T>(raw: unknown, accept: (value: unknown) => T | null): Record<string, T> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, T> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || count >= MAX_GRAPH_SETTINGS_ENTRIES) continue;
    const accepted = accept(value);
    if (accepted === null) continue;
    out[key] = accepted;
    count += 1;
  }
  return count > 0 ? out : undefined;
}

// Position d'épingle : deux nombres finis, bornés (un fichier corrompu ne
// doit pas envoyer un nœud à l'infini et écraser l'échelle du graphe),
// arrondis au dixième (preferences.json reste compact).
export const MAX_PIN_COORDINATE = 100000;

function readPin(value: unknown): GraphPin | null {
  if (!value || typeof value !== 'object') return null;
  const { x, y } = value as Record<string, unknown>;
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const clamp = (n: number) => Math.round(Math.max(-MAX_PIN_COORDINATE, Math.min(MAX_PIN_COORDINATE, n)) * 10) / 10;
  return { x: clamp(x), y: clamp(y) };
}

export function normalizeGraphSettings(raw: unknown): GraphSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const rec = raw as Record<string, unknown>;
  const out: GraphSettings = {};
  if (isNodeShape(rec.shape) && rec.shape !== DEFAULT_NODE_SHAPE) out.shape = rec.shape;
  const noteShapes = readRecord(rec.noteShapes, (v) => (isNodeShape(v) ? v : null));
  if (noteShapes) out.noteShapes = noteShapes;
  const pins = readRecord(rec.pins, readPin);
  if (pins) out.pins = pins;
  const filter = normalizeGraphFilter(rec.filter);
  if (filter) out.filter = filter;
  if (isNodeSizeFunction(rec.nodeSize) && rec.nodeSize !== 'degree') out.nodeSize = rec.nodeSize;
  if (isLinkSizeFunction(rec.linkSize) && rec.linkSize !== 'uniform') out.linkSize = rec.linkSize;
  const focus = normalizeGraphFocus(rec.focus);
  if (focus) out.focus = focus;
  if (rec.images === true) out.images = true;
  const hiddenLinkTypes = normalizeHiddenLinkTypes(rec.hiddenLinkTypes);
  if (hiddenLinkTypes) out.hiddenLinkTypes = hiddenLinkTypes;
  return out;
}

//////// 2. Formes : priorité et modification //////////////////////////////

// Priorité : choix explicite pour la note (menu) > propriété `forme` /
// `shape` du frontmatter > forme du groupe de couleur gagnant > forme
// globale > cercle.
export function resolveNodeShape(sources: {
  note?: NodeShape | null;
  property?: NodeShape | null;
  group?: NodeShape | null;
  global?: NodeShape | null;
}): NodeShape {
  return sources.note ?? sources.property ?? sources.group ?? sources.global ?? DEFAULT_NODE_SHAPE;
}

export function withGlobalShape(settings: GraphSettings, shape: NodeShape): GraphSettings {
  const next: GraphSettings = { ...settings };
  if (shape === DEFAULT_NODE_SHAPE) delete next.shape;
  else next.shape = shape;
  return next;
}

// `shape` null = « par défaut » : retire le choix de cette note.
export function withNoteShape(settings: GraphSettings, relPath: string, shape: NodeShape | null): GraphSettings {
  const table = { ...(settings.noteShapes ?? {}) };
  if (shape === null) delete table[relPath];
  else table[relPath] = shape;
  const next: GraphSettings = { ...settings };
  if (Object.keys(table).length === 0) delete next.noteShapes;
  else next.noteShapes = table;
  return next;
}

//////// 3. Épingles ///////////////////////////////////////////////////////

// `pin` null = désépingle la note.
export function withPin(settings: GraphSettings, relPath: string, pin: GraphPin | null): GraphSettings {
  const table = { ...(settings.pins ?? {}) };
  if (pin === null) delete table[relPath];
  else table[relPath] = pin;
  const next: GraphSettings = { ...settings };
  if (Object.keys(table).length === 0) delete next.pins;
  else next.pins = table;
  return next;
}

// « Tout désépingler » : retire aussi les épingles de notes qui n'existent
// plus (ou pas encore sur cet appareil).
export function withoutPins(settings: GraphSettings): GraphSettings {
  const next: GraphSettings = { ...settings };
  delete next.pins;
  return next;
}

// Applique les épingles à des nœuds de simulation (copies) : position fixée
// et `pinned`, ou `pinned` retiré. Les épingles de notes absentes sont
// ignorées (note pas encore synchronisée ici : l'épingle est conservée).
export function applyPins(nodes: { id: string; x: number; y: number; vx: number; vy: number; pinned?: boolean }[], pins: Readonly<Record<string, GraphPin>> | undefined): number {
  let applied = 0;
  for (const n of nodes) {
    const pin = pins?.[n.id];
    if (pin) {
      n.x = pin.x;
      n.y = pin.y;
      n.vx = 0;
      n.vy = 0;
      n.pinned = true;
      applied += 1;
    } else if (n.pinned) {
      n.pinned = false;
    }
  }
  return applied;
}

//////// 4. Filtre ////////////////////////////////////////////////////////

export function withFilter(settings: GraphSettings, filter: GraphFilter | undefined): GraphSettings {
  const next: GraphSettings = { ...settings };
  const clean = normalizeGraphFilter(filter);
  if (clean) next.filter = clean;
  else delete next.filter;
  return next;
}

//////// 5. Focus ////////////////////////////////////////////////////////

export function withFocus(settings: GraphSettings, focus: GraphFocus | undefined): GraphSettings {
  const next: GraphSettings = { ...settings };
  const clean = normalizeGraphFocus(focus);
  if (clean) next.focus = clean;
  else delete next.focus;
  return next;
}

//////// 6. Types de liens masqués ///////////////////////////////////////

export function withLinkTypeHidden(settings: GraphSettings, type: string, hidden: boolean): GraphSettings {
  const current = new Set(settings.hiddenLinkTypes ?? []);
  const t = type.trim().toLowerCase();
  if (hidden) current.add(t);
  else current.delete(t);
  const next: GraphSettings = { ...settings };
  const list = normalizeHiddenLinkTypes([...current]);
  if (list) next.hiddenLinkTypes = list;
  else delete next.hiddenLinkTypes;
  return next;
}
