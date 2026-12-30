// ✒️ 123ECRITURE — lib/search/nameSearch.ts — recherche par lettres sur les NOMS de fichiers
//////////////////////////////////////////////////////////////////////////////
//
// Recherche « par défaut » de l'explorateur et de la palette (Ctrl/Cmd+K) :
// simple, instantanée, par LETTRES correspondantes sur le nom et le chemin
// des fichiers. Elle ne lit JAMAIS le contenu d'une note — c'est ce qui la
// rend instantanée sur un coffre de plusieurs milliers de notes (l'ancienne
// recherche relisait et analysait toutes les notes à chaque frappe : voir
// docs/RECHERCHE.md). La recherche dans le contenu (opérateurs, extraits)
// reste disponible, derrière un bouton explicite : lib/search/vaultSearch.ts.
//
// Principe : un INDEX des noms, construit une fois en mémoire à partir de
// l'arborescence (replié : casse, accents, apostrophes ignorés), puis
// interrogé à chaque frappe en quelques millisecondes.
//
// Classement (du meilleur au moins bon) :
//   0. nom exact                      « dragon »  → « Dragon »
//   1. début de nom                   « drag »    → « Dragon rouge »
//   2. sous-chaîne dans le nom        « rouge »   → « Dragon rouge »
//   3. sous-chaîne dans le chemin     « monde/dr » → « Monde/Dragon »
//   4. lettres dans l'ordre, dans le nom     « drgn » → « Dragon rouge »
//   5. lettres dans l'ordre, dans le chemin  « mnddr » → « Monde/Dragon »
// À tier égal : correspondance plus compacte / en début de mot d'abord,
// notes avant dossiers avant pièces jointes avant tâches, puis nom plus court.
//
// Les espaces de la requête ne comptent pas pour les « lettres dans l'ordre »
// (« gui exp » trouve « Guide d'expertise »).
//
// SOMMAIRE :
//   1. Types et construction de l'index
//   2. Appariement (sous-chaîne, lettres dans l'ordre)
//   3. Recherche et classement
//   4. Surlignage (positions dans le texte ORIGINAL)
//
//////////////////////////////////////////////////////////////////////////////

import { foldForSearch, foldWithMap } from './vaultSearch';

//////// 1. Types et construction de l'index //////////////////////////////////

export type NameEntry = {
  // '' pour une tâche ou un évènement (aucun fichier associé).
  relPath: string;
  // Nom AFFICHÉ (sans extension pour une note).
  name: string;
  // Nom du fichier avec extension ('' pour une tâche/un évènement).
  fileName: string;
  kind: SearchResultKind;
  // Identifiants d'une tâche/d'un évènement (voir openSearchResult).
  taskId?: string;
  taskListId?: string;
  eventId?: string;
  eventDate?: string;
};

type IndexedEntry = {
  entry: NameEntry;
  nameKey: string;
  fileKey: string;
  pathKey: string;
  // Lettres présentes (a-z, chiffres, « autre ») : rejet immédiat des
  // entrées qui ne peuvent PAS contenir toutes les lettres de la requête.
  mask: number;
  kindRank: number;
};

export type NameIndex = { items: IndexedEntry[] };

const BIT_DIGIT = 26;
const BIT_OTHER = 27;

function letterMask(text: string): number {
  let mask = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c >= 97 && c <= 122) mask |= 1 << (c - 97);
    else if (c >= 48 && c <= 57) mask |= 1 << BIT_DIGIT;
    else if (c !== 32) mask |= 1 << BIT_OTHER;
  }
  return mask;
}

function kindRankOf(kind: SearchResultKind): number {
  switch (kind) {
    case 'folder':
      return 1;
    case 'attachment':
      return 2;
    case 'task':
    case 'calendar-event':
      return 3;
    case 'markdown':
    case 'canvas':
    case 'chart':
    case 'excalidraw':
    case 'code':
    case 'model':
      return 0;
  }
}

export function buildNameIndex(entries: readonly NameEntry[]): NameIndex {
  const items: IndexedEntry[] = [];
  for (const entry of entries) {
    const nameKey = foldForSearch(entry.name);
    const fileKey = entry.fileName ? foldForSearch(entry.fileName) : nameKey;
    const pathKey = entry.relPath ? foldForSearch(entry.relPath) : nameKey;
    items.push({
      entry,
      nameKey,
      fileKey,
      pathKey,
      mask: letterMask(pathKey) | letterMask(nameKey),
      kindRank: kindRankOf(entry.kind),
    });
  }
  return { items };
}

