// ✒️ 123ECRITURE — lib/occurrences/occurrenceMatcher.ts — reconnaissance des occurrences dans le texte
//////////////////////////////////////////////////////////////////////////////
//
// Reconnaît, dans une ligne de texte, les mots-clés des entrées du
// dictionnaire d'occurrences (voir occurrenceModel.ts).
//
// Règles (validées par l'utilisatrice) :
//   • majuscules IGNORÉES, accents et pluriel EXACTS (« Enchanteresse »
//     reconnaît « ENCHANTERESSE », jamais « Enchanteresses » ni
//     « Enchantéresse ») ;
//   • mots ENTIERS seulement (frontières Unicode : lettres accentuées,
//     chiffres, marques combinantes). L'apostrophe sépare (« l'Enchanteresse »
//     → « Enchanteresse ») ; le trait d'union entre deux lettres LIE
//     (« Jean » n'est pas reconnu dans « Pierre-Jean ») ;
//   • expressions de plusieurs mots prises en charge ; si deux mots-clés se
//     chevauchent, le PLUS LONG gagne ;
//   • zones exclues : frontmatter, blocs de code (``` / ~~~), code en ligne,
//     URL, destinations de liens Markdown, balises HTML, embeds ![[…]] et
//     cible d'un [[lien|alias]] (seul le texte affiché compte).
//
// Performance (Galaxy A13, 32 bits) : les mots-clés sont compilés UNE fois
// en une seule expression régulière (alternatives triées du plus long au
// plus court) ; l'appelant ne cherche que dans la ligne utile (curseur) ou
// les lignes visibles.
//
// Module PUR, testé dans occurrenceMatcher.test.ts.
//
// SOMMAIRE :
//   1. Frontières de mots
//   2. Compilation des mots-clés
//   3. Zones exclues (ligne, blocs)
//   4. Recherche dans une ligne / sous le curseur
//
//////////////////////////////////////////////////////////////////////////////

import { effectiveKeywords, type OccurrenceRecord } from './occurrenceModel';

export type OccurrenceMatch = { from: number; to: number; entryId: string; keyword: string };

//////// 1. Frontières de mots ///////////////////////////////////////////////

const WORD_CHAR = /[\p{L}\p{N}\p{M}_]/u;
const HYPHENS = '-\u2010\u2011';

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && ch !== '' && WORD_CHAR.test(ch);
}

// Le caractère juste AVANT `index` prolonge-t-il un mot ? (lettre, ou trait
// d'union précédé d'une lettre : « Pierre-|Jean »).
function continuesWordBefore(text: string, index: number): boolean {
  if (index <= 0) return false;
  const prev = text[index - 1];
  if (isWordChar(prev)) return true;
  // Paire de substitution (émoji, lettre hors BMP) : on regarde le point de code entier.
  if (index >= 2 && /[\uDC00-\uDFFF]/.test(prev) && isWordChar(text.slice(index - 2, index))) return true;
  return HYPHENS.includes(prev) && index >= 2 && isWordChar(text[index - 2]);
}

//////// 2. Compilation des mots-clés ////////////////////////////////////////

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export type OccurrenceMatcher = {
  readonly isEmpty: boolean;
  readonly entries: ReadonlyMap<string, OccurrenceRecord>;
  // Correspondances (sans chevauchement, la plus longue gagne) dans `text`,
  // en ignorant les plages exclues fournies.
  find: (text: string, excluded?: readonly [number, number][]) => OccurrenceMatch[];
};

const keyOf = (s: string) => s.normalize('NFC').toLowerCase();

export function compileOccurrenceMatcher(records: readonly OccurrenceRecord[]): OccurrenceMatcher {
  const entries = new Map<string, OccurrenceRecord>();
  const byKeyword = new Map<string, { entryId: string; keyword: string }>();
  const alternatives = new Set<string>();
  for (const record of records) {
    entries.set(record.id, record);
    for (const keyword of effectiveKeywords(record)) {
      const key = keyOf(keyword);
      if (!key || byKeyword.has(key)) continue; // premier arrivé gagne
      byKeyword.set(key, { entryId: record.id, keyword });
      alternatives.add(keyword.normalize('NFC'));
      // Texte saisi en NFD (accents décomposés, rare mais possible après
      // un copier-coller macOS) : variante décomposée aussi.
      alternatives.add(keyword.normalize('NFD'));
    }
  }
  if (alternatives.size === 0) {
    return { isEmpty: true, entries, find: () => [] };
  }
  const sorted = [...alternatives].sort((a, b) => b.length - a.length);
  // Lookahead : frontière de fin (pas de lettre, ni « -lettre ») ; en cas
  // d'échec, l'alternance retombe sur un mot-clé plus court au même début.
  const source = `(?:${sorted.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}\\p{M}_]|[${HYPHENS}][\\p{L}\\p{N}])`;
  const pattern = new RegExp(source, 'giu');

  const find = (text: string, excluded: readonly [number, number][] = []): OccurrenceMatch[] => {
    if (!text) return [];
    const candidates: OccurrenceMatch[] = [];
    pattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text)) !== null) {
      const from = m.index;
      const to = from + m[0].length;
      pattern.lastIndex = from + 1;
      if (m[0].length === 0) continue;
      if (continuesWordBefore(text, from)) continue;
      const hit = byKeyword.get(keyOf(m[0]));
      if (!hit) continue;
      if (excluded.some(([a, b]) => from < b && to > a)) continue;
      candidates.push({ from, to, entryId: hit.entryId, keyword: hit.keyword });
    }
    if (candidates.length <= 1) return candidates;
    // Chevauchements : le plus long d'abord, puis le plus à gauche.
    candidates.sort((a, b) => b.to - b.from - (a.to - a.from) || a.from - b.from);
    const accepted: OccurrenceMatch[] = [];
    for (const c of candidates) {
      if (accepted.every((a) => c.to <= a.from || c.from >= a.to)) accepted.push(c);
    }
    return accepted.sort((a, b) => a.from - b.from);
  };

  return { isEmpty: false, entries, find };
}

