// ✒️ 123ECRITURE — lib/editor/markdownTable.ts — modèle pur des tableaux Markdown (GFM)
//////////////////////////////////////////////////////////////////////////////
//
// Lecture / écriture des tableaux Markdown des notes, SANS DOM : découpage
// des cellules (en respectant les barres échappées \|), alignement des
// colonnes, et opérations d'édition (modifier une cellule, ajouter ou
// supprimer une ligne ou une colonne, aligner une colonne, naviguer d'une
// cellule à l'autre). Le widget de tableau éditable du mode Intermédiaire
// (lib/editor/tableWidget.ts) et les raccourcis Tab / Entrée
// (lib/editor/tableKeymap.ts) s'appuient dessus.
//
// Invariants :
//   • Le texte produit est un tableau Markdown STANDARD (barres en début et
//     fin de ligne, ligne de séparation), lisible dans Obsidian.
//   • Une barre échappée \| appartient au contenu de la cellule, jamais à
//     la séparation (contrairement à un simple split('|')).
//   • Réécrire un tableau ne touche QUE ce tableau : le reste de la note
//     est conservé tel quel.
//
//////////////////////////////////////////////////////////////////////////////

export type ColumnAlign = 'left' | 'center' | 'right' | null;

export type ParsedTable = {
  /** rows[0] = en-tête ; rows[1..] = lignes de données. Cellules déséchappées (\| → |), sans espaces autour. */
  rows: string[][];
  aligns: ColumnAlign[];
  columns: number;
};

/** Cellule d'un tableau repérée dans le document. */
export type TableCellRef = { row: number; col: number };

const DELIMITER_CELL = /^\s*(:)?(-+)(:)?\s*$/;

/** Découpe une ligne de tableau en cellules (barres échappées \| conservées dans la cellule). */
export function splitTableRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith('|')) text = text.slice(1);
  // Barre finale non échappée.
  if (text.endsWith('|') && !/(^|[^\\])(\\\\)*\\\|$/.test(text)) text = text.slice(0, -1);
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\' && text[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (ch === '\\' && text[i + 1] === '\\') {
      current += '\\\\';
      i += 1;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function alignOf(delimiterCell: string): ColumnAlign {
  const m = DELIMITER_CELL.exec(delimiterCell);
  if (!m) return null;
  if (m[1] && m[3]) return 'center';
  if (m[3]) return 'right';
  if (m[1]) return 'left';
  return null;
}

/** Lit un tableau (source = lignes jointes par \n, comme findTableBlocks). */
export function parseMarkdownTable(source: string): ParsedTable {
  const lines = source.split('\n');
  const header = splitTableRow(lines[0] ?? '');
  const delimiter = lines.length > 1 ? splitTableRow(lines[1]) : [];
  const body = lines.slice(2).map(splitTableRow);
  const columns = Math.max(1, header.length, delimiter.length, ...body.map((r) => r.length));
  const pad = (row: string[]): string[] => {
    const out = row.slice(0, columns);
    while (out.length < columns) out.push('');
    return out;
  };
  const aligns: ColumnAlign[] = [];
  for (let c = 0; c < columns; c += 1) aligns.push(c < delimiter.length ? alignOf(delimiter[c]) : null);
  return { rows: [pad(header), ...body.map(pad)], aligns, columns };
}

/** Échappe le contenu d'une cellule pour l'écrire dans le tableau. */
export function escapeTableCell(text: string): string {
  return text
    .replace(/\r?\n/g, ' ')
    .replace(/\\(?=\|)/g, '\\\\')
    .replace(/\|/g, '\\|')
    .trim();
}

function delimiterFor(align: ColumnAlign): string {
  if (align === 'center') return ':---:';
  if (align === 'right') return '---:';
  if (align === 'left') return ':---';
  return '---';
}

/** Écrit un tableau Markdown standard. */
export function serializeMarkdownTable(table: ParsedTable): string {
  const line = (cells: string[]) => `| ${cells.map((c) => escapeTableCell(c)).join(' | ')} |`.replace(/\|  \|/g, '| |');
  const out = [line(table.rows[0] ?? [])];
  out.push(`| ${table.aligns.map(delimiterFor).join(' | ')} |`);
  for (const row of table.rows.slice(1)) out.push(line(row));
  return out.join('\n');
}

function clone(table: ParsedTable): ParsedTable {
  return { rows: table.rows.map((r) => r.slice()), aligns: table.aligns.slice(), columns: table.columns };
}

export function setCell(table: ParsedTable, row: number, col: number, text: string): ParsedTable {
  const next = clone(table);
  if (row < 0 || row >= next.rows.length || col < 0 || col >= next.columns) return next;
  next.rows[row][col] = text.replace(/\r?\n/g, ' ').trim();
  return next;
}

/** Insère une ligne de données vide. `afterRow` = 0 pour l'en-tête (insertion juste sous l'en-tête). */
export function insertRowAfter(table: ParsedTable, afterRow: number): { table: ParsedTable; row: number } {
  const next = clone(table);
  const at = Math.min(Math.max(afterRow + 1, 1), next.rows.length);
  next.rows.splice(at, 0, Array.from({ length: next.columns }, () => ''));
  return { table: next, row: at };
}

/** Supprime une ligne de données (l'en-tête, ligne 0, n'est jamais supprimé). */
export function deleteRow(table: ParsedTable, row: number): ParsedTable {
  const next = clone(table);
  if (row <= 0 || row >= next.rows.length) return next;
  next.rows.splice(row, 1);
  return next;
}

