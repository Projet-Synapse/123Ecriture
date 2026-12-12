import { describe, expect, it } from 'vitest';

import { SECTIONS } from './navigation';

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
});
