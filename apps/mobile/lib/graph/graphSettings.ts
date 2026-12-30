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
//   7. Vues nommées
//
//////////////////////////////////////////////////////////////////////////////

import { normalizeGraphFilter, type GraphFilter } from './graphFacets';
import { normalizeGraphFocus, type GraphFocus } from './graphFocus';
import { normalizeGraphGroups, type GraphGroup } from './graphGroups';
import { normalizeHiddenLinkTypes } from './graphLinkTypes';
import { normalizeLocalGraphSettings, patchLocalGraphSettings, type LocalGraphOptions, type LocalGraphSettings } from './localGraph';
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
  // Pointes de flèche indiquant le sens des liens — activées par défaut,
  // enregistrées seulement désactivées (false).
  arrows?: false;
  // Types de liens masqués (lib/graph/graphLinkTypes.ts) : nom de propriété
  // en minuscules, ou « texte » pour les liens du corps.
  hiddenLinkTypes?: string[];
  // Noms personnalisés des fils de liaison (arêtes entre deux notes), indexés
  // par clé canonique `edgeLabelKey(source, target)`.
  edgeLabels?: Record<string, string>;
  // Mise en évidence de la note active (lib/graph/graphHighlight.ts) —
  // activée par défaut, n'est enregistrée que désactivée (false).
  highlightActive?: false;
  // Mise en évidence des notes ouvertes (onglets) — même principe.
  highlightOpen?: false;
  // Recherche du graphe : « filter » (défaut, masque le reste) ou
  // « highlight » (surligne les résultats, estompe le reste).
  searchMode?: 'highlight';
  // Graphe LOCAL de la barre latérale droite de l'éditeur (lib/graph/localGraph.ts) :
  // section ouverte, profondeur, tags, pièces jointes. Réglages de l'éditeur,
  // PAS d'une vue nommée (jamais copiés dans une vue).
  localGraph?: LocalGraphSettings;
  // VUES nommées (section 7), par identifiant : chacune garde une copie de
  // tous les réglages ci-dessus et des groupes de couleurs.
  views?: Record<string, GraphViewSnapshot>;
  // Vue choisie en dernier (absente = aucune).
  activeView?: string;
};

export type GraphViewSnapshot = { name: string; settings: GraphSettings; groups: GraphGroup[] };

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

export const MAX_EDGE_LABEL_LENGTH = 80;

// Clé canonique non orientée d'un fil de liaison entre deux notes (indépendante
// de l'ordre source/target, stable à travers rechargements et synchronisation).
export function edgeLabelKey(a: string, b: string): string {
  return a < b ? `${a}\u2194${b}` : `${b}\u2194${a}`;
}

export function normalizeEdgeLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/[\r\n]+/g, ' ').trim().slice(0, MAX_EDGE_LABEL_LENGTH);
  return clean.length > 0 ? clean : null;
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
  if (rec.arrows === false) out.arrows = false;
  if (rec.highlightActive === false) out.highlightActive = false;
  if (rec.highlightOpen === false) out.highlightOpen = false;
  if (rec.searchMode === 'highlight') out.searchMode = 'highlight';
  const hiddenLinkTypes = normalizeHiddenLinkTypes(rec.hiddenLinkTypes);
  if (hiddenLinkTypes) out.hiddenLinkTypes = hiddenLinkTypes;
  const edgeLabels = readRecord(rec.edgeLabels, normalizeEdgeLabel);
  if (edgeLabels) out.edgeLabels = edgeLabels;
  const localGraph = normalizeLocalGraphSettings(rec.localGraph);
  if (localGraph) out.localGraph = localGraph;
  const views = readRecord(rec.views, readView);
  if (views) {
    const kept = Object.entries(views).slice(0, MAX_GRAPH_VIEWS);
    out.views = Object.fromEntries(kept);
    if (typeof rec.activeView === 'string' && out.views[rec.activeView]) out.activeView = rec.activeView;
  }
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

export function getEdgeLabel(settings: GraphSettings, source: string, target: string): string | undefined {
  if (!source || !target) return undefined;
  return settings.edgeLabels?.[edgeLabelKey(source, target)];
}

