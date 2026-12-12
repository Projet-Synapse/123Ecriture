// ✒️ 123ECRITURE — lib/mentions/mentionScan.ts — repérer et lier les mentions non liées dans UNE note
//////////////////////////////////////////////////////////////////////////////
//
// Une « mention non liée » est un mot (mot-clé d'une occurrence, titre ou
// alias d'une note) écrit EN TEXTE BRUT dans une note, sans être déjà un
// lien. On la reconnaît avec le MÊME reconnaisseur que l'éditeur
// (lib/occurrences/occurrenceMatcher.ts : casse ignorée, accents et pluriel
// exacts, mots entiers, expressions de plusieurs mots, le plus long gagne),
// en ignorant en plus tout ce qui est déjà un lien ou n'est pas du texte :
//   • frontmatter, blocs de code (``` / ~~~), code en ligne, URL, balises
//     HTML, commentaires HTML <!-- … -->, embeds ![[…]] ;
//   • {{occurrence}} (déjà liée), [[lien]] ET son texte affiché
//     [[cible|texte]], [texte](adresse) en entier ;
//   • #tags.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN/Electron), testé dans
//     mentionScan.test.ts. Ne lit ni n'écrit rien : il transforme du texte.
//   • `linkMentions` RE-ANALYSE le texte qu'on lui donne (jamais d'positions
//     périmées) et renvoie le texte inchangé si la mention désignée n'y est
//     plus : aucun remplacement « à l'aveugle ».
//   • La casse d'origine est conservée : `{{Texte}}` si le texte écrit est le
//     nom de l'occurrence (à la casse près, la reconnaissance des {{mots}} est
//     insensible à la casse), sinon `{{Nom}}` (le texte affiché devient le
//     nom, voir la limite dans la description de la PR) ; pour une note,
//     `[[Titre]]` si le texte est exactement le titre, sinon
//     `[[Titre|texte d'origine]]` (avec `\|` dans une ligne de tableau).
//
// SOMMAIRE :
//   1. Termes → reconnaisseur
//   2. Zones exclues supplémentaires
//   3. Analyse d'une note
//   4. Remplacement
//
//////////////////////////////////////////////////////////////////////////////

import {
  compileOccurrenceMatcher,
  excludedLineFlags,
  excludedRangesInLine,
  type OccurrenceMatcher,
} from '../occurrences/occurrenceMatcher';

//////// 1. Termes → reconnaisseur ////////////////////////////////////////////

export type MentionTarget = { id: string; name: string; keywords: readonly string[] };

export function compileMentionMatcher(target: MentionTarget): OccurrenceMatcher {
  return compileOccurrenceMatcher([{ id: target.id, word: target.name, description: '', createdAt: '', keywords: [...target.keywords] }]);
}

//////// 2. Zones exclues supplémentaires //////////////////////////////////////

const LINK_EXCLUSIONS: RegExp[] = [
  /\{\{[^}\n]*\}\}/g, // {{occurrence}} déjà liée
  /\[\[[^\]\n]*\]\]/g, // [[lien]] en entier (cible ET texte affiché)
  /\[[^\]\n]*\]\([^)\n]*\)/g, // [texte](adresse) en entier
  /<!--.*?-->/g, // commentaire HTML sur une ligne
];
const TAG = /(^|[^\p{L}\p{N}&_])(#[\p{L}\p{N}_/-]+)/gu;
const INLINE_CODE = /(`+)[^`]*?\1/g;

function linkExclusions(line: string): [number, number][] {
  const out: [number, number][] = [];
  for (const re of LINK_EXCLUSIONS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      out.push([m.index, m.index + m[0].length]);
      if (m[0].length === 0) re.lastIndex += 1;
    }
  }
  TAG.lastIndex = 0;
  let t: RegExpExecArray | null;
  while ((t = TAG.exec(line)) !== null) {
    const from = t.index + t[1].length;
    out.push([from, from + t[2].length]);
  }
  return out;
}

// La plage [from, to) de `line` est-elle une mention NON liée (hors
// {{occurrence}}, [[lien]], [texte](url), #tag, code en ligne, URL…) ? Même
// règle que findMentions — utilisée par la suggestion de lien sous le
// curseur (lib/editor/occurrencePreview.ts).
export function isUnlinkedSpan(line: string, from: number, to: number): boolean {
  for (const [a, b] of [...excludedRangesInLine(line), ...linkExclusions(line)]) {
    if (from < b && to > a) return false;
  }
  return true;
}

//////// 3. Analyse d'une note /////////////////////////////////////////////////

export type Mention = {
  // Rang de la mention dans la note (0, 1, 2…), dans l'ordre du texte.
  ordinal: number;
  line: number;
  start: number;
  end: number;
  // Texte tel qu'il est écrit (casse d'origine).
  text: string;
  // Mot-clé reconnu (tel que défini).
  keyword: string;
  inTable: boolean;
};

export type MentionExcerpt = { before: string; match: string; after: string; ordinal: number; line: number; start: number };

export const EXCERPT_CONTEXT = 48;
export const MAX_EXCERPTS_PER_NOTE = 20;

