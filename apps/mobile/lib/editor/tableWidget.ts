import { EditorView, WidgetType } from '@codemirror/view';

import { findTableBlocks } from './liveDecorations';
import {
  cellAtPosition,
  cellRanges,
  deleteColumn,
  deleteRow,
  insertColumnAfter,
  insertRowAfter,
  nextCell,
  parseMarkdownTable,
  previousCell,
  serializeMarkdownTable,
  setCell,
  setColumnAlign,
  type ColumnAlign,
  type ParsedTable,
  type TableCellRef,
} from './markdownTable';

// ✒️ 123ECRITURE — lib/editor/tableWidget.ts — tableau Markdown ÉDITABLE du mode Intermédiaire
//////////////////////////////////////////////////////////////////////////////
//
// Le tableau rendu reste affiché pendant qu'on l'édite (façon tableur) :
//   • un clic simple dans une cellule permet d'y écrire ; la cellule montre
//     alors son texte Markdown, et retrouve sa mise en forme en la quittant ;
//   • une petite barre d'outils apparaît au-dessus du tableau actif :
//     + / − ligne, + / − colonne, alignement de la colonne ; le clic droit
//     sur une cellule ouvre le même choix en menu ;
//   • Tab / Maj+Tab passent à la cellule suivante / précédente, Entrée
//     descend d'une ligne (et en crée une au besoin), Échap rend la main à
//     l'éditeur sous le tableau.
// Chaque modification réécrit le tableau en Markdown standard dans la note
// (annulable par Ctrl+Z), via lib/editor/markdownTable.ts.
//
//////////////////////////////////////////////////////////////////////////////

export type TableWidgetColors = {
  accent: string;
  surface: string;
  border: string;
  textMuted: string;
};

export type TableWidgetCallbacks = {
  onOpenWikilink?: (target: string) => void;
};

type PendingFocus = TableCellRef & { selectAll: boolean; caret: 'start' | 'end' | 'keep' };

const pendingFocus = new WeakMap<EditorView, PendingFocus>();
const activeCell = new WeakMap<EditorView, TableCellRef>();

const TABLE_CLASS = 'cm-md-table';

/** Demande à placer le curseur dans une cellule au prochain rendu du tableau. */
export function requestCellFocus(view: EditorView, cell: PendingFocus): void {
  pendingFocus.set(view, cell);
}

export function getActiveCell(view: EditorView): TableCellRef | null {
  return activeCell.get(view) ?? null;
}

function isEditable(view: EditorView): boolean {
  return view.state.facet(EditorView.editable);
}

/** Bloc de tableau qui commence à la position du widget. */
function blockAt(view: EditorView, dom: HTMLElement): { from: number; to: number; source: string } | null {
  let pos: number;
  try {
    pos = view.posAtDOM(dom);
  } catch {
    return null;
  }
  const tables = findTableBlocks(view.state.doc.toString());
  return tables.find((t) => t.from === pos) ?? tables.find((t) => pos >= t.from && pos <= t.to) ?? null;
}

function cellElement(wrap: HTMLElement, row: number, col: number): HTMLElement | null {
  return wrap.querySelector<HTMLElement>('[data-row="' + row + '"][data-col="' + col + '"]');
}

function readCellText(cell: HTMLElement): string {
  return (cell.textContent ?? '').replace(/\u00a0/g, ' ');
}

function caretOffset(cell: HTMLElement): number | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!cell.contains(range.endContainer)) return null;
  const pre = range.cloneRange();
  pre.selectNodeContents(cell);
  pre.setEnd(range.endContainer, range.endOffset);
  return pre.toString().length;
}

