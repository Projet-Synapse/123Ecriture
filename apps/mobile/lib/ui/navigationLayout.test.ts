import { describe, expect, it } from 'vitest';

import { SECTIONS } from '../../navigation';
import {
  isNoOpDropSlot,
  moveItemInOrder,
  normalizeHiddenIds,
  normalizeOrder,
  PROTECTED_SETTINGS_IDS,
  PROTECTED_SIDEBAR_IDS,
  reorderItemBySlot,
  reorderVisibleItems,
  resolveActiveSectionId,
  resolveHorizontalDropSlot,
  resolveNavItems,
  resolveVerticalDropSlot,
  shiftItemInOrder,
  toggleHiddenItem,
} from './navigationLayout';
import { SETTINGS_SECTIONS } from './settingsSections';

const SAMPLE_ITEMS = [
  { id: 'notes', label: 'Notes' },
  { id: 'graph', label: 'Graphique' },
  { id: 'tasks', label: 'Tâches' },
  { id: 'calendar', label: 'Calendrier' },
  { id: 'settings', label: 'Paramètres' },
];
const SAMPLE_IDS = SAMPLE_ITEMS.map((item) => item.id);

describe('navigationLayout — normalization & backwards compatibility', () => {
  it('returns default order when storedOrder is undefined or empty', () => {
    expect(normalizeOrder(undefined, SAMPLE_IDS)).toEqual(SAMPLE_IDS);
    expect(normalizeOrder([], SAMPLE_IDS)).toEqual(SAMPLE_IDS);
  });

  it('drops unknown/stale IDs, deduplicates, and appends newly introduced default IDs', () => {
    const stored = ['tasks', 'obsolete-section', 'tasks', 'notes', 'another-old'];
    expect(normalizeOrder(stored, SAMPLE_IDS)).toEqual([
      'tasks',
      'notes',
      'graph',
      'calendar',
      'settings',
    ]);
  });

  it('handles corrupted non-string entries safely', () => {
    const corrupted = [null, 42, 'calendar', undefined, 'notes'] as unknown as string[];
    expect(normalizeOrder(corrupted, SAMPLE_IDS)).toEqual([
      'calendar',
      'notes',
      'graph',
      'tasks',
      'settings',
    ]);
  });

  it('strips protected, unknown, and duplicate IDs from hidden list', () => {
    const stored = ['settings', 'graph', 'notes', 'graph', 'stale-id', 'tasks'];
    expect(normalizeHiddenIds(stored, SAMPLE_IDS, PROTECTED_SIDEBAR_IDS)).toEqual(['graph', 'tasks']);
  });
});