// Aplatit une arborescence de coffre (listTree) en entrées de l'index.
// Dossiers et fichiers cachés (« . ») ignorés, comme la recherche de contenu.
export function nameEntriesFromTree(nodes: readonly VaultTreeNode[], out: NameEntry[] = []): NameEntry[] {
  for (const node of nodes) {
    const fileName = node.relPath.split('/').pop() ?? node.name;
    if (fileName.startsWith('.') || node.name.startsWith('.')) continue;
    if (node.type === 'folder') {
      out.push({ relPath: node.relPath, name: node.name, fileName, kind: 'folder' });
      nameEntriesFromTree(node.children ?? [], out);
    } else {
      out.push({ relPath: node.relPath, name: node.name, fileName, kind: node.kind });
    }
  }
  return out;
}

//////// 2. Appariement ////////////////////////////////////////////////////

function isWordStart(text: string, index: number): boolean {
  if (index === 0) return true;
  const prev = text[index - 1];
  return prev === ' ' || prev === '/' || prev === '-' || prev === '_' || prev === '.' || prev === "'" || prev === '(';
}

// Lettres de `q` dans l'ordre dans `text`, fenêtre la plus SERRÉE trouvée :
// on avance jusqu'à la fin de la première correspondance, puis on remonte
// pour resserrer le début. Retourne les positions retenues, ou null.
export function matchSubsequence(text: string, q: string): number[] | null {
  const n = q.length;
  if (n === 0 || n > text.length) return null;
  let qi = 0;
  let end = -1;
  for (let ti = 0; ti < text.length; ti += 1) {
    if (text.charCodeAt(ti) === q.charCodeAt(qi)) {
      qi += 1;
      if (qi === n) {
        end = ti;
        break;
      }
    }
  }
  if (end === -1) return null;
  const positions = new Array<number>(n);
  let ti = end;
  for (let k = n - 1; k >= 0; k -= 1) {
    while (text.charCodeAt(ti) !== q.charCodeAt(k)) ti -= 1;
    positions[k] = ti;
    ti -= 1;
  }
  return positions;
}

// Compacité d'une correspondance « lettres dans l'ordre » : fenêtre plus
// courte = meilleur ; lettres en début de mot = bonus.
function subsequenceScore(text: string, positions: number[]): number {
  const span = positions[positions.length - 1] - positions[0] + 1;
  let boundary = 0;
  for (const p of positions) if (isWordStart(text, p)) boundary += 1;
  return (span - positions.length) * 20 + positions[0] * 2 + (positions.length - boundary) * 3 + Math.min(text.length, 200) / 10;
}

//////// 3. Recherche et classement /////////////////////////////////////////

export type NameRange = { index: number; length: number };

export type NameHit = {
  entry: NameEntry;
  tier: number;
  // Surlignage dans `entry.name` et dans le DOSSIER parent (relPath sans le
  // dernier segment), positions du texte ORIGINAL.
  nameRanges: NameRange[];
  folderRanges: NameRange[];
};

export type NameSearchOptions = { limit?: number };
export type NameSearchResult = { hits: NameHit[]; total: number };

export const NAME_SEARCH_MAX_QUERY = 120;

type Scored = { item: IndexedEntry; tier: number; score: number };

function normalizeQuery(query: string): { q: string; qc: string } {
  const folded = foldForSearch(query.slice(0, NAME_SEARCH_MAX_QUERY)).replace(/\s+/g, ' ').trim();
  return { q: folded, qc: folded.replace(/ /g, '') };
}

function scoreEntry(item: IndexedEntry, q: string, qc: string): Scored | null {
  const { nameKey, fileKey, pathKey } = item;
  if (nameKey === q || fileKey === q) return { item, tier: 0, score: 0 };
  if (nameKey.startsWith(q) || fileKey.startsWith(q)) return { item, tier: 1, score: Math.min(nameKey.length, 500) };
  let at = nameKey.indexOf(q);
  if (at === -1) at = fileKey.indexOf(q);
  if (at !== -1) {
    const target = nameKey.indexOf(q) !== -1 ? nameKey : fileKey;
    return { item, tier: 2, score: (isWordStart(target, at) ? 0 : 1000) + at * 5 + Math.min(nameKey.length, 500) / 10 };
  }
  const inPath = pathKey.indexOf(q);
  if (inPath !== -1) return { item, tier: 3, score: (isWordStart(pathKey, inPath) ? 0 : 1000) + inPath + Math.min(pathKey.length, 500) / 10 };
  const inName = matchSubsequence(nameKey, qc);
  if (inName) return { item, tier: 4, score: subsequenceScore(nameKey, inName) };
  if (pathKey !== nameKey) {
    const inFullPath = matchSubsequence(pathKey, qc);
    if (inFullPath) return { item, tier: 5, score: subsequenceScore(pathKey, inFullPath) };
  }
  return null;
}

