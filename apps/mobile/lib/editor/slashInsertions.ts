// ✒️ 123ECRITURE — lib/editor/slashInsertions.ts — insertions de texte des commandes slash (logique pure)
//////////////////////////////////////////////////////////////////////////////
//
// Transformations de texte utilisées par les commandes slash
// (lib/editor/slashCommands.ts) ET par les boutons « Insérer… » épinglables
// de la barre d'outils (lib/editor/notesToolbarActions.ts) : un seul code,
// deux entrées. Même contrat que mdxFormatting.ts : texte + sélection en
// entrée, texte + sélection en sortie, aucune mutation.
//
// Invariants du fichier :
//   • Ce fichier n'importe RIEN de notesToolbarActions.ts (qui l'importe) —
//     pas de cycle.
//   • Un BLOC (tableau, bloc de code, séparateur, callout) occupe ses
//     propres lignes : si le curseur est dans du texte, le bloc passe sur
//     la ligne suivante au lieu de couper la phrase. Le bloc finit toujours
//     par un saut de ligne.
//   • Sur une ligne VIDE (cas normal d'une commande slash : le texte
//     `/xxx` vient d'être retiré), les bascules de préfixe de
//     mdxFormatting (qui ignorent les lignes vides) sont remplacées par une
//     insertion directe du préfixe.
//   • « Séparateur » ne s'écrit jamais collé sous une ligne de texte
//     (`Texte\n---` fait du texte un titre Markdown) : une ligne vide est
//     ajoutée devant. Au tout début d'un fichier il s'écrit `***` (un `---`
//     en première ligne ouvrirait un frontmatter).
//
// SOMMAIRE :
//   1. Utilitaires de ligne
//   2. Blocs (insertBlock, tableau, code, séparateur, callout)
//   3. Insertions en ligne (date, heure, lien interne, occurrence, tag)
//   4. Préfixes de ligne (liste à puces/numérotée, citation, case à cocher)
//
//////////////////////////////////////////////////////////////////////////////

import {
  toggleLinePrefix,
  toggleNumberedList,
  type FormattingResult,
  type Selection,
} from './mdxFormatting';

//////// 1. Utilitaires de ligne ///////////////////////////////////////////////

function lineBounds(text: string, index: number): { lineStart: number; lineEnd: number } {
  const lineStart = index <= 0 ? 0 : text.lastIndexOf('\n', index - 1) + 1; // index 0 : voir mdxFormatting.getLineRange
  const nextBreak = text.indexOf('\n', index);
  return { lineStart, lineEnd: nextBreak === -1 ? text.length : nextBreak };
}

const isBlank = (value: string): boolean => value.trim() === '';

function result(text: string, start: number, end: number = start): FormattingResult {
  return { text, selection: { start, end } };
}

//////// 2. Blocs (insertBlock, tableau, code, séparateur, callout) ///////////////

export type BlockOptions = {
  // Portion du bloc sélectionnée à l'arrivée (décalages dans le bloc) ;
  // absent = curseur juste après le bloc.
  caret?: { start: number; end: number };
  // Exige une ligne vide AVANT le bloc si la ligne précédente a du texte.
  blankBefore?: boolean;
  // Exige une ligne vide APRÈS le bloc si la ligne suivante a du texte.
  blankAfter?: boolean;
};