//////// 3. Zones exclues (ligne, blocs) /////////////////////////////////////

const INLINE_EXCLUSIONS: RegExp[] = [
  /(`+)[^`]*?\1/g, // code en ligne
  /!\[\[[^\]\n]*\]\]/g, // embed ![[…]]
  /\]\([^)\n]*\)/g, // destination d'un lien Markdown
  /<[A-Za-z/!][^>\n]*>/g, // balise HTML
  /\b(?:https?:\/\/|ftp:\/\/|mailto:|www\.)[^\s<>()[\]]+/gi, // URL
];

// Plages exclues d'une ligne (code en ligne, URL, cibles de liens…).
export function excludedRangesInLine(line: string): [number, number][] {
  const out: [number, number][] = [];
  for (const re of INLINE_EXCLUSIONS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      out.push([m.index, m.index + m[0].length]);
      if (m[0].length === 0) re.lastIndex += 1;
    }
  }
  // [[cible|alias]] : la cible est exclue, l'alias (texte affiché) reste.
  const wiki = /\[\[([^\]|\n]*)\|[^\]\n]*\]\]/g;
  let w: RegExpExecArray | null;
  while ((w = wiki.exec(line)) !== null) {
    out.push([w.index, w.index + 2 + w[1].length + 1]);
  }
  return out;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

// Lignes (index 0) situées dans le frontmatter ou un bloc de code, en
// parcourant de la ligne 0 jusqu'à `upTo` inclus (au plus `count` lignes).
// Renvoie un tableau de booléens de longueur min(upTo + 1, count).
export function excludedLineFlags(getLine: (index: number) => string, count: number, upTo: number = count - 1): boolean[] {
  const last = Math.min(upTo, count - 1);
  const flags: boolean[] = new Array(Math.max(0, last + 1)).fill(false);
  let i = 0;
  if (count > 0 && getLine(0).trim() === '---') {
    // Frontmatter : jusqu'au `---` / `...` fermant (s'il existe).
    let end = -1;
    for (let j = 1; j < count; j++) {
      const t = getLine(j).trim();
      if (t === '---' || t === '...') {
        end = j;
        break;
      }
    }
    if (end > 0) {
      for (let j = 0; j <= end && j <= last; j++) flags[j] = true;
      i = end + 1;
    }
  }
  let fence: { char: string; size: number } | null = null;
  for (; i <= last; i++) {
    const line = getLine(i);
    const m = FENCE.exec(line);
    if (fence) {
      flags[i] = true;
      if (m && m[1][0] === fence.char && m[1].length >= fence.size && line.trim() === m[1]) fence = null;
    } else if (m) {
      flags[i] = true;
      fence = { char: m[1][0], size: m[1].length };
    }
  }
  return flags;
}

//////// 4. Recherche dans une ligne / sous le curseur ///////////////////////

export function findOccurrencesInLine(matcher: OccurrenceMatcher, line: string): OccurrenceMatch[] {
  if (matcher.isEmpty || !line) return [];
  return matcher.find(line, excludedRangesInLine(line));
}

// Occurrence sous la colonne `column` de la ligne `lineIndex` (curseur
// placé dans le mot ou juste après sa dernière lettre), ou null.
export function findOccurrenceAt(
  matcher: OccurrenceMatcher,
  getLine: (index: number) => string,
  count: number,
  lineIndex: number,
  column: number,
): OccurrenceMatch | null {
  if (matcher.isEmpty || lineIndex < 0 || lineIndex >= count) return null;
  const flags = excludedLineFlags(getLine, count, lineIndex);
  if (flags[lineIndex]) return null;
  const matches = findOccurrencesInLine(matcher, getLine(lineIndex));
  return matches.find((m) => column >= m.from && column <= m.to) ?? null;
}
