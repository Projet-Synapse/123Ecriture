import { describe, expect, it } from 'vitest';

import { clampDepth, focusNeighborhood, normalizeGraphFocus, toggleFocusNote } from './graphFocus';

// Chaîne A–B–C–D–E, et F–G à part.
const edges = [
  { source: 'A', target: 'B' },
  { source: 'C', target: 'B' },
  { source: 'C', target: 'D' },
  { source: 'D', target: 'E' },
  { source: 'F', target: 'G' },
];

describe('focusNeighborhood', () => {
  it('profondeurs 1, 2, 3 (liens non orientés)', () => {
    expect(Object.fromEntries(focusNeighborhood(['C'], edges, 1))).toEqual({ C: 0, B: 1, D: 1 });
    expect(Object.fromEntries(focusNeighborhood(['C'], edges, 2))).toEqual({ C: 0, B: 1, D: 1, A: 2, E: 2 });
    expect(focusNeighborhood(['A'], edges, 3).has('D')).toBe(true);
    expect(focusNeighborhood(['A'], edges, 3).has('E')).toBe(false);
  });

  it('plusieurs notes : distance la plus courte ; composantes séparées', () => {
    const d = focusNeighborhood(['A', 'F'], edges, 1);
    expect(Object.fromEntries(d)).toEqual({ A: 0, F: 0, B: 1, G: 1 });
  });

  it('profondeur hors bornes ramenée à 1–3 ; note inconnue = elle seule', () => {
    expect(focusNeighborhood(['C'], edges, 99).size).toBe(5);
    expect(focusNeighborhood(['C'], edges, 0).size).toBe(3);
    expect(Object.fromEntries(focusNeighborhood(['Z'], edges, 2))).toEqual({ Z: 0 });
  });
});

describe('réglage persisté', () => {
  it('lecture tolérante', () => {
    expect(normalizeGraphFocus(undefined)).toBeUndefined();
    expect(normalizeGraphFocus({ ids: [] })).toBeUndefined();
    expect(normalizeGraphFocus({ ids: ['A', 'A', 3, ''], depth: 7.4, mode: 'zzz' })).toEqual({ ids: ['A'], depth: 3, mode: 'dim' });
    expect(normalizeGraphFocus({ ids: ['A'], depth: 2, mode: 'hide' })).toEqual({ ids: ['A'], depth: 2, mode: 'hide' });
    expect(clampDepth(NaN)).toBe(1);
  });

  it('ajout / retrait d’une note', () => {
    const f = toggleFocusNote(undefined, 'A');
    expect(f).toEqual({ ids: ['A'], depth: 1, mode: 'dim' });
    const g = toggleFocusNote({ ids: ['A'], depth: 2, mode: 'hide' }, 'B');
    expect(g).toEqual({ ids: ['A', 'B'], depth: 2, mode: 'hide' });
    expect(toggleFocusNote(f, 'A')).toBeUndefined();
  });
});