export function withEdgeLabel(
  settings: GraphSettings,
  source: string,
  target: string,
  label: string | null,
): GraphSettings {
  if (!source || !target || source === target) return settings;
  const key = edgeLabelKey(source, target);
  const clean = label === null ? null : normalizeEdgeLabel(label);
  const table = { ...(settings.edgeLabels ?? {}) };
  if (clean === null) delete table[key];
  else table[key] = clean;
  const next: GraphSettings = { ...settings };
  if (Object.keys(table).length === 0) delete next.edgeLabels;
  else next.edgeLabels = table;
  return next;
}

// Graphe local de l'éditeur : changement partiel (le reste est conservé).
export function withLocalGraph(settings: GraphSettings, patch: Partial<LocalGraphOptions>): GraphSettings {
  const next: GraphSettings = { ...settings };
  const local = patchLocalGraphSettings(settings.localGraph, patch);
  if (local) next.localGraph = local;
  else delete next.localGraph;
  return next;
}

//////// 7. Vues nommées /////////////////////////////////////////////////
//
// Une vue = un nom + une copie des réglages (filtre, formes, tailles, focus,
// épingles, types de liens, images…) + les groupes de couleurs. Choisir une
// vue remplace les réglages courants par sa copie (les autres vues sont
// conservées) ; « Mettre à jour » réécrit la copie avec l'état courant.

export const MAX_GRAPH_VIEWS = 50;
export const MAX_VIEW_NAME_LENGTH = 60;

// Contenu d'une vue : les réglages SANS les vues elles-mêmes (pas
// d'imbrication).
function viewContent(settings: GraphSettings): GraphSettings {
  const next: GraphSettings = { ...settings };
  delete next.views;
  delete next.activeView;
  delete next.localGraph;
  return next;
}

function readView(value: unknown): GraphViewSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const rec = value as Record<string, unknown>;
  const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, MAX_VIEW_NAME_LENGTH) : '';
  if (!name) return null;
  return { name, settings: viewContent(normalizeGraphSettings(rec.settings)), groups: normalizeGraphGroups(rec.groups) };
}

export function captureView(settings: GraphSettings, groups: readonly GraphGroup[], name: string): GraphViewSnapshot {
  return {
    name: name.trim().slice(0, MAX_VIEW_NAME_LENGTH) || 'Vue',
    settings: viewContent(normalizeGraphSettings(settings)),
    groups: normalizeGraphGroups(groups),
  };
}

// Identifiant court, unique parmi les vues existantes.
export function newViewId(settings: GraphSettings, now: number = Date.now()): string {
  const base = `v${now.toString(36)}`;
  let id = base;
  for (let i = 2; settings.views?.[id]; i += 1) id = `${base}-${i}`;
  return id;
}

// Enregistre (ou remplace) la vue `id` et la rend active ; `view` null la
// supprime (et la désactive si c'était la vue active). Refuse silencieusement
// au-delà de MAX_GRAPH_VIEWS.
export function withSavedView(settings: GraphSettings, id: string, view: GraphViewSnapshot | null): GraphSettings {
  const table = { ...(settings.views ?? {}) };
  const next: GraphSettings = { ...settings };
  if (view === null) {
    delete table[id];
    if (next.activeView === id) delete next.activeView;
  } else {
    if (!table[id] && Object.keys(table).length >= MAX_GRAPH_VIEWS) return settings;
    table[id] = view;
    next.activeView = id;
  }
  if (Object.keys(table).length === 0) delete next.views;
  else next.views = table;
  return next;
}

// Réglages obtenus en choisissant la vue `id` (null si elle n'existe pas).
// Les groupes de la vue sont à appliquer à part (champ `graphGroups`).
export function applyView(settings: GraphSettings, id: string): GraphSettings | null {
  const view = settings.views?.[id];
  if (!view) return null;
  const next: GraphSettings = { ...viewContent(view.settings), views: settings.views, activeView: id };
  // Les réglages du graphe local de l'éditeur ne font pas partie d'une vue.
  if (settings.localGraph) next.localGraph = settings.localGraph;
  return next;
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// L'état courant diffère-t-il de la vue active ? (affiche « modifiée »)
export function isActiveViewModified(settings: GraphSettings, groups: readonly GraphGroup[]): boolean {
  const view = settings.activeView ? settings.views?.[settings.activeView] : undefined;
  if (!view) return false;
  const current = captureView(settings, groups, view.name);
  return stable(current.settings) !== stable(view.settings) || stable(current.groups) !== stable(view.groups);
}
