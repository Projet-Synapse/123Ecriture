import { describe, expect, it } from 'vitest';

import {
  DEFAULT_NOTES_TOOLBAR_GROUPS,
  DEFAULT_NOTES_TOOLBAR_ORDER,
  DEFAULT_PLACED_TOOLBAR_IDS,
  isUntouchedLegacyOrder,
  migrateNotesToolbarGroups,
  normalizeNotesToolbarOrder,
} from './notesToolbarActions';

// normalizeNotesToolbarOrder — migration de l'ordre de barre stocké sur
// disque (voir PreferencesContext.tsx). Le cas réel qui a motivé le
// dédoublonnage : un ordre contenant les niveaux individuels ET le groupe
// obsolète 'heading-group' en fin (état lu dans un config.json de prod).

describe('normalizeNotesToolbarOrder', () => {
  it('développe le groupe obsolète heading-group en h1..h6', () => {
    const normalized = normalizeNotesToolbarOrder([
      { id: 'heading-group', visible: true },
      { id: 'bold', visible: false },
    ]);
    expect(normalized.slice(0, 7).map((item) => item.id)).toEqual(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'bold']);
    expect(normalized.find((item) => item.id === 'bold')?.visible).toBe(false);
  });

  it('déduplique : niveaux individuels + heading-group restant → un seul exemplaire de chaque', () => {
    // Forme exacte observée dans un config.json réel : h1/h3/h2 déjà
    // individualisés, le groupe resté en fin de liste.
    const normalized = normalizeNotesToolbarOrder([
      ...(['h1', 'h3', 'h2'] as const).map((id) => ({ id, visible: true })),
      ...(['bold', 'italic', 'code', 'quote', 'bullet', 'numbered', 'link', 'table'] as const).map((id) => ({
        id,
        visible: true,
      })),
      { id: 'heading-group', visible: true },
    ]);
    const ids = normalized.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length); // aucun doublon
    expect(ids.slice(0, 3)).toEqual(['h1', 'h3', 'h2']); // l'ordre choisi par l'utilisatrice gagne
  });

  it('ajoute en fin toute action inconnue de l’ordre stocké (futur nouveau bouton)', () => {
    const normalized = normalizeNotesToolbarOrder([{ id: 'bold', visible: true }]);
    // v0.4.43 : l'ordre stocké ancien ne connaît ni attach ni undo/redo —
    // ils rejoignent la fin (l'ordre du registre), 'table' restant dernier
    // du registre avant eux.
    expect(normalized.map((item) => item.id).slice(-5)).toEqual(['align-left', 'align-center', 'align-right', 'align-justify', 'slash']);
    expect(normalized).toHaveLength(DEFAULT_NOTES_TOOLBAR_ORDER.length);
  });
});

// Défaut historique de l'ordre plat, tel que le renvoie Electron sur une
// installation neuve ou après « Réinitialiser » (apps/desktop/electron/
// preferences.ts) : AUCUN groupe enregistré, mais cet ordre-là. Avant le
// correctif, il était migré en UN seul groupe « Divers » aplati (avec un
// bouton fantôme « heading-group »).
const LEGACY_DEFAULT = ['heading-group', 'bold', 'italic', 'code', 'quote', 'bullet', 'numbered', 'link', 'table'].map(
  (id) => ({ id: id as never, visible: true }),
);

describe('migrateNotesToolbarGroups', () => {
  it('ordre plat par défaut d’Electron (rien de personnalisé) → les groupes par défaut, comme web/Android', () => {
    expect(isUntouchedLegacyOrder(LEGACY_DEFAULT)).toBe(true);
    expect(migrateNotesToolbarGroups(LEGACY_DEFAULT)).toEqual(DEFAULT_NOTES_TOOLBAR_GROUPS);
    expect(migrateNotesToolbarGroups(undefined)).toEqual(DEFAULT_NOTES_TOOLBAR_GROUPS);
  });

  it('renvoie des copies : modifier le résultat ne touche pas les défauts', () => {
    const groups = migrateNotesToolbarGroups(LEGACY_DEFAULT);
    groups[0].buttons.push('bold');
    expect(DEFAULT_NOTES_TOOLBAR_GROUPS[0].buttons).not.toContain('bold');
  });

  it('un vrai réglage plat (bouton masqué) est migré, le bouton masqué RESTE masqué', () => {
    const order = LEGACY_DEFAULT.map((item) => (item.id === 'italic' ? { ...item, visible: false } : item));
    expect(isUntouchedLegacyOrder(order)).toBe(false);
    const groups = migrateNotesToolbarGroups(order);
    const placed = groups.flatMap((group) => group.buttons);
    expect(placed).not.toContain('italic');
    expect(placed).not.toContain('heading-group'); // jamais d’entrée fantôme
    expect(placed).toEqual(expect.arrayContaining(['h1', 'h6', 'bold', 'table']));
    expect(new Set(placed).size).toBe(placed.length);
  });

  it('les noms de groupes d’avant deviennent des groupes dépliants, dans l’ordre', () => {
    const groups = migrateNotesToolbarGroups([
      { id: 'bold', visible: true },
      { id: 'h1', visible: true, group: 'Titres' } as never,
      { id: 'h2', visible: true, group: 'Titres' } as never,
      { id: 'link', visible: true },
    ]);
    expect(groups.map((group) => [group.label, group.collapsible])).toEqual([
      ['Divers', false],
      ['Titres', true],
    ]);
    expect(groups[0].buttons.slice(0, 2)).toEqual(['bold', 'link']);
    expect(groups[1].buttons.slice(0, 2)).toEqual(['h1', 'h2']);
  });

  it('tout bouton existant est soit rangé, soit masqué volontairement : rien de perdu', () => {
    const groups = migrateNotesToolbarGroups([{ id: 'bold', visible: true }]);
    // Les boutons « Insérer… » épinglables restent hors barre (réserve), jamais rangés d'office.
    expect(groups.flatMap((group) => group.buttons).sort()).toEqual([...DEFAULT_PLACED_TOOLBAR_IDS].sort());
  });
});