/** Insère une colonne vide à droite de `afterCol`. */
export function insertColumnAfter(table: ParsedTable, afterCol: number): { table: ParsedTable; col: number } {
  const next = clone(table);
  const at = Math.min(Math.max(afterCol + 1, 0), next.columns);
  for (const row of next.rows) row.splice(at, 0, '');
  next.aligns.splice(at, 0, null);
  next.columns += 1;
  return { table: next, col: at };
}

/** Supprime une colonne (jamais la dernière restante). */
export function deleteColumn(table: ParsedTable, col: number): ParsedTable {
  const next = clone(table);
  if (next.columns <= 1 || col < 0 || col >= next.columns) return next;
  for (const row of next.rows) row.splice(col, 1);
  next.aligns.splice(col, 1);
  next.columns -= 1;
  return next;
}

export function setColumnAlign(table: ParsedTable, col: number, align: ColumnAlign): ParsedTable {
  const next = clone(table);
  if (col < 0 || col >= next.columns) return next;
  next.aligns[col] = align;
  return next;
}

/** Cellule suivante (ordre de lecture). Depuis la dernière cellule : nouvelle ligne (à créer par l'appelant, row = rows.length). */
export function nextCell(table: ParsedTable, cell: TableCellRef): TableCellRef {
  if (cell.col + 1 < table.columns) return { row: cell.row, col: cell.col + 1 };
  return { row: cell.row + 1, col: 0 };
}

/** Cellule précédente ; null depuis la toute première. */
export function previousCell(table: ParsedTable, cell: TableCellRef): TableCellRef | null {
  if (cell.col > 0) return { row: cell.row, col: cell.col - 1 };
  if (cell.row > 0) return { row: cell.row - 1, col: table.columns - 1 };
  return null;
}

/**
 * Position, dans le document, de chaque cellule d'un tableau commençant à
 * `tableFrom`. Sert à placer le curseur CodeMirror dans la cellule éditée
 * (pour que la mise en forme de la barre d'outils s'applique à elle).
 */
export function cellRanges(source: string, tableFrom: number): { row: number; col: number; from: number; to: number }[] {
  const out: { row: number; col: number; from: number; to: number }[] = [];
  const lines = source.split('\n');
  let offset = tableFrom;
  let rowIndex = 0;
  lines.forEach((line, lineIndex) => {
    if (lineIndex !== 1) {
      // Barres séparatrices non échappées.
      const seps: number[] = [];
      for (let i = 0; i < line.length; i += 1) {
        if (line[i] === '\\') {
          i += 1;
          continue;
        }
        if (line[i] === '|') seps.push(i);
      }
      const contentStart = line.length - line.trimStart().length;
      const contentEnd = line.trimEnd().length; // exclu
      const startsWithPipe = line[contentStart] === '|';
      const endsWithPipe = contentEnd > 0 && line[contentEnd - 1] === '|' && seps.includes(contentEnd - 1);
      const inner = seps.filter((p) => !(startsWithPipe && p === contentStart) && !(endsWithPipe && p === contentEnd - 1));
      const bounds: { from: number; to: number }[] = [];
      let segStart = startsWithPipe ? contentStart + 1 : contentStart;
      for (const p of inner) {
        bounds.push({ from: segStart, to: p });
        segStart = p + 1;
      }
      bounds.push({ from: segStart, to: endsWithPipe ? contentEnd - 1 : contentEnd });
      bounds.forEach((b, col) => {
        const raw = line.slice(b.from, b.to);
        const lead = raw.length - raw.trimStart().length;
        const from = offset + Math.min(b.from + lead, b.to);
        const to = Math.max(from, offset + b.to - (raw.length - raw.trimEnd().length));
        out.push({ row: rowIndex, col, from, to });
      });
      rowIndex += 1;
    }
    offset += line.length + 1;
  });
  return out;
}

/** Cellule contenant la position `pos` (ou la plus proche sur la même ligne). */
export function cellAtPosition(source: string, tableFrom: number, pos: number): TableCellRef {
  const ranges = cellRanges(source, tableFrom);
  if (ranges.length === 0) return { row: 0, col: 0 };
  const exact = ranges.find((r) => pos >= r.from && pos <= r.to);
  if (exact) return { row: exact.row, col: exact.col };
  // Même ligne source : cellule dont le début est juste avant pos.
  const lineStarts: number[] = [tableFrom];
  for (let i = 0; i < source.length; i += 1) if (source[i] === '\n') lineStarts.push(tableFrom + i + 1);
  const lineIndex = Math.max(0, lineStarts.filter((s) => s <= pos).length - 1);
  const row = lineIndex === 0 ? 0 : lineIndex === 1 ? 0 : lineIndex - 1;
  const inRow = ranges.filter((r) => r.row === row);
  if (inRow.length === 0) return { row: 0, col: 0 };
  let best = inRow[0];
  for (const r of inRow) if (r.from <= pos) best = r;
  return { row: best.row, col: best.col };
}

/** Tableau (parmi ceux trouvés) qui contient la position, bornes comprises. */
export function tableContaining<T extends { from: number; to: number }>(tables: T[], pos: number): T | null {
  return tables.find((t) => pos >= t.from && pos <= t.to) ?? null;
}