// Insère `block` (qui doit finir par « \n ») sur ses propres lignes.
export function insertBlock(text: string, selection: Selection, block: string, options: BlockOptions = {}): FormattingResult {
  const start = Math.min(selection.start, selection.end);
  const end = Math.max(selection.start, selection.end);
  const { lineStart } = lineBounds(text, start);
  const { lineEnd } = lineBounds(text, end);
  const before = text.slice(lineStart, start);
  const after = text.slice(end, lineEnd);

  // Début : ligne vide avant le curseur → on remplace toute la ligne ;
  // sinon le bloc passe sur la ligne suivante (espaces de fin retirés).
  let head = isBlank(before) ? text.slice(0, lineStart) : `${text.slice(0, start).replace(/[ \t]+$/, '')}\n`;
  // Fin : plus rien après le curseur sur la ligne → on avale le saut de ligne.
  const tailFrom = isBlank(after) ? Math.min(lineEnd + 1, text.length) : end;
  let tail = text.slice(tailFrom);
  if (!isBlank(after)) tail = tail.replace(/^[ \t]+/, '');

  if (options.blankBefore && head.length > 0) {
    const previous = head.endsWith('\n') ? head.slice(0, -1) : head;
    const previousLine = previous.slice(previous.lastIndexOf('\n') + 1);
    if (!isBlank(previousLine)) head += '\n';
  }
  let padAfter = '';
  if (options.blankAfter && tail.length > 0) {
    const nextLine = tail.slice(0, tail.indexOf('\n') === -1 ? tail.length : tail.indexOf('\n'));
    if (!isBlank(nextLine)) padAfter = '\n';
  }
  const newText = head + block + padAfter + tail;
  if (options.caret) {
    return result(newText, head.length + options.caret.start, head.length + options.caret.end);
  }
  const cursor = head.length + block.length;
  return result(newText, cursor);
}

// Tableau GFM 2 colonnes (même gabarit que la barre d'outils), précédé
// d'une ligne vide ; « Colonne 1 » sélectionné pour taper tout de suite.
export function insertTableBlock(text: string, selection: Selection): FormattingResult {
  // Curseur au milieu d'une ligne de texte : insérer SOUS la ligne entière,
  // sans couper le mot (même règle que le bouton ▦, insertTable).
  const selEnd = Math.max(selection.start, selection.end);
  const breakAfter = text.indexOf('\n', selEnd);
  const endOfLine = breakAfter === -1 ? text.length : breakAfter;
  if (text.slice(selEnd, endOfLine).trim() !== '') selection = { start: endOfLine, end: endOfLine };
  const block = '| Colonne 1 | Colonne 2 |\n| --- | --- |\n| Valeur | Valeur |\n';
  return insertBlock(text, selection, block, { caret: { start: 2, end: 11 }, blankBefore: true, blankAfter: true });
}

// Bloc de code : curseur dans le bloc, entre les deux clôtures.
export function insertCodeBlock(text: string, selection: Selection): FormattingResult {
  return insertBlock(text, selection, '```\n\n```\n', { caret: { start: 4, end: 4 } });
}

// Séparateur (règle horizontale) — voir l'invariant du fichier.
export function insertSeparator(text: string, selection: Selection): FormattingResult {
  const start = Math.min(selection.start, selection.end);
  const atFileStart = isBlank(text.slice(0, start)) ;
  return insertBlock(text, selection, atFileStart ? '***\n' : '---\n', { blankBefore: true, blankAfter: true });
}

// Callout Obsidian (`> [!type] Titre`) — lu par l'aperçu vivant et la
// lecture (lib/editor/liveDecorations.ts, parseCallout). Le titre est
// sélectionné pour être remplacé en tapant.
export type CalloutType = 'note' | 'info' | 'tip' | 'warning' | 'danger';

export function insertCallout(text: string, selection: Selection, type: CalloutType = 'note'): FormattingResult {
  const header = `> [!${type}] `;
  const block = `${header}Titre\n> Texte\n`;
  return insertBlock(text, selection, block, { caret: { start: header.length, end: header.length + 'Titre'.length } });
}

//////// 3. Insertions en ligne (date, heure, lien interne, occurrence, tag) //////

function insertInline(text: string, selection: Selection, value: string, caret?: { start: number; end: number }): FormattingResult {
  const start = Math.min(selection.start, selection.end);
  const end = Math.max(selection.start, selection.end);
  const newText = text.slice(0, start) + value + text.slice(end);
  if (caret) return result(newText, start + caret.start, start + caret.end);
  return result(newText, start + value.length);
}

const pad2 = (value: number): string => String(value).padStart(2, '0');

