// ✒️ 123ECRITURE — lib/ai/vaultQuery.ts — requêtes d'outils de l’Assistant : mots, repli, dossiers
//////////////////////////////////////////////////////////////////////////////
//
// Outils PURS partagés par le serveur MCP (mcpCore.ts) et la recherche
// de l’Assistant (aiVault.ts).
//
// Pourquoi ce fichier (v0.5.4) : un petit modèle envoie souvent une PHRASE
// à l'outil `search` (« homme volant templates worldbuilding storytelling
// implémentation »). La recherche du coffre exige TOUS les mots dans la même
// note (ET implicite) : aucune note ne les contient tous, résultat « Aucun
// résultat », et Assistant en concluait que le projet n'existait pas. On
// reformule donc automatiquement la requête mot par mot (repli « au moins
// un mot », les notes les plus complètes d'abord), et on aide Assistant à
// parcourir l'arborescence (vue par dossiers) quand rien ne sort.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN/Electron).
//   • Comparaison « repliée » : casse, accents et apostrophes typographiques
//     ignorés (« L’homme volant » = « l'homme volant »).
//   • Aucun accès au coffre ici : les droits (verrous, dossiers verrouillés)
//     restent appliqués par l'appelant sur chaque chemin.
//
//////////////////////////////////////////////////////////////////////////////

