import { describe, expect, it } from 'vitest';

import { ACTIVE_STROKE_WIDTH, baseLook, MIN_ACTIVE_RADIUS, nodeLook } from './graphHighlight';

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