describe('navigationLayout — protected IDs & visibility', () => {
  it('never hides protected sidebar items (notes, settings)', () => {
    expect(toggleHiddenItem([], SAMPLE_IDS, PROTECTED_SIDEBAR_IDS, 'settings')).toEqual([]);
    expect(toggleHiddenItem([], SAMPLE_IDS, PROTECTED_SIDEBAR_IDS, 'notes')).toEqual([]);
    expect(toggleHiddenItem(['graph'], SAMPLE_IDS, PROTECTED_SIDEBAR_IDS, 'settings')).toEqual(['graph']);
  });

  it('never hides protected settings section (personalization)', () => {
    const settingsIds = SETTINGS_SECTIONS.map((s) => s.id);
    expect(toggleHiddenItem([], settingsIds, PROTECTED_SETTINGS_IDS, 'personalization')).toEqual([]);
    const hidden = toggleHiddenItem([], settingsIds, PROTECTED_SETTINGS_IDS, 'about');
    expect(hidden).toEqual(['about']);
    expect(toggleHiddenItem(hidden, settingsIds, PROTECTED_SETTINGS_IDS, 'about')).toEqual([]);
  });

  it('toggles non-protected items cleanly and ignores unknown IDs', () => {
    const h1 = toggleHiddenItem([], SAMPLE_IDS, PROTECTED_SIDEBAR_IDS, 'graph');
    expect(h1).toEqual(['graph']);
    const h2 = toggleHiddenItem(h1, SAMPLE_IDS, PROTECTED_SIDEBAR_IDS, 'unknown');
    expect(h2).toEqual(['graph']);
    const h3 = toggleHiddenItem(h2, SAMPLE_IDS, PROTECTED_SIDEBAR_IDS, 'graph');
    expect(h3).toEqual([]);
  });

  it('resolves all/visible items and tracks isCustomized accurately', () => {
    const defaultsResolved = resolveNavItems(SAMPLE_ITEMS, undefined, undefined, PROTECTED_SIDEBAR_IDS);
    expect(defaultsResolved.isCustomized).toBe(false);
    expect(defaultsResolved.visible.map((i) => i.id)).toEqual(SAMPLE_IDS);
    expect(defaultsResolved.all.find((i) => i.id === 'settings')?.protected).toBe(true);
    expect(defaultsResolved.all.find((i) => i.id === 'graph')?.protected).toBe(false);

    const custom = resolveNavItems(
      SAMPLE_ITEMS,
      ['calendar', 'notes'],
      ['graph', 'settings'],
      PROTECTED_SIDEBAR_IDS,
    );
    expect(custom.isCustomized).toBe(true);
    expect(custom.order).toEqual(['calendar', 'notes', 'graph', 'tasks', 'settings']);
    expect(custom.hidden).toEqual(['graph']);
    expect(custom.visible.map((i) => i.id)).toEqual(['calendar', 'notes', 'tasks', 'settings']);
  });

  it('resets cleanly when passing empty arrays', () => {
    const reset = resolveNavItems(SAMPLE_ITEMS, [], [], PROTECTED_SIDEBAR_IDS);
    expect(reset.isCustomized).toBe(false);
    expect(reset.order).toEqual(SAMPLE_IDS);
    expect(reset.hidden).toEqual([]);
  });

  it('canonical SECTIONS and SETTINGS_SECTIONS include all protected IDs', () => {
    const sidebarIds = new Set(SECTIONS.map((s) => s.id));
    for (const id of PROTECTED_SIDEBAR_IDS) expect(sidebarIds.has(id)).toBe(true);
    const settingsIds = new Set<string>(SETTINGS_SECTIONS.map((s) => s.id));
    for (const id of PROTECTED_SETTINGS_IDS) expect(settingsIds.has(id)).toBe(true);
  });
});

describe('navigationLayout — reordering & drop slots', () => {
  it('moves items by index with clamping', () => {
    expect(moveItemInOrder(SAMPLE_IDS, SAMPLE_IDS, 'calendar', 0)).toEqual([
      'calendar',
      'notes',
      'graph',
      'tasks',
      'settings',
    ]);
    expect(moveItemInOrder(SAMPLE_IDS, SAMPLE_IDS, 'notes', 99)).toEqual([
      'graph',
      'tasks',
      'calendar',
      'settings',
      'notes',
    ]);
    expect(moveItemInOrder(SAMPLE_IDS, SAMPLE_IDS, 'unknown', 1)).toEqual(SAMPLE_IDS);
  });

  it('reorders by insertion slot accurately (moving down and moving up)', () => {
    expect(reorderItemBySlot(SAMPLE_IDS, SAMPLE_IDS, 'notes', 3)).toEqual([
      'graph',
      'tasks',
      'notes',
      'calendar',
      'settings',
    ]);
    expect(reorderItemBySlot(SAMPLE_IDS, SAMPLE_IDS, 'calendar', 1)).toEqual([
      'notes',
      'calendar',
      'graph',
      'tasks',
      'settings',
    ]);
    expect(reorderItemBySlot(SAMPLE_IDS, SAMPLE_IDS, 'graph', SAMPLE_IDS.length)).toEqual([
      'notes',
      'tasks',
      'calendar',
      'settings',
      'graph',
    ]);
    expect(reorderItemBySlot(SAMPLE_IDS, SAMPLE_IDS, 'tasks', 2)).toEqual(SAMPLE_IDS);
    expect(reorderItemBySlot(SAMPLE_IDS, SAMPLE_IDS, 'tasks', 3)).toEqual(SAMPLE_IDS);
  });

  it('reorders visible items while keeping hidden items anchored in their slots', () => {
    const visible = ['notes', 'tasks', 'calendar', 'settings'];
    const next = reorderVisibleItems(SAMPLE_IDS, SAMPLE_IDS, visible, 'calendar', 1);
    expect(next).toEqual(['notes', 'graph', 'calendar', 'tasks', 'settings']);
  });

  it('shifts items up and down safely at boundaries', () => {
    expect(shiftItemInOrder(SAMPLE_IDS, SAMPLE_IDS, 'notes', -1)).toEqual(SAMPLE_IDS);
    expect(shiftItemInOrder(SAMPLE_IDS, SAMPLE_IDS, 'settings', 1)).toEqual(SAMPLE_IDS);
    expect(shiftItemInOrder(SAMPLE_IDS, SAMPLE_IDS, 'tasks', -1)).toEqual([
      'notes',
      'tasks',
      'graph',
      'calendar',
      'settings',
    ]);
    expect(shiftItemInOrder(SAMPLE_IDS, SAMPLE_IDS, 'tasks', 1)).toEqual([
      'notes',
      'graph',
      'calendar',
      'tasks',
      'settings',
    ]);
  });

  it('resolves active section fallback when active section becomes hidden', () => {
    expect(resolveActiveSectionId('tasks', ['notes', 'tasks', 'settings'], 'notes')).toBe('tasks');
    expect(resolveActiveSectionId('graph', ['notes', 'tasks', 'settings'], 'notes')).toBe('notes');
    expect(resolveActiveSectionId('graph', [], 'personalization')).toBe('personalization');
  });

  it('resolves vertical and horizontal drop slots and identifies no-op slots', () => {
    const vRects = [
      { id: 'a', top: 0, height: 40 },
      { id: 'b', top: 40, height: 40 },
      { id: 'c', top: 80, height: 40 },
    ];
    expect(resolveVerticalDropSlot(vRects, 5)).toBe(0);
    expect(resolveVerticalDropSlot(vRects, 25)).toBe(1);
    expect(resolveVerticalDropSlot(vRects, 65)).toBe(2);
    expect(resolveVerticalDropSlot(vRects, 150)).toBe(3);

    const hRects = [
      { id: 'a', left: 0, width: 80 },
      { id: 'b', left: 80, width: 80 },
    ];
    expect(resolveHorizontalDropSlot(hRects, 10)).toBe(0);
    expect(resolveHorizontalDropSlot(hRects, 50)).toBe(1);
    expect(resolveHorizontalDropSlot(hRects, 200)).toBe(2);

    expect(isNoOpDropSlot(1, 1)).toBe(true);
    expect(isNoOpDropSlot(1, 2)).toBe(true);
    expect(isNoOpDropSlot(1, 0)).toBe(false);
    expect(isNoOpDropSlot(1, 3)).toBe(false);
  });
});

