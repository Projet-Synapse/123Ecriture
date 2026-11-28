import { describe, expect, it } from 'vitest';

import { appendTextToNote, shouldSendOnEnter } from './ellieInsert';

describe('appendTextToNote', () => {
  it('ajoute à la fin, séparé par une ligne vide, une seule fin de ligne', () => {
    expect(appendTextToNote('Titre\n\nTexte\n\n\n', '  Proposition  ')).toBe('Titre\n\nTexte\n\nProposition\n');
  });

  it('garde intact le frontmatter et le contenu existant', () => {
    const raw = '---\ntags: [a]\n---\n\n# Note\n';
    const out = appendTextToNote(raw, '- idée 1\n- idée 2');
    expect(out.startsWith(raw.trimEnd())).toBe(true);
    expect(out.endsWith('- idée 1\n- idée 2\n')).toBe(true);
  });

  it('gère une note vide et un texte vide', () => {
    expect(appendTextToNote('', 'Bonjour')).toBe('Bonjour\n');
    expect(appendTextToNote('   \n', 'Bonjour')).toBe('Bonjour\n');
    expect(appendTextToNote('Existant\n', '   ')).toBe('Existant\n');
  });
});

describe('shouldSendOnEnter', () => {
  it('Entrée envoie', () => {
    expect(shouldSendOnEnter({ key: 'Enter' })).toBe(true);
    expect(shouldSendOnEnter({ key: 'Enter', shiftKey: false, isComposing: false })).toBe(true);
  });

  it('Maj+Entrée, composition IME et autres touches n’envoient pas', () => {
    expect(shouldSendOnEnter({ key: 'Enter', shiftKey: true })).toBe(false);
    expect(shouldSendOnEnter({ key: 'Enter', isComposing: true })).toBe(false);
    expect(shouldSendOnEnter({ key: 'a' })).toBe(false);
    expect(shouldSendOnEnter({})).toBe(false);
  });
});
