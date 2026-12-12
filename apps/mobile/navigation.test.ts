import { describe, expect, it } from 'vitest';

import { SECTIONS, sectionIndexFromKey, sectionShortcutKey } from './navigation';

describe('SECTIONS', () => {
  it('contient la page Ellie, avant Paramètres (les raccourcis Alt+1..5 restent stables)', () => {
    const ids = SECTIONS.map((s) => s.id);
    expect(ids).toContain('ellie');
    expect(ids.indexOf('ellie')).toBeLessThan(ids.indexOf('settings'));
    expect(ids[ids.length - 1]).toBe('settings');
    expect(ids.slice(0, 5)).toEqual(['notes', 'graph', 'tables', 'tasks', 'calendar']);
  });

  it('ids uniques', () => {
    const ids = SECTIONS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('contient la section Occurrences (dictionnaire), avant Paramètres', () => {
    const occ = SECTIONS.find((s) => s.id === 'occurrences');
    expect(occ?.label).toBe('Occurrences');
    const ids = SECTIONS.map((s) => s.id);
    expect(ids.indexOf('occurrences')).toBeLessThan(ids.indexOf('settings'));
  });

  it('contient la section Supertags, après Occurrences et avant Assistant', () => {
    const st = SECTIONS.find((x) => x.id === 'supertags');
    expect(st?.label).toBe('Supertags');
    const ids = SECTIONS.map((x) => x.id);
    expect(ids.indexOf('supertags')).toBe(ids.indexOf('occurrences') + 1);
    expect(ids.indexOf('supertags')).toBeLessThan(ids.indexOf('ellie'));
  });

  it('garde les 7 premiers raccourcis stables et laisse Paramètres joignable', () => {
    const ids = SECTIONS.map((x) => x.id);
    expect(ids.slice(0, 7)).toEqual(['notes', 'graph', 'tables', 'tasks', 'calendar', 'timeline', 'occurrences']);
    const settingsIndex = ids.indexOf('settings');
    expect(sectionShortcutKey(settingsIndex)).not.toBeNull();
    expect(sectionIndexFromKey(sectionShortcutKey(settingsIndex) as string)).toBe(settingsIndex);
  });
});

describe('raccourcis Alt+chiffre', () => {
  it('1..9 donnent les index 0..8, 0 donne la 10e section', () => {
    expect(sectionIndexFromKey('1')).toBe(0);
    expect(sectionIndexFromKey('9')).toBe(8);
    expect(sectionIndexFromKey('0')).toBe(9);
  });
  it('refuse ce qui n\'est pas un chiffre seul', () => {
    for (const k of ['a', '', '10', 'F1', '-']) expect(sectionIndexFromKey(k)).toBe(-1);
  });
  it('sectionShortcutKey est l\'inverse, et null au-delà de 10', () => {
    expect(sectionShortcutKey(0)).toBe('1');
    expect(sectionShortcutKey(8)).toBe('9');
    expect(sectionShortcutKey(9)).toBe('0');
    expect(sectionShortcutKey(10)).toBeNull();
    expect(sectionShortcutKey(-1)).toBeNull();
  });
});