function setCaretOffset(cell: HTMLElement, offset: number): void {
  const sel = window.getSelection();
  if (!sel) return;
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  let remaining = offset;
  let node = walker.nextNode();
  while (node) {
    const len = node.textContent?.length ?? 0;
    if (remaining <= len) {
      const range = document.createRange();
      range.setStart(node, remaining);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
    remaining -= len;
    node = walker.nextNode();
  }
  placeCaret(cell, 'end');
}

function placeCaret(cell: HTMLElement, where: 'start' | 'end' | 'all'): void {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(cell);
  if (where === 'start') range.collapse(true);
  if (where === 'end') range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

function caretAtStart(cell: HTMLElement): boolean {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return true;
  const range = sel.getRangeAt(0);
  if (!range.collapsed) return false;
  const pre = range.cloneRange();
  pre.selectNodeContents(cell);
  pre.setEnd(range.startContainer, range.startOffset);
  return pre.toString().length === 0;
}

function caretAtEnd(cell: HTMLElement): boolean {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return true;
  const range = sel.getRangeAt(0);
  if (!range.collapsed) return false;
  const post = range.cloneRange();
  post.selectNodeContents(cell);
  post.setStart(range.endContainer, range.endOffset);
  return post.toString().length === 0;
}

//////////////////////////////////////////////////////////////////////////////
// Rendu de la mise en forme DANS une cellule (gras, italique, barré,
// souligné <u>, code, liens, [[liens internes]]). Volontairement simple :
// pas de HTML injecté, tout passe par des nœuds texte.
//////////////////////////////////////////////////////////////////////////////

const INLINE = new RegExp(
  '(\`[^\`]+\`)' +
    '|(\\[\\[([^\\]|]+)(?:\\|([^\\]]+))?\\]\\])' +
    '|(!?\\[([^\\]]*)\\]\\(([^)\\s]+)(?:\\s+"[^"]*")?\\))' +
    '|(\\*\\*([^*]+)\\*\\*)' +
    '|(~~([^~]+)~~)' +
    '|(<u>([\\s\\S]*?)<\\/u>)' +
    '|(\\*([^*\\s][^*]*)\\*)' +
    '|(__([^_]+)__)' +
    '|(^|[^\\w])_([^_\\s][^_]*)_(?![\\w])',
  'g',
);

export function renderCellInline(
  target: HTMLElement,
  text: string,
  colors: TableWidgetColors,
  callbacks: TableWidgetCallbacks,
): void {
  target.textContent = '';
  appendInline(target, text, colors, callbacks);
  void callbacks;
}

function appendInline(target: HTMLElement, text: string, colors: TableWidgetColors, callbacks: TableWidgetCallbacks): void {
  let last = 0;
  // Regex PROPRE à chaque appel : le rendu est récursif (gras dans un lien…),
  // et un lastIndex partagé entre l'appel parent et l'appel imbriqué
  // relancerait la recherche au début sans fin.
  const inline = new RegExp(INLINE.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = inline.exec(text)) !== null) {
    let start = m.index;
    if (m[20] !== undefined) {
      // groupe de préfixe du souligné _..._ : le préfixe reste du texte.
      target.appendChild(document.createTextNode(text.slice(last, start) + m[20]));
      last = start;
      start = start + m[20].length;
    } else if (start > last) {
      target.appendChild(document.createTextNode(text.slice(last, start)));
    }
    if (m[1]) {
      const code = document.createElement('code');
      code.textContent = m[1].slice(1, -1);
      code.style.fontFamily = 'monospace';
      code.style.backgroundColor = colors.textMuted + '22';
      code.style.borderRadius = '3px';
      code.style.padding = '0 3px';
      target.appendChild(code);
    } else if (m[2]) {
      const link = document.createElement('span');
      link.textContent = m[4] ?? m[3];
      link.style.color = colors.accent;
      link.style.textDecoration = 'underline';
      target.appendChild(link);
    } else if (m[5]) {
      const link = document.createElement('span');
      link.textContent = m[5].startsWith('!') ? m[6] || m[7] : m[6];
      link.style.color = colors.accent;
      link.style.textDecoration = 'underline';
      target.appendChild(link);
    } else if (m[8]) {
      const b = document.createElement('strong');
      appendInline(b, m[9], colors, callbacks);
      target.appendChild(b);
    } else if (m[10]) {
      const s = document.createElement('s');
      appendInline(s, m[11], colors, callbacks);
      target.appendChild(s);
    } else if (m[12]) {
      const u = document.createElement('u');
      appendInline(u, m[13], colors, callbacks);
      target.appendChild(u);
    } else if (m[14]) {
      const i = document.createElement('em');
      appendInline(i, m[15], colors, callbacks);
      target.appendChild(i);
    } else if (m[16]) {
      const b = document.createElement('strong');
      appendInline(b, m[17], colors, callbacks);
      target.appendChild(b);
    } else if (m[18] !== undefined) {
      const i = document.createElement('em');
      appendInline(i, m[19], colors, callbacks);
      target.appendChild(i);
    }
    last = m.index + m[0].length;
    if (m[0].length === 0) inline.lastIndex += 1;
  }
  if (last < text.length) target.appendChild(document.createTextNode(text.slice(last)));
  for (const node of Array.from(target.childNodes)) {
    if (node.nodeType !== Node.TEXT_NODE || !/<br\s*\/?>/i.test(node.textContent ?? '')) continue;
    const parts = (node.textContent ?? '').split(/<br\s*\/?>/i);
    const frag = document.createDocumentFragment();
    parts.forEach((part, i) => {
      if (i > 0) frag.appendChild(document.createElement('br'));
      frag.appendChild(document.createTextNode(part));
    });
    target.replaceChild(frag, node);
  }
}

//////////////////////////////////////////////////////////////////////////////
// Widget
//////////////////////////////////////////////////////////////////////////////

export class EditableTableWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly colors: TableWidgetColors,
    readonly callbacks: TableWidgetCallbacks = {},
  ) {
    super();
  }

  eq(other: EditableTableWidget): boolean {
    // Comparaison par VALEUR des couleurs : l'objet colors peut être recréé à
    // chaque rendu React ; comparer les références redessinait le tableau à
    // chaque transaction.
    return (
      other.source === this.source &&
      other.colors.accent === this.colors.accent &&
      other.colors.surface === this.colors.surface &&
      other.colors.border === this.colors.border &&
      other.colors.textMuted === this.colors.textMuted
    );
  }

  ignoreEvent(): boolean {
    return true;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = TABLE_CLASS;
    wrap.style.display = 'block';
    wrap.style.position = 'relative';
    wrap.style.padding = '2px 0';
    wrap.style.margin = '4px 0';
    this.build(wrap, view);
    this.scheduleFocus(wrap, view);
    return wrap;
  }

  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    if (!(dom instanceof HTMLElement) || dom.className !== TABLE_CLASS) return false;
    this.build(dom, view);
    this.scheduleFocus(dom, view);
    return true;
  }

  private scheduleFocus(wrap: HTMLElement, view: EditorView): void {
    const pending = pendingFocus.get(view);
    let target: PendingFocus | null = pending ?? null;
    if (!target) {
      const block = blockAt(view, wrap);
      const sel = view.state.selection.main;
      const focused = wrap.contains(document.activeElement);
      if (block && !focused && sel.from >= block.from && sel.from <= block.to && view.hasFocus) {
        const cell = cellAtPosition(block.source, block.from, sel.from);
        target = { ...cell, selectAll: sel.from !== sel.to, caret: 'end' };
      }
    }
    if (!target) return;
    pendingFocus.delete(view);
    const focus = target;
    const apply = () => {
      if (!wrap.isConnected) return;
      const cell = cellElement(wrap, focus.row, focus.col) ?? cellElement(wrap, 0, 0);
      if (!cell) return;
      cell.focus();
      if (focus.selectAll) placeCaret(cell, 'all');
      else if (focus.caret !== 'keep') placeCaret(cell, focus.caret);
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(apply);
    else setTimeout(apply, 0);
  }

  private build(wrap: HTMLElement, view: EditorView): void {
    // L'écouteur « focusout » est posé une seule fois sur le DOM du widget et
    // garde l'instance d'origine : this.source peut donc être périmé après
    // des modifications. On relit la source actuelle dans le document.
    const source = blockAt(view, wrap)?.source ?? this.source;
    const table = parseMarkdownTable(source);
    const colors = this.colors;
    const editable = isEditable(view);
    const activeEl =
      document.activeElement instanceof HTMLElement && wrap.contains(document.activeElement) && document.activeElement.dataset.row !== undefined
        ? document.activeElement
        : null;
    const active = activeEl ? activeCell.get(view) ?? null : null;
    const activeText = activeEl ? readCellText(activeEl) : null;
    const savedCaret = activeEl ? caretOffset(activeEl) : null;
    const hadSelection = activeEl ? !(window.getSelection()?.getRangeAt(0).collapsed ?? true) : false;

    // Écriture dans la cellule active : le tableau ne change pas de forme.
    // On garde alors la cellule (et son curseur de saisie) intacte, et on ne
    // redessine que les autres cellules — sinon chaque lettre tapée
    // détruirait le curseur, et la composition (accents, IME) serait cassée.
    const existing = wrap.querySelector('table');
    if (existing && activeEl && active) {
      const shape = Array.from(existing.querySelectorAll<HTMLElement>('[data-row]'));
      if (shape.length === table.rows.length * table.columns) {
        for (const c of shape) {
          const r = Number(c.dataset.row);
          const k = Number(c.dataset.col);
          c.style.textAlign = table.aligns[k] ?? 'left';
          if (r === active.row && k === active.col) continue;
          renderCellInline(c, table.rows[r]?.[k] ?? '', colors, this.callbacks);
        }
        wrap.dataset.source = source;
        return;
      }
    }

    wrap.textContent = '';
    wrap.dataset.source = source;

    const tools = document.createElement('div');
    tools.className = 'cm-md-table-tools';
    tools.style.display = active && editable ? 'flex' : 'none';
    tools.style.flexWrap = 'wrap';
    tools.style.gap = '4px';
    tools.style.margin = '0 0 4px';
    tools.style.fontSize = '0.85em';
    wrap.appendChild(tools);

    const scroller = document.createElement('div');
    scroller.style.overflowX = 'auto';
    wrap.appendChild(scroller);

    const el = document.createElement('table');
    el.style.borderCollapse = 'collapse';
    el.style.width = '100%';
    el.style.margin = '0';
    scroller.appendChild(el);

    const makeCell = (row: number, col: number, tag: 'th' | 'td') => {
      const cell = document.createElement(tag);
      cell.dataset.row = String(row);
      cell.dataset.col = String(col);
      cell.style.border = '1px solid ' + colors.border;
      cell.style.padding = '5px 8px';
      cell.style.minWidth = '3em';
      cell.style.verticalAlign = 'top';
      cell.style.textAlign = table.aligns[col] ?? 'left';
      if (tag === 'th') {
        cell.style.fontWeight = '700';
        cell.style.backgroundColor = colors.accent + '14';
      }
      const isActive = active !== null && active.row === row && active.col === col;
      if (editable) {
        cell.setAttribute('contenteditable', 'true');
        cell.setAttribute('spellcheck', 'false');
        cell.style.outline = 'none';
        cell.style.cursor = 'text';
      }
      if (isActive && activeText !== null) {
        cell.textContent = activeText;
        cell.style.boxShadow = 'inset 0 0 0 2px ' + colors.accent;
      } else {
        renderCellInline(cell, table.rows[row]?.[col] ?? '', colors, this.callbacks);
      }
      this.attachCell(cell, wrap, view, row, col);
      return cell;
    };

    table.rows.forEach((_, row) => {
      const tr = document.createElement('tr');
      for (let col = 0; col < table.columns; col += 1) tr.appendChild(makeCell(row, col, row === 0 ? 'th' : 'td'));
      el.appendChild(tr);
    });

    if (activeEl && active) {
      const again = cellElement(wrap, active.row, active.col);
      if (again) {
        again.textContent = activeText ?? '';
        again.focus();
        if (hadSelection) placeCaret(again, 'all');
        else if (savedCaret !== null) setCaretOffset(again, savedCaret);
      }
    }

    if (editable) {
      this.buildTools(tools, wrap, view);
      if (!wrap.dataset.wired) {
        wrap.dataset.wired = '1';
        wrap.addEventListener('focusout', () => {
          setTimeout(() => {
            if (!wrap.isConnected || wrap.contains(document.activeElement)) return;
            if (document.querySelector('.cm-md-table-menu')) return;
            this.commitActive(wrap, view);
            activeCell.delete(view);
            this.build(wrap, view);
          }, 0);
        });
      }
    }
  }

  private commitActive(wrap: HTMLElement, view: EditorView): boolean {
    const current = activeCell.get(view);
    if (!current) return false;
    const focused = wrap.querySelector<HTMLElement>('[data-row]:focus');
    const target = focused ?? cellElement(wrap, current.row, current.col);
    if (!target) return false;
    const row = Number(target.dataset.row);
    const col = Number(target.dataset.col);
    const block = blockAt(view, wrap);
    if (!block) return false;
    const parsed = parseMarkdownTable(block.source);
    const text = readCellText(target);
    if ((parsed.rows[row]?.[col] ?? '') === text.trim()) return false;
    const next = serializeMarkdownTable(setCell(parsed, row, col, text));
    view.dispatch({ changes: { from: block.from, to: block.to, insert: next }, userEvent: 'input.type' });
    return true;
  }

  private applyStructure(
    wrap: HTMLElement,
    view: EditorView,
    transform: (table: ParsedTable, current: TableCellRef) => { table: ParsedTable; focus: TableCellRef } | null,
  ): void {
    const current = activeCell.get(view) ?? { row: 0, col: 0 };
    this.commitActive(wrap, view);
    const block = blockAt(view, wrap);
    if (!block) return;
    const result = transform(parseMarkdownTable(block.source), current);
    if (!result) return;
    const focus = {
      row: Math.max(0, Math.min(result.focus.row, result.table.rows.length - 1)),
      col: Math.max(0, Math.min(result.focus.col, result.table.columns - 1)),
    };
    activeCell.set(view, focus);
    pendingFocus.set(view, { ...focus, selectAll: false, caret: 'end' });
    const next = serializeMarkdownTable(result.table);
    if (next !== block.source) {
      view.dispatch({ changes: { from: block.from, to: block.to, insert: next }, userEvent: 'input' });
    } else {
      pendingFocus.delete(view);
      cellElement(wrap, focus.row, focus.col)?.focus();
    }
  }

  private buildTools(tools: HTMLElement, wrap: HTMLElement, view: EditorView): void {
    const colors = this.colors;
    const button = (label: string, title: string, action: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = title;
      b.setAttribute('aria-label', title);
      b.tabIndex = -1;
      b.style.border = '1px solid ' + colors.border;
      b.style.background = colors.surface;
      b.style.color = 'inherit';
      b.style.borderRadius = '4px';
      b.style.padding = '1px 6px';
      b.style.cursor = 'pointer';
      b.style.fontSize = 'inherit';
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', (e) => {
        e.preventDefault();
        action();
      });
      tools.appendChild(b);
    };
    const actions = tableActions(this, wrap, view);
    button('+ Ligne', 'Ajouter une ligne en dessous', actions.addRow);
    button('− Ligne', 'Supprimer la ligne', actions.deleteRow);
    button('+ Colonne', 'Ajouter une colonne à droite', actions.addColumn);
    button('− Colonne', 'Supprimer la colonne', actions.deleteColumn);
    const sep = document.createElement('span');
    sep.style.width = '6px';
    tools.appendChild(sep);
    button('⇤', 'Aligner la colonne à gauche', () => actions.align('left'));
    button('↔', 'Centrer la colonne', () => actions.align('center'));
    button('⇥', 'Aligner la colonne à droite', () => actions.align('right'));
  }

  runStructure = (
    wrap: HTMLElement,
    view: EditorView,
    transform: (table: ParsedTable, current: TableCellRef) => { table: ParsedTable; focus: TableCellRef } | null,
  ) => this.applyStructure(wrap, view, transform);

  private attachCell(cell: HTMLElement, wrap: HTMLElement, view: EditorView, row: number, col: number): void {
    const colors = this.colors;
    cell.addEventListener('focus', () => {
      const previous = activeCell.get(view);
      if (previous && (previous.row !== row || previous.col !== col)) this.commitActive(wrap, view);
      activeCell.set(view, { row, col });
      const block = blockAt(view, wrap);
      if (block) {
        const parsed = parseMarkdownTable(block.source);
        const raw = parsed.rows[row]?.[col] ?? '';
        if (cell.getAttribute('contenteditable') === 'true' && cell.textContent !== raw) cell.textContent = raw;
        const range = cellRanges(block.source, block.from).find((r) => r.row === row && r.col === col);
        if (range) view.dispatch({ selection: { anchor: range.from, head: range.to } });
      }
      cell.style.boxShadow = 'inset 0 0 0 2px ' + colors.accent;
      const tools = wrap.querySelector<HTMLElement>('.cm-md-table-tools');
      if (tools && isEditable(view)) tools.style.display = 'flex';
    });

    cell.addEventListener('input', () => {
      activeCell.set(view, { row, col });
      this.commitActive(wrap, view);
    });

    cell.addEventListener('paste', (event) => {
      const text = event.clipboardData?.getData('text/plain');
      if (text === undefined) return;
      event.preventDefault();
      document.execCommand('insertText', false, text.replace(/\s*\n\s*/g, ' '));
    });

    cell.addEventListener('keydown', (event) => {
      const key = event.key;
      const block = blockAt(view, wrap);
      const parsed = block ? parseMarkdownTable(block.source) : null;
      if (!parsed) return;
      const move = (target: TableCellRef | null, selectAll = true) => {
        event.preventDefault();
        if (!target) return;
        this.commitActive(wrap, view);
        const dest = cellElement(wrap, target.row, target.col);
        if (dest) {
          dest.focus();
          placeCaret(dest, selectAll ? 'all' : 'end');
        }
      };
      if (key === 'Tab') {
        event.preventDefault();
        if (event.shiftKey) {
          move(previousCell(parsed, { row, col }));
          return;
        }
        const next = nextCell(parsed, { row, col });
        if (next.row >= parsed.rows.length) {
          this.applyStructure(wrap, view, (t) => {
            const r = insertRowAfter(t, t.rows.length - 1);
            return { table: r.table, focus: { row: r.row, col: 0 } };
          });
          return;
        }
        move(next);
        return;
      }
      if (key === 'Enter') {
        event.preventDefault();
        this.commitActive(wrap, view);
        const fresh = blockAt(view, wrap);
        const t = fresh ? parseMarkdownTable(fresh.source) : parsed;
        if (row + 1 < t.rows.length) {
          const dest = cellElement(wrap, row + 1, col);
          if (dest) {
            dest.focus();
            placeCaret(dest, 'all');
          }
          return;
        }
        const lastRow = t.rows[t.rows.length - 1] ?? [];
        if (row > 0 && lastRow.every((c) => c.trim() === '')) {
          this.leaveTable(wrap, view, true);
          return;
        }
        this.applyStructure(wrap, view, (table) => {
          const r = insertRowAfter(table, row);
          return { table: r.table, focus: { row: r.row, col } };
        });
        return;
      }
      if (key === 'Escape') {
        event.preventDefault();
        this.leaveTable(wrap, view, false);
        return;
      }
      if (key === 'ArrowRight' && caretAtEnd(cell) && !(col === parsed.columns - 1 && row === parsed.rows.length - 1)) {
        move(nextCell(parsed, { row, col }), false);
        return;
      }
      if (key === 'ArrowLeft' && caretAtStart(cell)) {
        const prev = previousCell(parsed, { row, col });
        if (prev) move(prev, false);
        return;
      }
      if (key === 'ArrowDown' && row + 1 < parsed.rows.length) {
        move({ row: row + 1, col }, false);
        return;
      }
      if (key === 'ArrowUp' && row > 0) {
        move({ row: row - 1, col }, false);
        return;
      }
      if (key === 'ArrowDown' && row + 1 >= parsed.rows.length) {
        event.preventDefault();
        this.leaveTable(wrap, view, false, 'after');
        return;
      }
      if (key === 'ArrowUp' && row === 0) {
        event.preventDefault();
        this.leaveTable(wrap, view, false, 'before');
      }
    });

    cell.addEventListener('contextmenu', (event) => {
      if (!isEditable(view)) return;
      event.preventDefault();
      cell.focus();
      activeCell.set(view, { row, col });
      openTableMenu(wrap, view, event.clientX, event.clientY, this, colors);
    });
  }

  private leaveTable(wrap: HTMLElement, view: EditorView, removeIfEmptyLast: boolean, where: 'after' | 'before' = 'after'): void {
    this.commitActive(wrap, view);
    const block = blockAt(view, wrap);
    if (!block) return;
    let to = block.to;
    if (removeIfEmptyLast) {
      const t = parseMarkdownTable(block.source);
      const last = t.rows[t.rows.length - 1] ?? [];
      if (t.rows.length > 1 && last.every((c) => c.trim() === '')) {
        const next = serializeMarkdownTable(deleteRow(t, t.rows.length - 1));
        view.dispatch({ changes: { from: block.from, to: block.to, insert: next } });
        to = block.from + next.length;
      }
    }
    activeCell.delete(view);
    const doc = view.state.doc;
    if (where === 'before') {
      view.dispatch({ selection: { anchor: Math.max(0, block.from - 1) } });
    } else if (to >= doc.length) {
      view.dispatch({ changes: { from: doc.length, insert: '\n' }, selection: { anchor: doc.length + 1 } });
    } else {
      view.dispatch({ selection: { anchor: to + 1 } });
    }
    view.focus();
  }
}

