import { describe, expect, it } from 'vitest';

import {
  applyBulletList,
  applyChecklist,
  applyNumberedList,
  applyQuote,
  formatSlashDate,
  formatSlashTime,
  insertBlock,
  insertCallout,
  insertCodeBlock,
  insertDate,
  insertOccurrenceSkeleton,
  insertSeparator,
  insertTableBlock,
  insertTagSkeleton,
  insertTime,
  insertWikilinkSkeleton,
} from './slashInsertions';

// Les helpers reçoivent le texte SANS le `/xxx` (déjà retiré) : « | » marque le curseur.
const at = (marked: string) => {
  const index = marked.indexOf('|');
  return { text: marked.replace('|', ''), selection: { start: index, end: index } };
};
const show = (r: { text: string; selection: { start: number; end: number } }) =>
  r.text.slice(0, r.selection.start) + (r.selection.start === r.selection.end ? '|' : '[' + r.text.slice(r.selection.start, r.selection.end) + ']') + r.text.slice(r.selection.end);

describe('insertBlock', () => {
  it('ligne vide : le bloc remplace la ligne', () => {
    const { text, selection } = at('Avant\n|\nAprès');
    expect(show(insertBlock(text, selection, 'X\n'))).toBe('Avant\nX\n|Après');
  });
  it('au milieu d’un texte : le bloc passe sur la ligne suivante', () => {
    const { text, selection } = at('Je mange| une pomme');
    expect(show(insertBlock(text, selection, 'X\n'))).toBe('Je mange\nX\n|une pomme');
  });
  it('fin de ligne de texte : pas de ligne vide en trop', () => {
    const { text, selection } = at('Texte|\nSuite');
    expect(show(insertBlock(text, selection, 'X\n'))).toBe('Texte\nX\n|Suite');
  });
  it('blankBefore / blankAfter n’ajoutent une ligne vide que si nécessaire', () => {
    const a = at('Texte\n|\nSuite');
    expect(insertBlock(a.text, a.selection, 'X\n', { blankBefore: true, blankAfter: true }).text).toBe('Texte\n\nX\n\nSuite');
    const b = at('Texte\n\n|\n\nSuite');
    expect(insertBlock(b.text, b.selection, 'X\n', { blankBefore: true, blankAfter: true }).text).toBe('Texte\n\nX\n\nSuite');
  });
  it('le caret demandé est respecté', () => {
    const { text, selection } = at('|');
    expect(show(insertBlock(text, selection, 'abc\n', { caret: { start: 1, end: 2 } }))).toBe('a[b]c\n');
  });
});

describe('blocs', () => {
  it('tableau : 2 colonnes, ligne vide devant, « Colonne 1 » sélectionné', () => {
    const { text, selection } = at('Intro\n|');
    const r = insertTableBlock(text, selection);
    expect(r.text).toBe('Intro\n\n| Colonne 1 | Colonne 2 |\n| --- | --- |\n| Valeur | Valeur |\n');
    expect(r.text.slice(r.selection.start, r.selection.end)).toBe('Colonne 1');
  });
  it('bloc de code : curseur entre les clôtures', () => {
    const { text, selection } = at('|');
    expect(show(insertCodeBlock(text, selection))).toBe('```\n|\n```\n');
  });
  it('séparateur : jamais collé sous du texte (sinon titre Markdown), *** en tout début de fichier', () => {
    const a = at('Texte\n|');
    expect(insertSeparator(a.text, a.selection).text).toBe('Texte\n\n---\n');
    const b = at('|\nSuite');
    expect(insertSeparator(b.text, b.selection).text).toBe('***\n\nSuite');
  });
  it('callout : en-tête [!type] Titre, titre sélectionné, corps cité', () => {
    const { text, selection } = at('|');
    const r = insertCallout(text, selection, 'warning');
    expect(r.text).toBe('> [!warning] Titre\n> Texte\n');
    expect(r.text.slice(r.selection.start, r.selection.end)).toBe('Titre');
  });
});

describe('insertions en ligne', () => {
  it('date locale AAAA-MM-JJ et heure HH:MM (zéros de remplissage)', () => {
    const now = new Date(2026, 0, 5, 7, 3);
    expect(formatSlashDate(now)).toBe('2026-01-05');
    expect(formatSlashTime(now)).toBe('07:03');
    const { text, selection } = at('RDV |');
    expect(insertDate(text, selection, now).text).toBe('RDV 2026-01-05');
    expect(insertTime(text, selection, now).text).toBe('RDV 07:03');
  });
  it('[[ ]] et {{ }} : curseur entre les délimiteurs ; #tag : « tag » sélectionné', () => {
    const { text, selection } = at('Voir |');
    expect(show(insertWikilinkSkeleton(text, selection))).toBe('Voir [[|]]');
    expect(show(insertOccurrenceSkeleton(text, selection))).toBe('Voir {{|}}');
    expect(show(insertTagSkeleton(text, selection))).toBe('Voir #[tag]');
  });
});

describe('préfixes de ligne', () => {
  it('ligne vide : préfixe inséré (les bascules ignorent les lignes vides)', () => {
    expect(show(applyBulletList(...Object.values(at('|')) as [string, never]))).toBe('- |');
    const n = at('A\n|');
    expect(show(applyNumberedList(n.text, n.selection))).toBe('A\n1. |');
    const q = at('|');
    expect(show(applyQuote(q.text, q.selection))).toBe('> |');
  });
  it('ligne avec texte : bascule habituelle', () => {
    const { text, selection } = at('Mon item|');
    expect(applyBulletList(text, selection).text).toBe('- Mon item');
    expect(applyQuote(text, selection).text).toBe('> Mon item');
    expect(applyNumberedList(text, selection).text).toBe('1. Mon item');
  });
  it('case à cocher : vide, texte, puce/numéro remplacés, case existante conservée, indentation gardée', () => {
    expect(show(applyChecklist(...Object.values(at('|')) as [string, never]))).toBe('- [ ] |');
    const a = at('Acheter du pain|');
    expect(applyChecklist(a.text, a.selection).text).toBe('- [ ] Acheter du pain');
    const b = at('- Acheter|');
    expect(applyChecklist(b.text, b.selection).text).toBe('- [ ] Acheter');
    const c = at('3. Acheter|');
    expect(applyChecklist(c.text, c.selection).text).toBe('- [ ] Acheter');
    const d = at('- [x] Fait|');
    expect(applyChecklist(d.text, d.selection).text).toBe('- [x] Fait');
    const e = at('  - Sous-tâche|');
    expect(applyChecklist(e.text, e.selection).text).toBe('  - [ ] Sous-tâche');
  });
});
