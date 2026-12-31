import { describe, expect, it } from 'vitest';
import { chordFromEvent, findConflicts, matchesShortcut, normalizeChord } from './shortcutRegistry';

const key = (partial: Partial<{ key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }>) => ({
  key: 'k',
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...partial,
});

describe('shortcutRegistry', () => {
  it('garde les valeurs par défaut', () => {
    expect(matchesShortcut(key({ key: 'k', ctrlKey: true }), 'app.palette', {})).toBe(true);
    expect(matchesShortcut(key({ key: '1', altKey: true }), 'nav.1', {})).toBe(true);
  });

  it('détecte un conflit entre deux raccourcis globaux', () => {
    const conflicts = findConflicts('app.save', 'Mod+N', {});
    expect(conflicts.map((item) => item.id)).toContain('app.newNote');
  });

  it('autorise Mod+K partagé entre la palette et le lien de l’éditeur', () => {
    expect(findConflicts('editor.link', 'Mod+K', {}).map((item) => item.id)).not.toContain('app.palette');
  });

  it('normalise une combinaison capturée', () => {
    expect(chordFromEvent(key({ key: 'b', ctrlKey: true, shiftKey: true }))).toBe('Mod+Shift+B');
    expect(normalizeChord('Ctrl+Shift+b')).toBe('Mod+Shift+B');
  });
});