type Actions = {
  addRow: () => void;
  deleteRow: () => void;
  addColumn: () => void;
  deleteColumn: () => void;
  align: (align: ColumnAlign) => void;
};

function tableActions(widget: EditableTableWidget, wrap: HTMLElement, view: EditorView): Actions {
  return {
    addRow: () =>
      widget.runStructure(wrap, view, (t, cur) => {
        const r = insertRowAfter(t, cur.row);
        return { table: r.table, focus: { row: r.row, col: cur.col } };
      }),
    deleteRow: () =>
      widget.runStructure(wrap, view, (t, cur) => {
        if (cur.row === 0) return null;
        return { table: deleteRow(t, cur.row), focus: { row: Math.max(0, cur.row - 1), col: cur.col } };
      }),
    addColumn: () =>
      widget.runStructure(wrap, view, (t, cur) => {
        const r = insertColumnAfter(t, cur.col);
        return { table: r.table, focus: { row: cur.row, col: r.col } };
      }),
    deleteColumn: () =>
      widget.runStructure(wrap, view, (t, cur) => ({
        table: deleteColumn(t, cur.col),
        focus: { row: cur.row, col: Math.max(0, Math.min(cur.col, t.columns - 2)) },
      })),
    align: (align) => widget.runStructure(wrap, view, (t, cur) => ({ table: setColumnAlign(t, cur.col, align), focus: cur })),
  };
}

