import { describe, expect, it } from 'vitest';

import {
  CODE_LANGUAGE_CHOICES,
  EXPLORER_CREATE_ITEMS,
  computeCreateMenuPosition,
} from './createMenu';

describe('explorer/createMenu', () => {
  it('expose les 6 actions de création avec un emoji chacune', () => {
    expect(EXPLORER_CREATE_ITEMS.map((item) => item.id)).toEqual([
      'new-note',
      'new-canvas',
      'new-chart',
      'new-excalidraw',
      'new-code',
      'new-folder',
    ]);
    for (const item of EXPLORER_CREATE_ITEMS) {
      expect(item.icon.trim().length).toBeGreaterThan(0);
      expect(item.label.trim().length).toBeGreaterThan(0);
    }
  });

  it('propose des choix de langages uniques avec extension commençant par un point', () => {
    const ids = CODE_LANGUAGE_CHOICES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of CODE_LANGUAGE_CHOICES) {
      expect(c.id.startsWith('.')).toBe(true);
      expect(c.icon.trim().length).toBeGreaterThan(0);
    }
  });

  it('positionne le popover sous le bouton quand la place suffit', () => {
    const pos = computeCreateMenuPosition(
      { x: 180, y: 48, width: 32, height: 28 },
      { width: 1280, height: 800 },
      { width: 256, height: 280 },
    );
    expect(pos).toEqual({ left: 180, top: 82 });
  });

  it('borne horizontalement et bascule au-dessus quand le bas déborde', () => {
    const pos = computeCreateMenuPosition(
      { x: 1150, y: 720, width: 32, height: 28 },
      { width: 1280, height: 800 },
      { width: 256, height: 280 },
    );
    expect(pos.left).toBe(1280 - 256 - 10);
    expect(pos.top).toBe(720 - 280 - 6);
  });
});
