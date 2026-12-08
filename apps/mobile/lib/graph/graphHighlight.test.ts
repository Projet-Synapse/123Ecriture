import { describe, expect, it } from 'vitest';

import { ACTIVE_STROKE_WIDTH, baseLook, FADED_OPACITY, MIN_ACTIVE_RADIUS, nodeLook, nodeOpacity, OPEN_STROKE_WIDTH, SEARCH_STROKE } from './graphHighlight';

const colors = { accent: '#7c3aed', text: '#111111' };

describe('nodeLook — note active', () => {
  it('agrandit, colore, cercle et affiche le nom en gras', () => {
    const look = nodeLook('a.md', baseLook(10, '#ff0000'), { activePath: 'a.md', highlightActive: true }, colors);
    expect(look).toEqual({ r: 15, fill: '#7c3aed', stroke: '#111111', strokeWidth: ACTIVE_STROKE_WIDTH, forceLabel: true, bold: true });
  });

  it('rayon minimal pour un petit nœud', () => {
    expect(nodeLook('a.md', baseLook(3, '#f00'), { activePath: 'a.md', highlightActive: true }, colors).r).toBe(MIN_ACTIVE_RADIUS);
  });

  it('les autres nœuds sont inchangés', () => {
    const base = baseLook(5, '#00ff00');
    expect(nodeLook('b.md', base, { activePath: 'a.md', highlightActive: true }, colors)).toBe(base);
    expect(nodeLook('b.md', base, { activePath: null, highlightActive: true }, colors)).toBe(base);
  });

  it('option désactivée : aucune mise en évidence', () => {
    const base = baseLook(5, '#00ff00');
    expect(nodeLook('a.md', base, { activePath: 'a.md', highlightActive: false }, colors)).toBe(base);
  });
});

describe('nodeLook — recherche et notes ouvertes', () => {
  const base = baseLook(10, '#00ff00');
  const open = new Set(['o.md', 'a.md']);
  const state = { activePath: 'a.md', highlightActive: true, openPaths: open, highlightOpen: true };

  it('note ouverte : contour d\'accent, nom affiché, taille inchangée', () => {
    expect(nodeLook('o.md', base, state, colors)).toEqual({ ...base, stroke: '#7c3aed', strokeWidth: OPEN_STROKE_WIDTH, forceLabel: true });
  });

  it('la note active l\'emporte sur « ouverte »', () => {
    expect(nodeLook('a.md', base, state, colors).fill).toBe('#7c3aed');
    expect(nodeLook('a.md', base, state, colors).r).toBe(15);
  });

  it('option « notes ouvertes » coupée', () => {
    expect(nodeLook('o.md', base, { ...state, highlightOpen: false }, colors)).toBe(base);
  });

  it('recherche surlignée : résultats agrandis et cerclés d\'ambre, autres estompés', () => {
    const hit = nodeLook('x.md', base, { ...state, searching: true, searchHit: true }, colors);
    expect(hit).toMatchObject({ r: 12.5, stroke: SEARCH_STROKE, forceLabel: true });
    const miss = nodeLook('x.md', base, { ...state, searching: true, searchHit: false }, colors);
    expect(miss.faded).toBe(true);
    expect(nodeOpacity(false, miss)).toBe(FADED_OPACITY);
    // Ouverte mais hors recherche : contour gardé, estompée, nom masqué.
    const openMiss = nodeLook('o.md', base, { ...state, searching: true, searchHit: false }, colors);
    expect(openMiss).toMatchObject({ stroke: '#7c3aed', faded: true, forceLabel: false });
    // Ouverte ET résultat : la recherche l'emporte.
    expect(nodeLook('o.md', base, { ...state, searching: true, searchHit: true }, colors).stroke).toBe(SEARCH_STROKE);
  });

  it('opacité : le focus prime', () => {
    expect(nodeOpacity(true, base)).toBe(0.15);
    expect(nodeOpacity(false, base)).toBe(1);
  });
});