export function searchNames(index: NameIndex, query: string, options?: NameSearchOptions): NameSearchResult {
  const { q, qc } = normalizeQuery(query ?? '');
  if (!qc) return { hits: [], total: 0 };
  const qMask = letterMask(qc);
  const scored: Scored[] = [];
  for (const item of index.items) {
    // Rejet immédiat : une lettre de la requête absente de tout le chemin.
    if ((qMask & ~item.mask) !== 0) continue;
    const s = scoreEntry(item, q, qc);
    if (s) scored.push(s);
  }
  scored.sort(
    (a, b) =>
      a.tier - b.tier ||
      a.score - b.score ||
      a.item.kindRank - b.item.kindRank ||
      a.item.nameKey.length - b.item.nameKey.length ||
      (a.item.pathKey < b.item.pathKey ? -1 : a.item.pathKey > b.item.pathKey ? 1 : 0),
  );
  const limit = options?.limit ?? 100;
  const hits = scored.slice(0, limit).map((s) => highlightHit(s, q, qc));
  return { hits, total: scored.length };
}

// Un résultat de la recherche par noms, au format des résultats de contenu
// (ouverture via openSearchResult, icônes, etc.).
export function nameHitToResult(hit: NameHit): SearchResult {
  const { entry } = hit;
  return {
    relPath: entry.relPath,
    name: entry.name,
    kind: entry.kind,
    matchType: 'title',
    taskId: entry.taskId,
    taskListId: entry.taskListId,
    eventId: entry.eventId,
    eventDate: entry.eventDate,
  };
}

//////// 4. Surlignage ////////////////////////////////////////////////////////

// Positions repliées → positions du texte ORIGINAL, regroupées en plages.
function toOriginalRanges(text: string, foldedPositions: number[]): NameRange[] {
  if (foldedPositions.length === 0) return [];
  const { map } = foldWithMap(text);
  const out: NameRange[] = [];
  for (const fp of foldedPositions) {
    const start = map[fp];
    if (start === undefined) continue;
    let end = map[fp + 1] ?? text.length;
    if (end <= start) end = start + 1;
    const last = out[out.length - 1];
    if (last && start <= last.index + last.length) last.length = Math.max(last.length, end - last.index);
    else out.push({ index: start, length: end - start });
  }
  return out;
}

// Positions repliées de la meilleure correspondance de `q` dans `foldedText`
// (sous-chaîne d'abord, sinon lettres dans l'ordre).
function foldedPositionsOf(foldedText: string, q: string, qc: string): number[] {
  const at = foldedText.indexOf(q);
  if (at !== -1) return Array.from({ length: q.length }, (_, i) => at + i);
  return matchSubsequence(foldedText, qc) ?? [];
}

function highlightHit(scored: Scored, q: string, qc: string): NameHit {
  const { item, tier } = scored;
  const { entry } = item;
  const slash = entry.relPath.lastIndexOf('/');
  const folder = slash === -1 ? '' : entry.relPath.slice(0, slash);

  let nameRanges: NameRange[] = [];
  let folderRanges: NameRange[] = [];
  if (tier <= 2 || tier === 4) {
    // Le nom (sans extension) est ce qui est affiché : on surligne dedans.
    let positions = foldedPositionsOf(item.nameKey, q, qc);
    if (positions.length === 0) positions = foldedPositionsOf(item.fileKey, q, qc).filter((p) => p < item.nameKey.length);
    nameRanges = toOriginalRanges(entry.name, positions);
  } else {
    // Correspondance dans le chemin : on répartit entre le dossier (sous-titre)
    // et le nom, par rapport au dernier « / ».
    const positions = foldedPositionsOf(item.pathKey, q, qc);
    if (positions.length > 0) {
      const ranges = toOriginalRanges(entry.relPath, positions);
      const nameStart = slash + 1;
      for (const r of ranges) {
        if (r.index < nameStart) {
          folderRanges.push({ index: r.index, length: Math.min(r.length, folder.length - r.index) });
        }
        const endAbs = r.index + r.length;
        if (endAbs > nameStart) {
          const idx = Math.max(r.index, nameStart) - nameStart;
          const len = Math.min(endAbs - nameStart - idx, entry.name.length - idx);
          if (len > 0) nameRanges.push({ index: idx, length: len });
        }
      }
      folderRanges = folderRanges.filter((r) => r.length > 0);
    }
  }
  return { entry, tier, nameRanges, folderRanges };
}

// Découpe `text` en segments surlignés (même forme que splitMatchSegments).
export function rangesToSegments(text: string, ranges: readonly NameRange[]): { text: string; isMatch: boolean }[] {
  if (ranges.length === 0) return [{ text, isMatch: false }];
  const segments: { text: string; isMatch: boolean }[] = [];
  let cursor = 0;
  for (const { index, length } of ranges) {
    if (index > cursor) segments.push({ text: text.slice(cursor, index), isMatch: false });
    segments.push({ text: text.slice(index, index + length), isMatch: true });
    cursor = index + length;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), isMatch: false });
  return segments;
}
