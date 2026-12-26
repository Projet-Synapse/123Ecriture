import { EditorSelection, Prec, type Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';

import { findTableBlocks } from './liveDecorations';
import {
  cellAtPosition,
  insertRowAfter,
  nextCell,
  parseMarkdownTable,
  previousCell,
  serializeMarkdownTable,
  splitTableRow,
} from './markdownTable';
import { focusTableCellFromEditor, requestCellFocus } from './tableWidget';

// ✒️ 123ECRITURE — lib/editor/tableKeymap.ts — Tab, Entrée et flèches autour des tableaux
//////////////////////////////////////////////////////////////////////////////
//
// Quand le curseur est dans le TEXTE BRUT d'un tableau (mode Source, ou
// tableau en cours de frappe pas encore rendu) :
//   • Tab / Maj+Tab passent à la cellule suivante / précédente (au lieu
//     d'indenter la ligne) ; Tab depuis la dernière cellule ajoute une ligne ;
//   • Entrée crée une nouvelle ligne de tableau sous la ligne courante, avec
//     le bon nombre de cellules (au lieu d'une ligne vide sans barres).
// En mode Intermédiaire, quand le tableau est rendu :
//   • ↓ depuis la ligne juste au-dessus entre dans la première ligne ;
//   • ↑ depuis la ligne juste en dessous entre dans la dernière ligne.
// Hors tableau, ces touches gardent leur comportement habituel.
//
//////////////////////////////////////////////////////////////////////////////

function tableAtCursor(view: EditorView) {
  const sel = view.state.selection.main;
  if (!sel.empty) return null;
  const tables = findTableBlocks(view.state.doc.toString());
  const block = tables.find((t) => sel.head >= t.from && sel.head <= t.to);
  return block ? { block, head: sel.head } : null;
}

function isRendered(view: EditorView, from: number): boolean {
  for (const wrap of Array.from(view.dom.querySelectorAll<HTMLElement>('.cm-md-table'))) {
    try {
      if (view.posAtDOM(wrap) === from) return true;
    } catch {
      // widget détaché
    }
  }
  return false;
}

/** Position de début de la cellule suivante / précédente dans le texte brut. */
function rawCellTarget(source: string, from: number, head: number, direction: 1 | -1): { pos: number; newRow: boolean } {
  const parsed = parseMarkdownTable(source);
  const cell = cellAtPosition(source, from, head);
  if (direction === 1) {
    const next = nextCell(parsed, cell);
    if (next.row >= parsed.rows.length) return { pos: -1, newRow: true };
    return { pos: cellStart(source, from, next.row, next.col), newRow: false };
  }
  const prev = previousCell(parsed, cell);
  if (!prev) return { pos: cellStart(source, from, 0, 0), newRow: false };
  return { pos: cellStart(source, from, prev.row, prev.col), newRow: false };
}

function cellStart(source: string, from: number, row: number, col: number): number {
  const lines = source.split('\n');
  const lineIndex = row === 0 ? 0 : row + 1;
  let offset = from;
  for (let i = 0; i < lineIndex; i += 1) offset += lines[i].length + 1;
  const line = lines[lineIndex] ?? '';
  // Parcourt les barres non échappées.
  const seps: number[] = [];
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '\\') {
      i += 1;
      continue;
    }
    if (line[i] === '|') seps.push(i);
  }
  const leading = line.trimStart().startsWith('|');
  const sepIndex = leading ? col : col - 1;
  let start = sepIndex < 0 ? line.length - line.trimStart().length : (seps[sepIndex] ?? line.length - 1) + 1;
  while (start < line.length && line[start] === ' ') start += 1;
  void splitTableRow;
  return offset + Math.min(start, line.length);
}

function tabInRawTable(view: EditorView, direction: 1 | -1): boolean {
  const at = tableAtCursor(view);
  if (!at) return false;
  if (isRendered(view, at.block.from)) return false;
  const target = rawCellTarget(at.block.source, at.block.from, at.head, direction);
  if (target.newRow) {
    const parsed = parseMarkdownTable(at.block.source);
    const added = insertRowAfter(parsed, parsed.rows.length - 1);
    const next = serializeMarkdownTable(added.table);
    const newFrom = at.block.from;
    view.dispatch({
      changes: { from: at.block.from, to: at.block.to, insert: next },
      selection: { anchor: cellStart(next, newFrom, added.row, 0) },
    });
    return true;
  }
  view.dispatch({ selection: { anchor: target.pos } });
  return true;
}

