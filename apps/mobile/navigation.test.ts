import { describe, expect, it } from 'vitest';

import { SECTIONS, sectionIndexFromKey, sectionShortcutKey } from './navigation';

describe('SECTIONS', () => {
  it('contient la page Assistant, avant Paramètres (les raccourcis Alt+1..5 restent stables)', () => {
    const ids = SECTIONS.map((s) => s.id);
    expect(ids).toContain('assistant');
    expect(ids.indexOf('assistant')).toBeLessThan(ids.indexOf('settings'));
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
    expect(ids.indexOf('supertags')).toBeLessThan(ids.indexOf('assistant'));
  });

  it('contient la section Cartographie, juste après Frise', () => {
    const ids = SECTIONS.map((x) => x.id);
    expect(SECTIONS.find((x) => x.id === 'maps')?.label).toBe('Cartographie');
    expect(ids.indexOf('maps')).toBe(ids.indexOf('timeline') + 1);
  });

  it('garde les 6 premiers raccourcis stables, Alt+0 = Paramètres, Assistant sans chiffre', () => {
    const ids = SECTIONS.map((x) => x.id);
    expect(ids.slice(0, 7)).toEqual(['notes', 'graph', 'tables', 'tasks', 'calendar', 'timeline', 'maps']);
    expect(ids).toHaveLength(12);
    expect(SECTIONS.find((x) => x.id === 'guide')).toEqual({ id: 'guide', label: 'Guide', icon: '📖' });
    expect(ids.indexOf('guide')).toBe(ids.indexOf('assistant') + 1);
    expect(sectionShortcutKey(ids.indexOf('guide'))).toBeNull();
    const settingsIndex = ids.indexOf('settings');
    expect(sectionShortcutKey(settingsIndex)).toBe('0');
    expect(sectionIndexFromKey('0')).toBe(settingsIndex);
    expect(sectionShortcutKey(ids.indexOf('assistant'))).toBeNull();
    expect(sectionShortcutKey(ids.indexOf('supertags'))).toBe('9');
    expect(sectionShortcutKey(ids.indexOf('maps'))).toBe('7');
  });
});

describe('raccourcis Alt+chiffre', () => {
  it('1..9 donnent les index 0..8, 0 donne toujours la dernière section', () => {
    expect(sectionIndexFromKey('1', 11)).toBe(0);
    expect(sectionIndexFromKey('9', 11)).toBe(8);
    expect(sectionIndexFromKey('0', 11)).toBe(10);
    expect(sectionIndexFromKey('0', 10)).toBe(9);
    // Moins de sections : un chiffre sans section (ou sur la dernière) = -1.
    expect(sectionIndexFromKey('5', 4)).toBe(-1);
    expect(sectionIndexFromKey('4', 4)).toBe(-1);
  });
  it('refuse ce qui n\'est pas un chiffre seul', () => {
    for (const k of ['a', '', '10', 'F1', '-']) expect(sectionIndexFromKey(k)).toBe(-1);
  });
  it('sectionShortcutKey est l\'inverse ; null pour les sections sans chiffre', () => {
    expect(sectionShortcutKey(0, 11)).toBe('1');
    expect(sectionShortcutKey(8, 11)).toBe('9');
    expect(sectionShortcutKey(9, 11)).toBeNull();
    expect(sectionShortcutKey(10, 11)).toBe('0');
    expect(sectionShortcutKey(9, 10)).toBe('0');
    expect(sectionShortcutKey(11, 11)).toBeNull();
    expect(sectionShortcutKey(-1, 11)).toBeNull();
    for (let i = 0; i < 11; i++) {
      const k = sectionShortcutKey(i, 11);
      if (k) expect(sectionIndexFromKey(k, 11)).toBe(i);
    }
  });
});