// Toutes les mentions non liées de `content` (positions dans le texte).
export function findMentions(content: string, matcher: OccurrenceMatcher): Mention[] {
  if (matcher.isEmpty || !content) return [];
  const lines = content.split('\n');
  const flags = excludedLineFlags((i) => lines[i], lines.length);
  const out: Mention[] = [];
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineStart = offset;
    offset += line.length + 1;
    if (flags[i] || !line) continue;
    // Chemin rapide : la plupart des lignes ne contiennent rien.
    if (matcher.find(line).length === 0) continue;
    const found = matcher.find(line, [...excludedRangesInLine(line), ...linkExclusions(line)]);
    if (found.length === 0) continue;
    const inTable = line.trimStart().startsWith('|');
    for (const f of found) {
      out.push({
        ordinal: out.length,
        line: i,
        start: lineStart + f.from,
        end: lineStart + f.to,
        text: line.slice(f.from, f.to),
        keyword: f.keyword,
        inTable,
      });
    }
  }
  return out;
}

// Nombre de `{{nom}}` (déjà liés) pour ce nom, hors code et frontmatter.
export function countLinkedOccurrences(content: string, name: string): number {
  const key = name.normalize('NFC').toLowerCase().trim();
  if (!key || !content.includes('{{')) return 0;
  const lines = content.split('\n');
  const flags = excludedLineFlags((i) => lines[i], lines.length);
  let count = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (flags[i] || !line.includes('{{')) continue;
    const code: [number, number][] = [];
    INLINE_CODE.lastIndex = 0;
    let c: RegExpExecArray | null;
    while ((c = INLINE_CODE.exec(line)) !== null) code.push([c.index, c.index + c[0].length]);
    const re = /\{\{([^}\n]*)\}\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      if (code.some(([a, b]) => m && m.index >= a && m.index < b)) continue;
      if (m[1].normalize('NFC').toLowerCase().trim() === key) count += 1;
    }
  }
  return count;
}

export type NoteScan = {
  // Nombre total de mentions non liées.
  count: number;
  // Extraits (les premiers seulement).
  excerpts: MentionExcerpt[];
  // Nombre de {{nom}} déjà présents (occurrences seulement, sinon 0).
  linked: number;
};

export function excerptOf(content: string, mention: Mention): MentionExcerpt {
  const lineStart = content.lastIndexOf('\n', mention.start - 1) + 1;
  let lineEnd = content.indexOf('\n', mention.end);
  if (lineEnd < 0) lineEnd = content.length;
  const from = Math.max(lineStart, mention.start - EXCERPT_CONTEXT);
  const to = Math.min(lineEnd, mention.end + EXCERPT_CONTEXT);
  const clean = (s: string) => s.replace(/\s+/g, ' ');
  return {
    before: (from > lineStart ? '…' : '') + clean(content.slice(from, mention.start)).trimStart(),
    match: mention.text,
    after: clean(content.slice(mention.end, to)).trimEnd() + (to < lineEnd ? '…' : ''),
    ordinal: mention.ordinal,
    line: mention.line,
    start: mention.start,
  };
}

export function scanNote(content: string, matcher: OccurrenceMatcher, linkedName?: string): NoteScan {
  const mentions = findMentions(content, matcher);
  return {
    count: mentions.length,
    excerpts: mentions.slice(0, MAX_EXCERPTS_PER_NOTE).map((m) => excerptOf(content, m)),
    linked: linkedName ? countLinkedOccurrences(content, linkedName) : 0,
  };
}

//////// 4. Remplacement ///////////////////////////////////////////////////////

const sameName = (a: string, b: string) => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();

// Texte qui remplace une mention d'occurrence.
export function occurrenceReplacement(name: string, text: string): string {
  return sameName(name, text) ? `{{${text.normalize('NFC')}}}` : `{{${name}}}`;
}

// Texte qui remplace une mention de note. `target` : ce qu'on écrit dans
// [[…]] (le nom de la note, ou son chemin sans extension si le nom est
// ambigu) ; `title` : le titre de la note.
export function noteReplacement(target: string, title: string, text: string, inTable: boolean): string {
  const exact = text.normalize('NFC') === title.normalize('NFC');
  if (exact && target === title) return `[[${target}]]`;
  return `[[${target}${inTable ? '\\|' : '|'}${text}]]`;
}

export type LinkSelector = { ordinal: number; start: number; text: string };

// Remplace les mentions (toutes, ou celle désignée) ; renvoie le nouveau
// texte et le nombre de remplacements. Désignée mais introuvable (la note a
// changé entre-temps) : texte inchangé, count 0.
export function linkMentions(
  content: string,
  matcher: OccurrenceMatcher,
  replacementFor: (mention: Mention) => string,
  only?: LinkSelector,
): { content: string; count: number } {
  let mentions = findMentions(content, matcher);
  if (only) {
    const hit =
      mentions.find((m) => m.start === only.start && m.text === only.text) ??
      mentions.find((m) => m.ordinal === only.ordinal && m.text === only.text);
    mentions = hit ? [hit] : [];
  }
  if (mentions.length === 0) return { content, count: 0 };
  let out = '';
  let cursor = 0;
  for (const m of mentions) {
    out += content.slice(cursor, m.start) + replacementFor(m);
    cursor = m.end;
  }
  out += content.slice(cursor);
  return { content: out, count: mentions.length };
}