describe('navigationLayout — future-proofing & restore flows', () => {
  it('automatically appends newly added future sections as visible when loading older stored prefs', () => {
    const futureSections = [
      ...SAMPLE_ITEMS,
      { id: 'future-wiki', label: 'Wiki' },
    ];
    const resolved = resolveNavItems(
      futureSections,
      ['tasks', 'notes', 'settings'],
      ['graph'],
      PROTECTED_SIDEBAR_IDS,
    );
    expect(resolved.order).toEqual(['tasks', 'notes', 'settings', 'graph', 'calendar', 'future-wiki']);
    expect(resolved.visible.map((s) => s.id)).toContain('future-wiki');
  });

  it('restores a hidden section at its custom order position', () => {
    const customOrder = ['calendar', 'notes', 'tasks', 'graph', 'settings'];
    const hidden = toggleHiddenItem([], SAMPLE_IDS, PROTECTED_SIDEBAR_IDS, 'calendar');
    const whileHidden = resolveNavItems(SAMPLE_ITEMS, customOrder, hidden, PROTECTED_SIDEBAR_IDS);
    expect(whileHidden.visible.map((s) => s.id)).toEqual(['notes', 'tasks', 'graph', 'settings']);

    const restoredHidden = toggleHiddenItem(hidden, SAMPLE_IDS, PROTECTED_SIDEBAR_IDS, 'calendar');
    const afterRestore = resolveNavItems(SAMPLE_ITEMS, customOrder, restoredHidden, PROTECTED_SIDEBAR_IDS);
    expect(afterRestore.visible.map((s) => s.id)).toEqual(customOrder);
  });

  it('keeps protected sections accessible even when every non-protected section is hidden', () => {
    const allHiddenAttempt = SAMPLE_IDS;
    const resolved = resolveNavItems(SAMPLE_ITEMS, SAMPLE_IDS, allHiddenAttempt, PROTECTED_SIDEBAR_IDS);
    expect(resolved.visible.map((s) => s.id)).toEqual(['notes', 'settings']);
    expect(resolveActiveSectionId('calendar', resolved.visible.map((s) => s.id), 'notes')).toBe('notes');
  });
});
