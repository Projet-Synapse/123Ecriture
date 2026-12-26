// ✒️ 123ECRITURE — lib/editor/mdxFormatting.ts — transformations de texte de la barre de formatage
//////////////////////////////////////////////////////////////////////////////
//
// Fonctions pures de transformation de texte pour la barre de formatage
// de l'éditeur MDX (components/NotesScreen.tsx). Volontairement séparées
// du composant pour rester testables sans React Native.
//
// Invariants du fichier :
//   • Aucune fonction ne mute son entrée : chacune renvoie un nouveau
//     texte ET la nouvelle sélection, prêts à être appliqués d'un seul
//     coup côté éditeur.
//   • Les lignes vides ne sont jamais préfixées (listes, citations).
//   • Une bascule détecte d'abord si TOUTES les lignes non vides portent
//     déjà le préfixe : dans ce cas elle le retire, sinon elle l'ajoute.
//
// SOMMAIRE :
//   1. Types et bornes de ligne
//   2. Mise en forme en ligne (wrapSelection, toggleWrap, applyHeading)
//   3. Blocs et listes en bascule (toggleLinePrefix, toggleNumberedList)
//   4. Insertions (insertLink, insertTable)
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Types et bornes de ligne //////////////////////////////////////////

export type Selection = { start: number; end: number };
export type FormattingResult = { text: string; selection: Selection };

function getLineRange(text: string, index: number): { lineStart: number; lineEnd: number } {
  // index 0 : lastIndexOf('\n', -1) lit quand même text[0] — une première
  // ligne VIDE suivie de texte faisait viser la 2e ligne.
  const lineStart = index <= 0 ? 0 : text.lastIndexOf('\n', index - 1) + 1;
  const nextBreak = text.indexOf('\n', index);
  const lineEnd = nextBreak === -1 ? text.length : nextBreak;
  return { lineStart, lineEnd };
}

//////// 2. Mise en forme en ligne (wrapSelection, applyHeading) ///////////////

// Entoure la sélection d'un marqueur (ex. **gras**, _italique_, `code`).
// Sans sélection, insère juste une paire de marqueurs avec le curseur entre
// les deux, prêt à taper.
export function wrapSelection(text: string, selection: Selection, marker: string): FormattingResult {
  const { start, end } = selection;
  const selected = text.slice(start, end);
  const newText = text.slice(0, start) + marker + selected + marker + text.slice(end);

  if (selected.length > 0) {
    return { text: newText, selection: { start: start + marker.length, end: end + marker.length } };
  }
  const cursor = start + marker.length;
  return { text: newText, selection: { start: cursor, end: cursor } };
}

// BASCULE d'une mise en forme à marqueurs ouvrant/fermant (barré `~~…~~`,
// souligné `<u>…</u>`) :
//   • sélection déjà entourée (marqueurs juste autour, ou inclus au début
//     et à la fin de la sélection) → marqueurs retirés ;
//   • curseur sans sélection DANS une zone marquée de la ligne → la zone
//     est démarquée ;
//   • sinon → marqueurs ajoutés (curseur entre les deux s'il n'y a pas de
//     sélection, prêt à taper).
export function toggleWrap(text: string, selection: Selection, open: string, close: string): FormattingResult {
  const start = Math.min(selection.start, selection.end);
  const end = Math.max(selection.start, selection.end);
  const selected = text.slice(start, end);
  // 1. Marqueurs juste autour de la sélection.
  if (text.slice(start - open.length, start) === open && text.slice(end, end + close.length) === close) {
    return {
      text: text.slice(0, start - open.length) + selected + text.slice(end + close.length),
      selection: { start: start - open.length, end: end - open.length },
    };
  }
  // 2. Marqueurs inclus dans la sélection.
  if (selected.length >= open.length + close.length && selected.startsWith(open) && selected.endsWith(close)) {
    const inner = selected.slice(open.length, selected.length - close.length);
    return { text: text.slice(0, start) + inner + text.slice(end), selection: { start, end: start + inner.length } };
  }
  // 3. Curseur dans une zone marquée de la ligne.
  if (start === end) {
    const { lineStart, lineEnd } = getLineRange(text, start);
    const line = text.slice(lineStart, lineEnd);
    let from = line.indexOf(open);
    while (from !== -1) {
      const to = line.indexOf(close, from + open.length);
      if (to === -1) break;
      const absFrom = lineStart + from;
      const absTo = lineStart + to + close.length;
      if (start >= absFrom + open.length && start <= absTo - close.length) {
        const inner = line.slice(from + open.length, to);
        return {
          text: text.slice(0, absFrom) + inner + text.slice(absTo),
          selection: { start: start - open.length, end: start - open.length },
        };
      }
      from = line.indexOf(open, to + close.length);
    }
  }
  // 4. Ajout.
  return {
    text: text.slice(0, start) + open + selected + close + text.slice(end),
    selection: { start: start + open.length, end: end + open.length },
  };
}