function openTableMenu(
  wrap: HTMLElement,
  view: EditorView,
  x: number,
  y: number,
  widget: EditableTableWidget,
  colors: TableWidgetColors,
): void {
  document.querySelectorAll('.cm-md-table-menu').forEach((m) => m.remove());
  const menu = document.createElement('div');
  menu.className = 'cm-md-table-menu';
  menu.style.position = 'fixed';
  menu.style.left = x + 'px';
  menu.style.top = y + 'px';
  menu.style.zIndex = '1000';
  menu.style.background = colors.surface;
  menu.style.border = '1px solid ' + colors.border;
  menu.style.borderRadius = '6px';
  menu.style.padding = '4px';
  menu.style.boxShadow = '0 4px 14px rgba(0,0,0,0.18)';
  menu.style.display = 'flex';
  menu.style.flexDirection = 'column';
  menu.style.minWidth = '220px';
  menu.style.fontSize = '0.9em';
  const actions = tableActions(widget, wrap, view);
  const item = (label: string, run: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.textAlign = 'left';
    b.style.border = 'none';
    b.style.background = 'transparent';
    b.style.color = 'inherit';
    b.style.padding = '5px 8px';
    b.style.cursor = 'pointer';
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => {
      e.preventDefault();
      menu.remove();
      run();
    });
    menu.appendChild(b);
  };
  item('Ajouter une ligne en dessous', actions.addRow);
  item('Supprimer la ligne', actions.deleteRow);
  item('Ajouter une colonne à droite', actions.addColumn);
  item('Supprimer la colonne', actions.deleteColumn);
  item('Aligner la colonne à gauche', () => actions.align('left'));
  item('Centrer la colonne', () => actions.align('center'));
  item('Aligner la colonne à droite', () => actions.align('right'));
  document.body.appendChild(menu);
  const close = (e: Event) => {
    if (e.target instanceof Node && menu.contains(e.target)) return;
    menu.remove();
    document.removeEventListener('mousedown', close, true);
    document.removeEventListener('keydown', close, true);
  };
  setTimeout(() => {
    document.addEventListener('mousedown', close, true);
    document.addEventListener('keydown', close, true);
  }, 0);
}

/** Place le curseur dans une cellule d'un tableau rendu, depuis l'éditeur. */
export function focusTableCellFromEditor(view: EditorView, blockFrom: number, cell: TableCellRef, caret: 'start' | 'end'): boolean {
  for (const wrap of Array.from(view.dom.querySelectorAll<HTMLElement>('.' + TABLE_CLASS))) {
    const block = blockAt(view, wrap);
    if (!block || block.from !== blockFrom) continue;
    const target = cellElement(wrap, cell.row, cell.col);
    if (!target) continue;
    target.focus();
    placeCaret(target, caret);
    return true;
  }
  return false;
}