function enterInRawTable(view: EditorView): boolean {
  const at = tableAtCursor(view);
  if (!at) return false;
  if (isRendered(view, at.block.from)) return false;
  const parsed = parseMarkdownTable(at.block.source);
  const cell = cellAtPosition(at.block.source, at.block.from, at.head);
  const added = insertRowAfter(parsed, cell.row);
  const next = serializeMarkdownTable(added.table);
  view.dispatch({
    changes: { from: at.block.from, to: at.block.to, insert: next },
    selection: { anchor: cellStart(next, at.block.from, added.row, 0) },
    scrollIntoView: true,
  });
  return true;
}

function arrowIntoTable(view: EditorView, direction: 1 | -1): boolean {
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const doc = view.state.doc;
  const line = doc.lineAt(sel.head);
  const tables = findTableBlocks(doc.toString());
  const block =
    direction === 1
      ? tables.find((t) => t.from === line.to + 1)
      : tables.find((t) => t.to === line.from - 1);
  if (!block) return false;
  if (!isRendered(view, block.from)) return false;
  const parsed = parseMarkdownTable(block.source);
  const cell = direction === 1 ? { row: 0, col: 0 } : { row: parsed.rows.length - 1, col: 0 };
  if (!focusTableCellFromEditor(view, block.from, cell, direction === 1 ? 'start' : 'end')) {
    // Le widget n'est pas encore dessiné : demander le focus pour son rendu.
    // (Ne pas le demander quand la cellule a déjà le focus : la demande
    // resterait en attente et serait rejouée au prochain redessin du
    // tableau, replaçant la sélection dedans après un clic ailleurs.)
    requestCellFocus(view, { ...cell, selectAll: false, caret: direction === 1 ? 'start' : 'end' });
    view.dispatch({ selection: EditorSelection.cursor(direction === 1 ? block.from : block.to) });
  }
  return true;
}

/**
 * Clic sur la ligne juste SOUS un tableau rendu, après avoir édité une
 * cellule d'EN-TÊTE : CodeMirror pose alors la sélection à la fin du
 * tableau (block.to, avant le saut de ligne) au lieu du début de la ligne
 * cliquée. Le curseur dessiné reste au bon endroit, mais Retour arrière
 * efface la dernière barre du tableau, et ↑ ne voit plus la ligne sous le
 * tableau. On replace donc une sélection vide posée exactement à block.to
 * au début de la ligne suivante (block.to + 1). En mode Intermédiaire, le
 * tableau rendu ne peut pas recevoir le curseur à cet endroit autrement.
 */
function selectionBelowTable(): Extension {
  return EditorView.updateListener.of((update) => {
    if (!update.selectionSet && !update.docChanged) return;
    const sel = update.state.selection.main;
    if (!sel.empty) return;
    const doc = update.state.doc;
    const block = findTableBlocks(doc.toString()).find((t) => t.to === sel.head);
    if (!block) return;
    if (block.to + 1 > doc.length || doc.sliceString(block.to, block.to + 1) !== '\n') return;
    if (!isRendered(update.view, block.from)) return;
    const view = update.view;
    setTimeout(() => {
      const current = view.state.selection.main;
      if (!current.empty || current.head !== block.to) return;
      if (view.state.doc.sliceString(block.to, block.to + 1) !== '\n') return;
      view.dispatch({ selection: EditorSelection.cursor(block.to + 1) });
    }, 0);
  });
}

export function tableKeymap(): Extension {
  return [
    selectionBelowTable(),
    Prec.high(
    keymap.of([
      { key: 'Tab', run: (view) => tabInRawTable(view, 1) },
      { key: 'Shift-Tab', run: (view) => tabInRawTable(view, -1) },
      { key: 'Enter', run: (view) => enterInRawTable(view) },
      { key: 'ArrowDown', run: (view) => arrowIntoTable(view, 1) },
      { key: 'ArrowUp', run: (view) => arrowIntoTable(view, -1) },
    ]),
    ),
  ];
}
