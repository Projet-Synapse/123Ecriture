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
//
//////////////////////////////////////////////////////////////////////////////

import { isNodeShape, DEFAULT_NODE_SHAPE, type NodeShape } from './graphShapes';

//////// 1. Le modèle et sa normalisation ///////////////////////////////////

export type GraphSettings = {
  // Forme par défaut de tous les nœuds.
  shape?: NodeShape;
  // Forme choisie pour UNE note (menu du nœud), par chemin relatif.
  noteShapes?: Record<string, NodeShape>;
};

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

export function normalizeGraphSettings(raw: unknown): GraphSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const rec = raw as Record<string, unknown>;
  const out: GraphSettings = {};
  if (isNodeShape(rec.shape) && rec.shape !== DEFAULT_NODE_SHAPE) out.shape = rec.shape;
  const noteShapes = readRecord(rec.noteShapes, (v) => (isNodeShape(v) ? v : null));
  if (noteShapes) out.noteShapes = noteShapes;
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
