import { describe, expect, it } from 'vitest';

import { applyTextCommand, editorCommandScript, parseEditorCommand, toolbarRoute } from './editorCommands';
import { applyHeading } from './mdxFormatting';
import {
  DEFAULT_NOTES_TOOLBAR_GROUPS,
  migrateNotesToolbarGroups,
  NOTES_TOOLBAR_ACTION_IDS,
  NOTES_TOOLBAR_ACTIONS,
  normalizeNotesToolbarGroups,
  PINNABLE_ONLY_TOOLBAR_IDS,
} from './notesToolbarActions';
import { buildNotesToolbarItems, notesToolbarReserve } from './toolbarItems';

// Bouton « / » de la barre et boutons « Insérer… » épinglables.

describe('bouton « / » de la barre', () => {
  it('présent par défaut (groupe Divers), glyphe « / »', () => {
    expect(DEFAULT_NOTES_TOOLBAR_GROUPS.find((group) => group.id === 'divers')?.buttons).toContain('slash');
    expect(NOTES_TOOLBAR_ACTIONS.find((action) => action.id === 'slash')?.label).toBe('/');
    const leaves = buildNotesToolbarItems(DEFAULT_NOTES_TOOLBAR_GROUPS).flatMap((item) => item.cluster ?? item.subItems ?? []);
    expect(leaves.find((leaf) => leaf.id === 'slash')?.run?.id).toBe('slash');
  });
  it('apparaît chez qui avait déjà personnalisé sa barre (bouton nouveau → groupe Divers)', () => {
    const stored = [{ id: 'divers', label: 'Divers', collapsible: false, buttons: ['table' as const] }];
    const known = NOTES_TOOLBAR_ACTION_IDS.filter((id) => id !== 'slash' && !PINNABLE_ONLY_TOOLBAR_IDS.has(id));
    expect(normalizeNotesToolbarGroups(stored, known)[0].buttons).toEqual(['table', 'slash']);
  });
  it('une barre où l’on l’a retiré le reste (masqué durablement)', () => {
    const stored = [{ id: 'divers', label: 'Divers', collapsible: false, buttons: ['table' as const] }];
    expect(normalizeNotesToolbarGroups(stored, NOTES_TOOLBAR_ACTION_IDS)[0].buttons).toEqual(['table']);
  });
  it('route : ni mise en forme ni action du texte — ouvre le menu', () => {
    expect(toolbarRoute('slash')).toBe('slash');
    expect(applyTextCommand('abc', { start: 0, end: 0 }, { kind: 'format', id: 'slash' })).toBeNull();
  });
  it('commande slashMenu : acceptée par le pont RN → WebView, rejetée si inconnue', () => {
    expect(parseEditorCommand('{"kind":"slashMenu"}')).toEqual({ kind: 'slashMenu' });
    expect(parseEditorCommand({ kind: 'slashMenuX' })).toBeNull();
    expect(editorCommandScript({ kind: 'slashMenu' })).toContain('runCommand');
  });
});

describe('boutons « Insérer… » épinglables', () => {
  const pinnable = [...PINNABLE_ONLY_TOOLBAR_IDS];
  it('existent, ont un nom et un glyphe, mais ne sont dans AUCUN groupe par défaut', () => {
    expect(pinnable.length).toBeGreaterThanOrEqual(8);
    const placed = DEFAULT_NOTES_TOOLBAR_GROUPS.flatMap((group) => group.buttons) as string[];
    for (const id of pinnable) {
      expect(NOTES_TOOLBAR_ACTION_IDS as string[], id).toContain(id);
      expect(placed, id).not.toContain(id);
    }
  });
  it('proposés dans la réserve de Paramètres → on peut les épingler', () => {
    const reserve = notesToolbarReserve(DEFAULT_NOTES_TOOLBAR_GROUPS) as string[];
    for (const id of pinnable) expect(reserve, id).toContain(id);
  });
  it('jamais ajoutés d’office : ni par la normalisation, ni par la migration', () => {
    const stored = [{ id: 'a', label: 'A', collapsible: false, buttons: ['bold' as const] }];
    const normalized = normalizeNotesToolbarGroups(stored).flatMap((group) => group.buttons) as string[];
    const migrated = migrateNotesToolbarGroups([{ id: 'bold', visible: true }]).flatMap((group) => group.buttons) as string[];
    for (const id of pinnable) {
      expect(normalized, id).not.toContain(id);
      expect(migrated, id).not.toContain(id);
    }
  });
  it('épinglés, ils agissent comme les commandes slash (même insertion, y compris par le pont mobile)', () => {
    const run = (id: string, text = '') => applyTextCommand(text, { start: text.length, end: text.length }, { kind: 'format', id });
    expect(run('insert-checkbox')?.text).toBe('- [ ] ');
    expect(run('insert-wikilink', 'Voir ')?.text).toBe('Voir [[]]');
    expect(run('insert-occurrence')?.text).toBe('{{}}');
    expect(run('insert-tag')?.text).toBe('#tag');
    expect(run('insert-codeblock')?.text).toBe('```\n\n```\n');
    expect(run('insert-callout')?.text).toBe('> [!note] Titre\n> Texte\n');
    expect(run('insert-separator', 'Texte\n')?.text).toBe('Texte\n\n---\n');
    expect(run('insert-date')?.text).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('mdxFormatting : première ligne vide', () => {
  it('un titre sur une première ligne VIDE ne touche pas la 2e ligne', () => {
    expect(applyHeading('\nSuite', { start: 0, end: 0 }, 1).text).toBe('# \nSuite');
  });
});
