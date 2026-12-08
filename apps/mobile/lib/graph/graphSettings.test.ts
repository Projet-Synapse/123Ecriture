import { describe, expect, it } from 'vitest';

import { normalizeGraphSettings, resolveNodeShape, withGlobalShape, withNoteShape } from './graphSettings';

describe('normalizeGraphSettings', () => {
  it('lecture tolérante', () => {
    expect(normalizeGraphSettings(undefined)).toEqual({});
    expect(normalizeGraphSettings('x')).toEqual({});
    expect(normalizeGraphSettings([])).toEqual({});
    expect(
      normalizeGraphSettings({ shape: 'star', noteShapes: { 'A.md': 'square', 'B.md': 'pentagone', '': 'star', 'C.md': 3 }, autre: 1 }),
    ).toEqual({ shape: 'star', noteShapes: { 'A.md': 'square' } });
  });

  it('forme par défaut (cercle) et tables vides ne sont pas conservées', () => {
    expect(normalizeGraphSettings({ shape: 'circle', noteShapes: {} })).toEqual({});
    expect(normalizeGraphSettings({ noteShapes: { 'A.md': 'zzz' } })).toEqual({});
  });
});

describe('priorité des formes', () => {
  it('note > propriété > groupe > global > cercle', () => {
    expect(resolveNodeShape({ note: 'star', property: 'square', group: 'hexagon', global: 'triangle' })).toBe('star');
    expect(resolveNodeShape({ property: 'square', group: 'hexagon', global: 'triangle' })).toBe('square');
    expect(resolveNodeShape({ group: 'hexagon', global: 'triangle' })).toBe('hexagon');
    expect(resolveNodeShape({ global: 'triangle' })).toBe('triangle');
    expect(resolveNodeShape({})).toBe('circle');
    expect(resolveNodeShape({ note: null, property: null, group: null, global: null })).toBe('circle');
  });
});

describe('modifications', () => {
  it('forme globale : le cercle retire la clé', () => {
    const s = withGlobalShape({}, 'diamond');
    expect(s).toEqual({ shape: 'diamond' });
    expect(withGlobalShape(s, 'circle')).toEqual({});
  });

  it('forme d’une note : ajout, remplacement, retrait, table vide supprimée, entrée non modifiée', () => {
    const base = {};
    const a = withNoteShape(base, 'N.md', 'star');
    expect(a).toEqual({ noteShapes: { 'N.md': 'star' } });
    expect(base).toEqual({});
    const b = withNoteShape(a, 'M.md', 'square');
    expect(Object.keys(b.noteShapes ?? {})).toEqual(['N.md', 'M.md']);
    expect(a.noteShapes).toEqual({ 'N.md': 'star' });
    expect(withNoteShape(withNoteShape(b, 'N.md', null), 'M.md', null)).toEqual({});
  });
});