// Applique un titre Markdown (# / ## / ###) sur la ligne courante,
// remplaçant un éventuel titre déjà présent plutôt que de l'empiler.
export function applyHeading(text: string, selection: Selection, level: 1 | 2 | 3 | 4 | 5 | 6): FormattingResult {
  const { lineStart, lineEnd } = getLineRange(text, selection.start);
  const line = text.slice(lineStart, lineEnd);
  const stripped = line.replace(/^#{1,6}\s*/, '');
  const newLine = `${'#'.repeat(level)} ${stripped}`;
  const newText = text.slice(0, lineStart) + newLine + text.slice(lineEnd);
  const delta = newLine.length - line.length;
  return {
    text: newText,
    selection: { start: selection.start + delta, end: selection.end + delta },
  };
}

//////// 3. Blocs et listes en bascule (toggleLinePrefix, toggleNumberedList) //

// Ajoute (ou retire, en bascule) un préfixe (ex. "- ", "> ") sur chaque
// ligne couverte par la sélection — les lignes vides ne sont pas touchées.
export function toggleLinePrefix(text: string, selection: Selection, prefix: string): FormattingResult {
  const { lineStart } = getLineRange(text, selection.start);
  const { lineEnd } = getLineRange(text, Math.max(selection.end - 1, selection.start));
  const block = text.slice(lineStart, lineEnd);
  const lines = block.split('\n');
  const nonEmpty = lines.filter((line) => line.length > 0);
  const alreadyPrefixed = nonEmpty.length > 0 && nonEmpty.every((line) => line.startsWith(prefix));

  const newLines = lines.map((line) => {
    if (line.length === 0) return line;
    return alreadyPrefixed ? line.slice(prefix.length) : `${prefix}${line}`;
  });
  const newBlock = newLines.join('\n');
  const newText = text.slice(0, lineStart) + newBlock + text.slice(lineEnd);
  const delta = newBlock.length - block.length;

  return {
    text: newText,
    selection: {
      start: selection.start + (alreadyPrefixed ? -prefix.length : prefix.length),
      end: selection.end + delta,
    },
  };
}

// Liste numérotée : comme toggleLinePrefix, mais avec une vraie
// numérotation incrémentale (1. 2. 3. …) plutôt qu'un préfixe fixe.
export function toggleNumberedList(text: string, selection: Selection): FormattingResult {
  const { lineStart } = getLineRange(text, selection.start);
  const { lineEnd } = getLineRange(text, Math.max(selection.end - 1, selection.start));
  const block = text.slice(lineStart, lineEnd);
  const lines = block.split('\n');
  const numbered = /^\d+\.\s/;
  const nonEmpty = lines.filter((line) => line.length > 0);
  const alreadyNumbered = nonEmpty.length > 0 && nonEmpty.every((line) => numbered.test(line));

  let counter = 1;
  const newLines = lines.map((line) => {
    if (line.length === 0) return line;
    if (alreadyNumbered) return line.replace(numbered, '');
    const newLine = `${counter}. ${line}`;
    counter += 1;
    return newLine;
  });
  const newBlock = newLines.join('\n');
  const newText = text.slice(0, lineStart) + newBlock + text.slice(lineEnd);
  const delta = newBlock.length - block.length;

  return {
    text: newText,
    selection: { start: selection.start, end: selection.end + delta },
  };
}

//////// 4. Insertions (insertLink, insertTable) ///////////////////////////////

// Insère un lien Markdown. Avec une sélection, elle devient le texte du
// lien ; sinon un texte par défaut est inséré. Dans les deux cas, "url"
// finit sélectionné pour que l'utilisateur·rice puisse taper l'adresse
// directement.
export function insertLink(text: string, selection: Selection): FormattingResult {
  const { start, end } = selection;
  const selected = text.slice(start, end);
  const label = selected.length > 0 ? selected : 'texte du lien';
  const markdown = `[${label}](url)`;
  const newText = text.slice(0, start) + markdown + text.slice(end);
  const urlStart = start + label.length + 3; // "[" + label + "]("
  const urlEnd = urlStart + 3; // "url"
  return { text: newText, selection: { start: urlStart, end: urlEnd } };
}

// Insère un gabarit de tableau Markdown (GFM) — 2 colonnes, 1 ligne de
// données. Le tableau occupe toujours ses propres lignes : si le curseur est
// au milieu d'une ligne de texte, il est inséré SOUS cette ligne (sans couper
// le mot). « Colonne 1 » est sélectionné pour être remplacé en tapant, comme
// avec la commande /tableau.
export function insertTable(text: string, selection: Selection): FormattingResult {
  const start = Math.min(selection.start, selection.end);
  const end = Math.max(selection.start, selection.end);
  const table = '| Colonne 1 | Colonne 2 |\n| --- | --- |\n| Valeur | Valeur |';
  const lineStart = start <= 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
  const nextBreak = text.indexOf('\n', end);
  const lineEnd = nextBreak === -1 ? text.length : nextBreak;
  const before = text.slice(lineStart, start);
  const after = text.slice(end, lineEnd);
  let head: string;
  let tail: string;
  if (before.trim() === '' && after.trim() === '') {
    // Ligne vide : le tableau la remplace.
    head = text.slice(0, lineStart);
    tail = text.slice(lineEnd);
  } else if (before.trim() === '') {
    // Début d'une ligne de texte : le tableau passe au-dessus.
    head = text.slice(0, lineStart);
    tail = '\n' + text.slice(lineStart);
  } else {
    // Milieu ou fin d'une ligne : le tableau passe sous la ligne entière.
    head = text.slice(0, lineEnd) + '\n';
    tail = nextBreak === -1 ? '' : text.slice(lineEnd);
  }
  if (head.length > 0 && !head.endsWith('\n\n')) head += '\n';
  const rest = tail.startsWith('\n') ? tail.slice(1) : tail;
  const padAfter = rest.length > 0 && rest.trim() !== '' && !rest.startsWith('\n') ? '\n' : '';
  const newText = head + table + '\n' + padAfter + tail;
  const col = head.length + 2; // « | »
  return { text: newText, selection: { start: col, end: col + 'Colonne 1'.length } };
}

//////// 5. Alignement des paragraphes (applyAlignment) ////////////////////////
//
// Markdown n'a pas d'alignement : on enveloppe le PARAGRAPHE entier dans
// du HTML compris par Obsidian et par l'appli (aperçu, live preview) :
//   <p align="center">Texte du paragraphe</p>
// Une seule forme pour les quatre alignements (`align` accepte left,
// center, right et justify dans les navigateurs/Obsidian). Règles :
//   • la sélection (même une partie de ligne) vise le(s) paragraphe(s)
//     entier(s) qui la contiennent (blocs séparés par une ligne vide) ;
//   • « gauche » RETIRE l'enveloppe (alignement par défaut) ;
//   • changer d'alignement REMPLACE l'enveloppe existante (aussi la forme
//     `<div style="text-align: …">…</div>`), jamais d'imbrication ;
//   • titres, listes, citations, tableaux, blocs de code et autre HTML ne
//     sont pas enveloppés (le HTML casserait leur syntaxe Markdown).

export type TextAlignment = 'left' | 'center' | 'right' | 'justify';

const ALIGN_VALUES = 'left|center|right|justify';
const ALIGNED_P = new RegExp(`^<p align="(${ALIGN_VALUES})">([\\s\\S]*)</p>$`);
const ALIGNED_DIV = new RegExp(`^<div style="text-align:\\s*(${ALIGN_VALUES});?\\s*">([\\s\\S]*)</div>$`);

// Enveloppe d'alignement d'un paragraphe : alignement + bornes du contenu.
export function parseAlignedBlock(
  block: string,
): { align: TextAlignment; innerFrom: number; innerTo: number } | null {
  for (const re of [ALIGNED_P, ALIGNED_DIV]) {
    const match = re.exec(block);
    if (match) {
      const innerFrom = block.indexOf('>') + 1;
      return { align: match[1] as TextAlignment, innerFrom, innerTo: innerFrom + match[2].length };
    }
  }
  return null;
}

function isAlignableParagraph(block: string): boolean {
  const first = block.split('\n')[0];
  return !/^\s{0,3}(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||`{3,}|~{3,}|<|\$\$|---\s*$)/.test(first);
}

export function applyAlignment(text: string, selection: Selection, align: TextAlignment): FormattingResult {
  const lines = text.split('\n');
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  const lineOf = (pos: number) => {
    let index = 0;
    while (index + 1 < starts.length && starts[index + 1] <= pos) index += 1;
    return index;
  };
  const blank = (index: number) => lines[index].trim() === '';
  const selStart = Math.min(selection.start, selection.end);
  const selEnd = Math.max(selection.start, selection.end);
  let first = lineOf(selStart);
  // Fin de sélection en tout début de ligne : cette ligne n'est pas visée.
  let last = lineOf(selEnd > selStart && starts[lineOf(selEnd)] === selEnd ? selEnd - 1 : selEnd);
  while (first > 0 && !blank(first - 1) && !blank(first)) first -= 1;
  while (last + 1 < lines.length && !blank(last + 1) && !blank(last)) last += 1;

  // Paragraphes [début, fin] (indices de lignes) dans la zone.
  const paragraphs: [number, number][] = [];
  for (let index = first; index <= last; index += 1) {
    if (blank(index)) continue;
    let end = index;
    while (end + 1 <= last && !blank(end + 1)) end += 1;
    paragraphs.push([index, end]);
    index = end;
  }

  // Remplacements (en décalages absolus), puis report de la sélection.
  const edits: { from: number; to: number; insert: string; oldInnerFrom: number; openLength: number; innerLength: number }[] = [];
  for (const [startLine, endLine] of paragraphs) {
    const from = starts[startLine];
    const to = starts[endLine] + lines[endLine].length;
    const block = text.slice(from, to);
    const wrapped = parseAlignedBlock(block);
    if (!wrapped && !isAlignableParagraph(block)) continue;
    const inner = wrapped ? block.slice(wrapped.innerFrom, wrapped.innerTo) : block;
    const open = align === 'left' ? '' : `<p align="${align}">`;
    const insert = align === 'left' ? inner : `${open}${inner}</p>`;
    if (insert === block) continue;
    edits.push({
      from,
      to,
      insert,
      oldInnerFrom: from + (wrapped ? wrapped.innerFrom : 0),
      openLength: open.length,
      innerLength: inner.length,
    });
  }
  if (edits.length === 0) return { text, selection };

  const mapPos = (pos: number) => {
    let delta = 0;
    for (const edit of edits) {
      if (pos > edit.to) delta += edit.insert.length - (edit.to - edit.from);
      else if (pos >= edit.from) {
        // Dans le paragraphe : même position dans le CONTENU (bornée).
        const relative = Math.min(edit.innerLength, Math.max(0, pos - edit.oldInnerFrom));
        return edit.from + delta + edit.openLength + relative;
      }
    }
    return pos + delta;
  };

  let out = '';
  let cursor = 0;
  for (const edit of edits) {
    out += text.slice(cursor, edit.from) + edit.insert;
    cursor = edit.to;
  }
  out += text.slice(cursor);
  return { text: out, selection: { start: mapPos(selection.start), end: mapPos(selection.end) } };
}