// Date LOCALE au format ISO (AAAA-MM-JJ) — celui du calendrier et des
// propriétés de date de l'appli.
export function formatSlashDate(now: Date): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function formatSlashTime(now: Date): string {
  return `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
}

export function insertDate(text: string, selection: Selection, now: Date = new Date()): FormattingResult {
  return insertInline(text, selection, formatSlashDate(now));
}

export function insertTime(text: string, selection: Selection, now: Date = new Date()): FormattingResult {
  return insertInline(text, selection, formatSlashTime(now));
}

// `[[]]`, curseur entre les crochets (l'autocomplétion des notes prend le relais).
export function insertWikilinkSkeleton(text: string, selection: Selection): FormattingResult {
  return insertInline(text, selection, '[[]]', { start: 2, end: 2 });
}

// `{{}}`, curseur entre les accolades (autocomplétion des occurrences).
export function insertOccurrenceSkeleton(text: string, selection: Selection): FormattingResult {
  return insertInline(text, selection, '{{}}', { start: 2, end: 2 });
}

// `#tag` avec « tag » sélectionné.
export function insertTagSkeleton(text: string, selection: Selection): FormattingResult {
  return insertInline(text, selection, '#tag', { start: 1, end: 4 });
}

//////// 4. Préfixes de ligne (listes, citation, case à cocher) /////////////////////

function lineIsEmpty(text: string, index: number): boolean {
  const { lineStart, lineEnd } = lineBounds(text, index);
  return isBlank(text.slice(lineStart, lineEnd));
}

// Ligne vide → préfixe inséré directement ; sinon bascule habituelle.
function prefixOrToggle(text: string, selection: Selection, prefix: string, toggle: (t: string, s: Selection) => FormattingResult): FormattingResult {
  if (selection.start === selection.end && lineIsEmpty(text, selection.start)) {
    const { lineStart, lineEnd } = lineBounds(text, selection.start);
    // L'indentation de la ligne vide (liste imbriquée) est conservée.
    const indent = text.slice(lineStart, lineEnd);
    const newText = text.slice(0, lineStart) + indent + prefix + text.slice(lineEnd);
    return result(newText, lineStart + indent.length + prefix.length);
  }
  return toggle(text, selection);
}

export function applyBulletList(text: string, selection: Selection): FormattingResult {
  return prefixOrToggle(text, selection, '- ', (t, s) => toggleLinePrefix(t, s, '- '));
}

export function applyNumberedList(text: string, selection: Selection): FormattingResult {
  return prefixOrToggle(text, selection, '1. ', toggleNumberedList);
}

export function applyQuote(text: string, selection: Selection): FormattingResult {
  return prefixOrToggle(text, selection, '> ', (t, s) => toggleLinePrefix(t, s, '> '));
}

const LIST_MARKER = /^(\s*)(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/;

// Case à cocher `- [ ] ` : une puce/un numéro/une case déjà présents sur la
// ligne sont REMPLACÉS (jamais `- [ ] - texte`) ; une case déjà là est conservée.
export function applyChecklist(text: string, selection: Selection): FormattingResult {
  const { lineStart, lineEnd } = lineBounds(text, selection.start);
  const line = text.slice(lineStart, lineEnd);
  if (/^\s*[-*+]\s+\[[ xX]\]\s/.test(line)) return result(text, selection.start, selection.end);
  const indent = LIST_MARKER.exec(line)?.[1] ?? /^\s*/.exec(line)?.[0] ?? '';
  const body = line.replace(LIST_MARKER, '').slice(LIST_MARKER.test(line) ? 0 : indent.length);
  const newLine = `${indent}- [ ] ${body}`;
  const newText = text.slice(0, lineStart) + newLine + text.slice(lineEnd);
  // Curseur : en fin de ligne si la ligne était vide, sinon décalé du préfixe.
  const cursor = isBlank(line) ? lineStart + newLine.length : selection.start + (newLine.length - line.length);
  return result(newText, cursor);
}
