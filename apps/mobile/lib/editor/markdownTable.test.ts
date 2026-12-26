import { describe, expect, it } from 'vitest';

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
  splitTableRow,
} from './markdownTable';

const SRC = '| Nom | Rôle |\n| :--- | ---: |\n| Alice | Héro\\|ïne |\n| Bob |  |';

describe('markdownTable', () => {
  it('découpe en respectant les barres échappées', () => {
    expect(splitTableRow('| a | b \\| c |')).toEqual(['a', 'b | c']);
    expect(splitTableRow('a | b')).toEqual(['a', 'b']);
    expect(splitTableRow('| a | b\\|')).toEqual(['a', 'b|']);
  });

  it('lit puis réécrit un tableau standard', () => {
    const t = parseMarkdownTable(SRC);
    expect(t.rows).toEqual([
      ['Nom', 'Rôle'],
      ['Alice', 'Héro|ïne'],
      ['Bob', ''],
    ]);
    expect(t.aligns).toEqual(['left', 'right']);
    expect(serializeMarkdownTable(t)).toBe('| Nom | Rôle |\n| :--- | ---: |\n| Alice | Héro\\|ïne |\n| Bob | |');
  });

  it('modifie une cellule et échappe les barres tapées', () => {
    const t = setCell(parseMarkdownTable(SRC), 2, 1, 'x|y');
    expect(serializeMarkdownTable(t).split('\n')[3]).toBe('| Bob | x\\|y |');
  });

  it('ajoute et supprime lignes et colonnes', () => {
    let t = parseMarkdownTable(SRC);
    const r = insertRowAfter(t, 1);
    expect(r.row).toBe(2);
    expect(r.table.rows).toHaveLength(4);
    t = insertColumnAfter(r.table, 1).table;
    expect(t.columns).toBe(3);
    expect(t.rows[0]).toEqual(['Nom', 'Rôle', '']);
    t = deleteRow(t, 2);
    expect(t.rows).toHaveLength(3);
    // l'en-tête n'est jamais supprimé
    expect(deleteRow(t, 0).rows).toHaveLength(3);
    t = deleteColumn(deleteColumn(t, 2), 1);
    expect(t.columns).toBe(1);
    expect(deleteColumn(t, 0).columns).toBe(1);
  });

  it('aligne une colonne', () => {
    const t = setColumnAlign(parseMarkdownTable(SRC), 0, 'center');
    expect(serializeMarkdownTable(t).split('\n')[1]).toBe('| :---: | ---: |');
  });

  it('navigue de cellule en cellule', () => {
    const t = parseMarkdownTable(SRC);
    expect(nextCell(t, { row: 0, col: 1 })).toEqual({ row: 1, col: 0 });
    expect(nextCell(t, { row: 2, col: 1 })).toEqual({ row: 3, col: 0 });
    expect(previousCell(t, { row: 1, col: 0 })).toEqual({ row: 0, col: 1 });
    expect(previousCell(t, { row: 0, col: 0 })).toBeNull();
  });

  it('repère les cellules dans le document', () => {
    const doc = 'Intro\n\n' + SRC;
    const from = 7;
    const ranges = cellRanges(SRC, from);
    expect(ranges.map((r) => doc.slice(r.from, r.to))).toEqual(['Nom', 'Rôle', 'Alice', 'Héro\\|ïne', 'Bob', '']);
    expect(cellAtPosition(SRC, from, from + SRC.indexOf('Alice') + 2)).toEqual({ row: 1, col: 0 });
    expect(cellAtPosition(SRC, from, from + SRC.indexOf('Rôle'))).toEqual({ row: 0, col: 1 });
    expect(cellAtPosition(SRC, from, from + SRC.indexOf('---:') + 1)).toEqual({ row: 0, col: 1 });
  });
});
