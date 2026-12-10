import { describe, expect, it } from 'vitest';

import { decideTitleCommit, titleRenameFailureMessage } from './editorTitleRename';

describe('decideTitleCommit', () => {
  it('ne renomme pas si le titre est inchangé (espaces de bord ignorés)', () => {
    expect(decideTitleCommit('Guide', 'Guide')).toEqual({ kind: 'unchanged' });
    expect(decideTitleCommit('Guide', '  Guide ')).toEqual({ kind: 'unchanged' });
  });

  it('renomme avec le nom nettoyé des espaces de bord', () => {
    expect(decideTitleCommit('Guide', ' Guide des dialogues ')).toEqual({
      kind: 'rename',
      name: 'Guide des dialogues',
    });
  });

  it('accepte emojis, accents et apostrophes', () => {
    expect(decideTitleCommit('Guide', '👋 💬 Guide des dialogues')).toEqual({
      kind: 'rename',
      name: '👋 💬 Guide des dialogues',
    });
    expect(decideTitleCommit('a', "L’Été à Noël — çà")).toEqual({ kind: 'rename', name: "L’Été à Noël — çà" });
  });

  it('refuse un titre vide', () => {
    expect(decideTitleCommit('Guide', '').kind).toBe('invalid');
    expect(decideTitleCommit('Guide', '   ').kind).toBe('invalid');
  });

  it.each(['a/b', 'a\\b', 'a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b', 'a\tb'])(
    'refuse le caractère interdit dans %j',
    (draft) => {
      const decision = decideTitleCommit('Guide', draft);
      expect(decision.kind).toBe('invalid');
    },
  );
});

describe('titleRenameFailureMessage', () => {
  it('ajoute le retour à l’ancien titre', () => {
    expect(titleRenameFailureMessage('"Autre.md" existe déjà à cet endroit.')).toBe(
      '"Autre.md" existe déjà à cet endroit. L’ancien titre a été rétabli.',
    );
    expect(titleRenameFailureMessage('Erreur')).toBe('Erreur. L’ancien titre a été rétabli.');
  });
});