// Casse, accents, apostrophes et sélecteurs de variation emoji (U+FE0E/U+FE0F)
// ignorés (NFC/NFD indifférents).
export function foldLoose(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f\uFE0E\uFE0F]/g, '')
    .replace(/[\u2018\u2019\u02bc`´]/g, "'")
    .toLowerCase();
}

// Mots vides français : ils ne disent rien du sujet et feraient tout trouver.
const STOPWORDS = new Set(
  (
    'le la les un une des du de d l au aux et ou en dans sur sous par pour avec sans ce cet cette ces mon ma mes ton ta tes son sa ses notre nos votre vos leur leurs ' +
    'je tu il elle on nous vous ils elles me te se lui y qui que quoi dont est sont etre ai as avons avez ont pas ne plus mais donc car si comme tout tous toute toutes ' +
    'projet note notes fichier fichiers dossier dossiers coffre'
  ).split(' '),
);

export const RELAXED_MAX_WORDS = 6;

// Requête « simple » : que des mots, sans opérateur de la recherche du
// coffre (guillemets, OR, -mot, parenthèses, crochets, path:, file:, tag:…).
export function isPlainQuery(query: string): boolean {
  const q = query.trim();
  if (!q) return false;
  if (/["()[\]]/.test(q)) return false;
  if (/(^|\s)(OR|-\S)/.test(q)) return false;
  if (/(^|\s)(path|file|tag|line|section):/i.test(q)) return false;
  return true;
}

// Mots significatifs d'une requête simple (repliés, sans doublon, bornés).
// « L’homme volant » → ["homme", "volant"].
export function relaxedWords(query: string): string[] {
  if (!isPlainQuery(query)) return [];
  const words: string[] = [];
  for (const raw of foldLoose(query).split(/[^\p{L}\p{N}]+/u)) {
    if (!raw || STOPWORDS.has(raw)) continue;
    if (raw.length < 3 && !/^\p{N}+$/u.test(raw)) continue;
    if (!words.includes(raw)) words.push(raw);
    if (words.length >= RELAXED_MAX_WORDS) break;
  }
  return words;
}

// Un repli n'a de sens que pour au moins DEUX mots (un seul mot a déjà été
// cherché tel quel).
export function shouldRelax(query: string): boolean {
  return relaxedWords(query).length >= 2;
}

export const RELAXED_NOTICE =
  'ℹ️ Aucune note ne contient tous ces mots à la fois. Résultats PARTIELS (au moins un mot, les plus complets d’abord) :';

export const NO_RESULT_HINT =
  'Aucun résultat, même mot par mot. Ne conclus pas que le sujet n’existe pas : appelle list_files sans dossier pour voir les dossiers du coffre, puis list_files sur le dossier concerné, ou relance search avec un seul mot-clé court.';

//////// Dossiers ///////////////////////////////////////////////////////////

export function normalizeFolderArg(folder: string): string {
  return folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

// `relPath` est-il dans `folder` (ou égal) ? Comparaison repliée.
export function isUnderFolder(folder: string, relPath: string): boolean {
  const baseSegs = foldLoose(normalizeFolderArg(folder)).split('/').filter(Boolean);
  if (baseSegs.length === 0) return true;
  const segs = relPath.split('/');
  return segs.length >= baseSegs.length && baseSegs.every((b, i) => foldLoose(segs[i]) === b);
}

export type FolderOverview = { folders: { path: string; files: number }[]; files: string[] };

// Contenu IMMÉDIAT de `folder` (sous-dossiers avec leur nombre de fichiers,
// fichiers directs), à partir des seuls chemins VISIBLES.
export function overviewOf(folder: string, visiblePaths: readonly string[]): FolderOverview {
  const baseSegs = foldLoose(normalizeFolderArg(folder)).split('/').filter(Boolean);
  const counts = new Map<string, number>();
  const files: string[] = [];
  for (const p of visiblePaths) {
    const segs = p.split('/');
    if (!baseSegs.every((b, i) => foldLoose(segs[i] ?? '') === b)) continue;
    const rest = segs.slice(baseSegs.length);
    if (rest.length === 1) files.push(p);
    else if (rest.length > 1) {
      // Chemin du sous-dossier tel qu'écrit dans le coffre (pas replié).
      const path = segs.slice(0, baseSegs.length + 1).join('/');
      counts.set(path, (counts.get(path) ?? 0) + 1);
    }
  }
  const folders = [...counts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], 'fr'))
    .map(([path, n]) => ({ path, files: n }));
  return { folders, files: files.sort() };
}

// Dossiers visibles dont le NOM (dernier segment) contient la saisie, pour
// aider quand le dossier demandé est introuvable (faute, apostrophe…).
export function similarFolders(folder: string, visiblePaths: readonly string[], max = 10): string[] {
  const needle = foldLoose(normalizeFolderArg(folder).split('/').pop() ?? '');
  if (!needle) return [];
  const seen = new Set<string>();
  const words = relaxedWords(needle);
  for (const p of visiblePaths) {
    const segments = p.split('/').slice(0, -1);
    for (let i = 0; i < segments.length; i += 1) {
      const seg = foldLoose(segments[i]);
      if (seg.includes(needle) || (words.length > 0 && words.every((w) => seg.includes(w)))) {
        seen.add(segments.slice(0, i + 1).join('/'));
      }
    }
    if (seen.size >= max) break;
  }
  return [...seen].slice(0, max);
}

export function formatOverview(folder: string, ov: FolderOverview, total: number, cap: number): string {
  const where = normalizeFolderArg(folder) || 'racine du coffre';
  const lines = [
    `ℹ️ ${total} fichiers : trop pour une liste à plat. Voici le contenu de « ${where} » (dossiers puis fichiers) ; appelle list_files avec un dossier pour entrer dedans.`,
    ...ov.folders.map((f) => `📁 ${f.path}/ (${f.files} fichier${f.files > 1 ? 's' : ''})`),
    ...ov.files,
  ];
  const head = lines.slice(0, cap + 1);
  return head.join('\n') + (lines.length > head.length ? `\n… (+${lines.length - head.length})` : '');
}

//////// Arborescence compacte (list_files avec profondeur) //////////////////

export const MAX_TREE_DEPTH = 3;

// Un élément de l'arborescence : chemin COMPLET (à recopier tel quel dans
// read_file / list_files), niveau (1 = enfant direct du dossier demandé),
// et pour un dossier le nombre de fichiers qu'il contient (récursif).
export type TreeItem = { path: string; folder: boolean; level: number; files?: number };

// Contenu de `folder` sur `depth` niveaux, à partir des seuls chemins
// VISIBLES : à chaque niveau les dossiers d'abord (suivis de leur contenu),
// puis les fichiers. L'ordre est stable (tri français).
export function treeOf(folder: string, visiblePaths: readonly string[], depth: number): TreeItem[] {
  const out: TreeItem[] = [];
  const walk = (base: string, level: number) => {
    const ov = overviewOf(base, visiblePaths);
    for (const f of ov.folders) {
      out.push({ path: f.path, folder: true, level, files: f.files });
      if (level < depth) walk(f.path, level + 1);
    }
    for (const file of ov.files) out.push({ path: file, folder: false, level });
  };
  walk(folder, 1);
  return out;
}

const NOTE_EXT = /\.(md|mdx|txt|canvas)$/i;

export function isNotePath(path: string): boolean {
  return NOTE_EXT.test(path);
}

// Texte renvoyé au modèle pour une arborescence (déjà plafonnée à `cap` lignes).
export function formatTree(folder: string, items: readonly TreeItem[], cap: number, depth: number): string {
  const where = normalizeFolderArg(folder) || 'racine du coffre';
  const folders = items.filter((i) => i.folder).length;
  const notes = items.filter((i) => !i.folder && isNotePath(i.path)).length;
  const others = items.length - folders - notes;
  const counts = [`${folders} dossier${folders > 1 ? 's' : ''}`, `${notes} note${notes > 1 ? 's' : ''}`];
  if (others > 0) counts.push(`${others} autre${others > 1 ? 's' : ''} fichier${others > 1 ? 's' : ''}`);
  const lines = [`📂 ${where} — ${items.length} élément${items.length > 1 ? 's' : ''} (${counts.join(', ')})`];
  for (const item of items.slice(0, cap)) {
    const pad = '  '.repeat(item.level - 1);
    lines.push(
      item.folder
        ? `${pad}📁 ${item.path}/ (${item.files} fichier${(item.files ?? 0) > 1 ? 's' : ''})`
        : `${pad}📄 ${item.path}`,
    );
  }
  if (items.length > cap) {
    lines.push(
      `… (+${items.length - cap} éléments non listés : relance list_files sur un sous-dossier${depth > 1 ? ' ou avec depth: 1' : ''})`,
    );
  }
  return lines.join('\n');
}

// Un chemin demandé à la main (apostrophe droite, casse, accents, « .md »
// oublié) → le chemin RÉEL du coffre, s'il n'y en a qu'un. Évite qu'un
// « Fichier introuvable » pour une simple apostrophe fasse boucler le modèle.
export function resolveLoosePath(wanted: string, visiblePaths: readonly string[]): { match?: string; near: string[] } {
  const key = foldLoose(normalizeFolderArg(wanted));
  const stripExt = (p: string) => p.replace(/\.(md|mdx)$/i, '');
  const exact = visiblePaths.filter((p) => foldLoose(p) === key || foldLoose(stripExt(p)) === stripExt(key));
  if (exact.length === 1) return { match: exact[0], near: [] };
  const base = stripExt(key.split('/').pop() ?? '');
  const near: string[] = [];
  if (base) {
    for (const p of visiblePaths) {
      const name = stripExt(foldLoose(p).split('/').pop() ?? '');
      if (name === base || (base.length >= 4 && name.includes(base))) near.push(p);
      if (near.length >= 5) break;
    }
  }
  return { near: exact.length > 1 ? exact.slice(0, 5) : near };
}

//////// Résolution souple (coffres & segments de chemin) ///////////////////

// Normalise un segment de chemin ou un nom de coffre en ignorant :
//   • les emojis, pictogrammes et symboles décoratifs ;
//   • les sélecteurs de variation emoji / ZWJ ;
//   • les préfixes numériques de tri (« 0. », « 1. », « 2. », « 01 - », « 1) »)
//     s'il reste du texte après ;
//   • la casse, les accents (NFC/NFD), les apostrophes typographiques et les
//     espaces multiples.
export function foldSegmentLoose(segment: string): string {
  const cleaned = foldLoose(segment)
    .replace(/[\u200D\u20E3]/g, '')
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{So}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Retire un préfixe numérique de tri uniquement s'il reste un libellé après.
  const withoutPrefix = cleaned.replace(/^\d+\s*[.)\-_:]\s*(?=\S)/, '').trim();
  return withoutPrefix || cleaned;
}

const ACTIVE_VAULT_PLACEHOLDERS = new Set([
  'coffre',
  'actif',
  'active',
  'default',
  'defaut',
  'current',
  'courant',
  'ce coffre',
  'coffre actif',
  'coffre courant',
  'coffre par defaut',
  'mon coffre',
  'vault',
  'active vault',
  'current vault',
  'default vault',
  'main',
  'principal',
  'local',
]);

// Forme normalisée d'un nom de coffre pour comparaison tolérante.
export function foldVaultName(raw: string): string {
  return foldSegmentLoose(raw)
    .replace(/[^\p{L}\p{N}'\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isActiveVaultPlaceholder(raw: string): boolean {
  const key = foldVaultName(raw);
  return key.length === 0 || ACTIVE_VAULT_PLACEHOLDERS.has(key);
}

export type VaultMatchResult<T> =
  | { kind: 'active' }
  | { kind: 'match'; vault: T }
  | { kind: 'not_found' }
  | { kind: 'ambiguous'; candidates: T[] };

// Résout le paramètre `vault` parmi les coffres autorisés :
//   1. vide / absent → coffre actif ;
//   2. correspondance exacte (id ou nom, casse ignorée) → ce coffre ;
//   3. placeholder générique LLM (« coffre », « actif », « default », …) → coffre actif ;
//   4. correspondance souple (emojis, casse, accents, espaces ignorés) →
//      ce coffre s'il est UNIQUE.
export function resolveVaultMatch<T extends { id: string; name: string }>(
  vaultArg: string | undefined,
  authorized: readonly T[],
): VaultMatchResult<T> {
  const trimmed = (vaultArg ?? '').trim();
  if (!trimmed) return { kind: 'active' };

  const lower = trimmed.toLowerCase();
  const exact = authorized.find((v) => v.id.toLowerCase() === lower || v.name.trim().toLowerCase() === lower);
  if (exact) return { kind: 'match', vault: exact };

  if (isActiveVaultPlaceholder(trimmed)) return { kind: 'active' };

  const folded = foldVaultName(trimmed);
  if (!folded) return { kind: 'active' };

  const looseMatches = authorized.filter((v) => foldVaultName(v.name) === folded);
  if (looseMatches.length === 1) return { kind: 'match', vault: looseMatches[0] };
  if (looseMatches.length > 1) return { kind: 'ambiguous', candidates: looseMatches };

  return { kind: 'not_found' };
}

function stripNoteExt(name: string): string {
  return name.replace(/\.(md|mdx)$/i, '');
}

function matchSegmentAtTier(
  wantedSeg: string,
  candidates: readonly string[],
  allowStripExt: boolean,
  tier: 'exact' | 'loose' | 'segment',
): string[] {
  if (tier === 'exact') {
    return candidates.filter((c) => c === wantedSeg);
  }
  const fn = tier === 'loose' ? foldLoose : foldSegmentLoose;
  const target = fn(wantedSeg);
  const targetNoExt = allowStripExt ? fn(stripNoteExt(wantedSeg)) : '';
  if (!target && !targetNoExt) return [];
  return candidates.filter((c) => {
    if (fn(c) === target) return true;
    if (allowStripExt && targetNoExt && fn(stripNoteExt(c)) === targetNoExt) return true;
    return false;
  });
}

// Résout un chemin approximatif segment par segment dans le coffre réel
// (ex. « L'Homme Volant/Storytelling » → « 2. 🦸 L'HOMME VOLANT/📖 STORYTELLING »).
// Règles strictes :
//   • rejette les chemins absolus, `..`, `.` et les segments cachés (`.git`, `.123ecriture`) ;
//   • ne résout QUE s'il existe une correspondance UNIQUE à chaque segment ;
//   • l'appelant DOIT appliquer decideAiAction / verrous APRÈS résolution sur le chemin réel.
export function resolveVaultSegmentPath(
  wanted: string,
  allFiles: readonly string[],
  kind: 'file' | 'folder' | 'any' = 'any',
): { match?: string; ambiguous?: boolean } {
  const raw = wanted.trim();
  if (!raw || /^([a-z]:|\/|\\)/i.test(raw)) return {};
  const norm = normalizeFolderArg(raw);
  if (!norm) return {};
  const wantedSegs = norm.split('/').filter(Boolean);
  if (wantedSegs.length === 0) return {};
  if (wantedSegs.some((s) => s === '..' || s === '.' || s.startsWith('.'))) return {};

  // Découpe les fichiers une seule fois pour cette résolution.
  let pool = allFiles.map((p) => p.split('/'));
  const resolvedSegs: string[] = [];

  for (let i = 0; i < wantedSegs.length; i += 1) {
    const isLast = i === wantedSegs.length - 1;
    const uniqueSegs = new Set<string>();
    for (const segs of pool) {
      if (kind === 'folder') {
        if (segs.length > i + 1) uniqueSegs.add(segs[i]);
      } else if (kind === 'file') {
        if (isLast ? segs.length === i + 1 : segs.length > i + 1) uniqueSegs.add(segs[i]);
      } else {
        if (segs.length >= i + 1) uniqueSegs.add(segs[i]);
      }
    }
    const segList = [...uniqueSegs];
    if (segList.length === 0) return {};

    const allowStripExt = isLast && kind !== 'folder';
    let picked: string | null = null;
    for (const tier of ['exact', 'loose', 'segment'] as const) {
      const hits = matchSegmentAtTier(wantedSegs[i], segList, allowStripExt, tier);
      if (hits.length === 1) {
        picked = hits[0];
        break;
      }
      if (hits.length > 1) {
        return { ambiguous: true };
      }
    }
    if (!picked) return {};
    resolvedSegs.push(picked);
    pool = pool.filter((segs) => segs[i] === picked);
  }

  return { match: resolvedSegs.join('/') };
}

// Résout le dossier parent d'un nouveau fichier (create_file / destination move_file)
// sans toucher au nom du fichier final.
export function resolveParentFolderPath(wantedFilePath: string, allFiles: readonly string[]): string | null {
  const norm = normalizeFolderArg(wantedFilePath);
  const slash = norm.lastIndexOf('/');
  if (slash <= 0) return null;
  const dir = norm.slice(0, slash);
  const file = norm.slice(slash + 1);
  if (!file || file === '.' || file === '..' || file.startsWith('.')) return null;
  const res = resolveVaultSegmentPath(dir, allFiles, 'folder');
  return res.match ? `${res.match}/${file}` : null;
}
