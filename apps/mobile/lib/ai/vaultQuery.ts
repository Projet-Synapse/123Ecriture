// ✒️ 123ECRITURE — lib/ai/vaultQuery.ts — requêtes d'outils d'Ellie : mots, repli, dossiers
//////////////////////////////////////////////////////////////////////////////
//
// Outils PURS partagés par le serveur MCP (mcpCore.ts) et la recherche
// d'Ellie (ellieVault.ts).
//
// Pourquoi ce fichier (v0.5.4) : un petit modèle envoie souvent une PHRASE
// à l'outil `search` (« homme volant templates worldbuilding storytelling
// implémentation »). La recherche du coffre exige TOUS les mots dans la même
// note (ET implicite) : aucune note ne les contient tous, résultat « Aucun
// résultat », et Ellie en concluait que le projet n'existait pas. On
// reformule donc automatiquement la requête mot par mot (repli « au moins
// un mot », les notes les plus complètes d'abord), et on aide Ellie à
// parcourir l'arborescence (vue par dossiers) quand rien ne sort.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN/Electron).
//   • Comparaison « repliée » : casse, accents et apostrophes typographiques
//     ignorés (« L’homme volant » = « l'homme volant »).
//   • Aucun accès au coffre ici : les droits (verrous, dossiers autorisés)
//     restent appliqués par l'appelant sur chaque chemin.
//
//////////////////////////////////////////////////////////////////////////////

// Casse, accents et apostrophes ignorés (NFC/NFD indifférents).
export function foldLoose(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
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
