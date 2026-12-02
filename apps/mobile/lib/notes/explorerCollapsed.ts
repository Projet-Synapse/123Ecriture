// ✒️ 123ECRITURE — lib/notes/explorerCollapsed.ts — replis de l'explorateur
//////////////////////////////////////////////////////////////////////////////
//
// Logique PURE de l'état ouvert/fermé des dossiers de l'explorateur
// (testée, voir explorerCollapsed.test.ts). L'option « Derniers ouverts »
// (préférence `explorerExpandMode === 'last'`) doit retrouver l'arbre tel
// qu'il a été laissé, y compris après une mise à jour de l'appli.
//
// Historique du stockage :
//   • Jusqu'ici les replis vivaient seulement dans `.123ecriture/state.json`
//     (`collapsedRelPaths`), un fichier LOCAL, hors liste blanche de
//     synchronisation. Une mise à jour (voire une réinstallation Android
//     qui vide le cache de l'app) pouvait perdre cet état, alors que la
//     dernière note ouverte — lue dans le même fichier, ou rouverte par
//     un autre chemin — réapparaissait : c'est l'angle mort de l'option
//     « Derniers ouverts ».
//   • Ils sont désormais aussi écrits dans `.123ecriture/preferences.json`
//     (`explorerCollapsedRelPaths`), déjà synchronisé avec le coffre.
//     `state.json` reste lu en repli (migration) et tenu à jour pour une
//     version antérieure.
//
// Invariants du fichier :
//   • `undefined` dans les préférences ≠ tableau vide : l'absence signifie
//     « pas encore migré » (on lit state.json) ; `[]` signifie « tout est
//     déplié, volontairement ». On ne migre JAMAIS un tableau vide, pour
//     ne pas figer une lecture prématurée (coffre pas encore prêt).
//   • Les chemins sont normalisés (séparateurs POSIX, pas de slash
//     superflu, NFC) : un state.json écrit sous Windows ou une version
//     qui changeait le format ne doit pas faire « tout rouvrir ».
//   • En mode 'last' / 'none', les dossiers ancêtres de la note active
//     restent dépliés — sinon la note ouverte par défaut serait masquée.
//
// SOMMAIRE :
//   1. Normalisation des chemins
//   2. Résolution préférences / state.json (migration)
//   3. Application du mode d'ouverture
//
//////////////////////////////////////////////////////////////////////////////

import { collectFolderRelPaths } from './treeExpansion';
import { getAncestorRelPaths } from './vaultTree';

//////// 1. Normalisation des chemins ////////////////////////////////////////

export function normalizeExplorerRelPath(relPath: string): string {
  return relPath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .normalize('NFC');
}

export function normalizeCollapsedRelPaths(paths: unknown): string[] {
  if (!Array.isArray(paths)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of paths) {
    if (typeof entry !== 'string' || !entry.trim()) continue;
    const normalized = normalizeExplorerRelPath(entry);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

//////// 2. Résolution préférences / state.json (migration) //////////////////

export type CollapsedPathsSource = 'preferences' | 'state' | 'empty';

export type ResolvedExplorerCollapsed = {
  paths: string[];
  source: CollapsedPathsSource;
  // true seulement si on a trouvé des replis dans state.json et pas encore
  // dans preferences.json — c'est le signal pour les copier vers le coffre
  // synchronisé. Un tableau vide n'est PAS migré (voir en-tête).
  shouldMigrate: boolean;
};

export function resolveExplorerCollapsedPaths(
  prefsValue: unknown,
  legacyStatePaths: unknown,
): ResolvedExplorerCollapsed {
  if (Array.isArray(prefsValue)) {
    return {
      paths: normalizeCollapsedRelPaths(prefsValue),
      source: 'preferences',
      shouldMigrate: false,
    };
  }
  if (Array.isArray(legacyStatePaths)) {
    const paths = normalizeCollapsedRelPaths(legacyStatePaths);
    return {
      paths,
      source: paths.length > 0 ? 'state' : 'empty',
      shouldMigrate: paths.length > 0,
    };
  }
  return { paths: [], source: 'empty', shouldMigrate: false };
}

//////// 3. Application du mode d'ouverture //////////////////////////////////

export function collapsedPathsForExpandMode(
  mode: ExplorerExpandMode,
  tree: VaultTreeNode[],
  persisted: string[],
  activeRelPath: string | null,
  inMemory?: Iterable<string>,
): Set<string> {
  if (mode === 'all') return new Set();
  if (mode === 'none') {
    const folded = new Set(collectFolderRelPaths(tree));
    if (activeRelPath) getAncestorRelPaths(activeRelPath).forEach((ancestor) => folded.delete(ancestor));
    return folded;
  }
  const next = new Set(normalizeCollapsedRelPaths(persisted));
  if (inMemory) {
    for (const relPath of inMemory) {
      if (typeof relPath === 'string' && relPath) next.add(normalizeExplorerRelPath(relPath));
    }
  }
  // Les ancêtres de la note active sont retirés EN DERNIER : un repli
  // encore en mémoire (ou un chemin persisté) ne doit pas masquer la note
  // qu'on vient d'ouvrir.
  if (activeRelPath) getAncestorRelPaths(activeRelPath).forEach((ancestor) => next.delete(ancestor));
  return next;
}

