import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';

import { createSupertagHighlight, supertagCss } from './supertagHighlight';

describe('supertagHighlight', () => {
  it('aucun supertag : extension vide', () => {
    expect(createSupertagHighlight([], '#000')).toEqual([]);
  });
  it('CSS par tag, couleur du supertag ou accent', () => {
    const css = supertagCss([{ name: 'Personnage', color: '#e5484d' }, { name: 'lieu' }], '#4f46e5');
    expect(css['& [data-supertag="personnage"]'].color).toContain('#e5484d');
    expect(css['& [data-tag="lieu"]'].color).toContain('#4f46e5');
  });
  it('s’installe dans un état CodeMirror sans erreur', () => {
    const state = EditorState.create({ doc: 'Merlin #mage', extensions: [createSupertagHighlight([{ name: 'mage' }], '#000')] });
    expect(state.doc.toString()).toBe('Merlin #mage');
  });
});
