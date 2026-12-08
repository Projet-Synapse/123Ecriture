// ✒️ 123ECRITURE — lib/sync/conflictResolution.ts — réglage « Résolution des conflits »
//////////////////////////////////////////////////////////////////////////////
//
// Réglage PERSISTANT (Paramètres → Synchronisation), comme Obsidian Sync :
//   • « Fusionner automatiquement » (défaut) : comportement historique —
//     fusion à trois voix (diff-match-patch), sinon gagnant/perdant avec la
//     version perdante archivée hors arbre (.123ecriture/conflits/).
//   • « Créer un fichier de conflit » : AUCUNE fusion automatique ; la
//     version la plus récente reste au chemin d'origine, l'autre est écrite
//     À CÔTÉ dans un fichier visible « nom (conflit <appareil> <date>).md »,
//     synchronisé comme une note ordinaire — l'utilisatrice compare et
//     tranche elle-même.
//
// Le réglage ne touche PAS aux suppressions : le garde-fou anti-suppression
// massive et la revue des suppressions distantes restent inchangés.
// Les fichiers de configuration structurés (.123ecriture/tasks.json…)
// gardent leur fusion structurée quel que soit le réglage.
//
// Module PUR (tests : conflictResolution.test.ts).
//
//////////////////////////////////////////////////////////////////////////////

import { isStructuredConfigFile } from './configMerge';

export type ConflictResolution = 'merge' | 'conflict-file';

export const DEFAULT_CONFLICT_RESOLUTION: ConflictResolution = 'merge';

export const CONFLICT_RESOLUTION_OPTIONS: { value: ConflictResolution; label: string }[] = [
  { value: 'merge', label: 'Fusionner automatiquement' },
  { value: 'conflict-file', label: 'Créer un fichier de conflit' },
];

export function normalizeConflictResolution(raw: unknown): ConflictResolution {
  return raw === 'conflict-file' ? 'conflict-file' : DEFAULT_CONFLICT_RESOLUTION;
}

// Stratégie appliquée à UN conflit de contenu.
export function conflictStrategyFor(resolution: ConflictResolution, relPath: string): ConflictResolution {
  if (resolution === 'conflict-file' && !isStructuredConfigFile(relPath)) return 'conflict-file';
  return 'merge';
}

function join(parent: string, name: string): string {
  return parent ? `${parent}/${name}` : name;
}

// Même forme que cloudVaultCore.conflictCopyName : « note (conflit PC 2026-12-08 11h59).md ».
export function conflictCopyName(relPath: string, device: string, date: Date): string {
  const slash = relPath.lastIndexOf('/');
  const parent = slash >= 0 ? relPath.slice(0, slash) : '';
  const name = slash >= 0 ? relPath.slice(slash + 1) : relPath;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  const safeDevice = device.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim() || 'appareil';
  const stamp = date.toISOString().slice(0, 16).replace('T', ' ').replace(':', 'h');
  return join(parent, `${stem} (conflit ${safeDevice} ${stamp})${ext}`);
}

// Premier nom libre, ni présent localement, ni dans le cloud, ni créé plus
// tôt dans ce cycle.
export function freeConflictCopyName(relPath: string, device: string, date: Date, taken: Set<string>): string {
  let copy = conflictCopyName(relPath, device, date);
  for (let n = 2; taken.has(copy); n += 1) copy = conflictCopyName(relPath, `${device} ${n}`, date);
  return copy;
}
