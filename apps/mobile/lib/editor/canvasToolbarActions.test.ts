import { describe, expect, it } from 'vitest';
import { DEFAULT_CANVAS_TOOLBAR_ORDER, mergeCanvasToolbarOrder } from './canvasToolbarActions';

describe('mergeCanvasToolbarOrder', () => {
  it('complète une ancienne barre limitée à texte et note', () => {
    const merged = mergeCanvasToolbarOrder([
      { id: 'add-text', visible: true },
      { id: 'add-note', visible: true },
    ]);
    expect(merged.map((item) => item.id)).toEqual(DEFAULT_CANVAS_TOOLBAR_ORDER.map((item) => item.id));
    expect(merged.every((item) => item.visible)).toBe(true);
  });

  it('conserve l’ordre et les boutons masqués volontairement', () => {
    const merged = mergeCanvasToolbarOrder([
      { id: 'add-note', visible: true },
      { id: 'add-text', visible: false },
      { id: 'fit', visible: false },
    ]);
    expect(merged.slice(0, 3)).toEqual([
      { id: 'add-note', visible: true },
      { id: 'add-text', visible: false },
      { id: 'fit', visible: false },
    ]);
    expect(merged.map((item) => item.id)).toContain('add-media');
  });

  it('revient aux défauts si rien n’est enregistré', () => {
    expect(mergeCanvasToolbarOrder(undefined).map((item) => item.id)).toEqual(
      DEFAULT_CANVAS_TOOLBAR_ORDER.map((item) => item.id),
    );
  });
});
