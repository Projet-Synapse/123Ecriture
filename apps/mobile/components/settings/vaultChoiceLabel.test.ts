import { describe, expect, it } from 'vitest';

import { softWrapPath, splitVaultChoiceLabel } from './vaultChoiceLabel';

describe('splitVaultChoiceLabel', () => {
  it('laisse un nom seul inchangé', () => {
    expect(splitVaultChoiceLabel('Journal')).toEqual({ name: 'Journal', dir: '' });
  });

  it('sépare le fichier et le dossier', () => {
    expect(splitVaultChoiceLabel('Gabarits/Sous/Réunion')).toEqual({
      name: 'Réunion',
      dir: 'Gabarits/Sous',
    });
  });

  it('rend le nom du fichier lisible malgré un long préfixe de dossier', () => {
    const label =
      "1. 👁 L'ENCHANTERESSE/📖 TEMPLATES/5. 👤 PERSONNAGES/🥇 PRINCIPAUX/👩🏻 Kyani Larsson";
    expect(splitVaultChoiceLabel(label)).toEqual({
      name: '👩🏻 Kyani Larsson',
      dir: "1. 👁 L'ENCHANTERESSE/📖 TEMPLATES/5. 👤 PERSONNAGES/🥇 PRINCIPAUX",
    });
  });

  it('ignore les espaces autour et une barre finale', () => {
    expect(splitVaultChoiceLabel('  Dossier/Fichier  ')).toEqual({ name: 'Fichier', dir: 'Dossier' });
    expect(splitVaultChoiceLabel('Dossier/')).toEqual({ name: 'Dossier', dir: '' });
  });

  it('laisse une chaîne vide telle quelle', () => {
    expect(splitVaultChoiceLabel('')).toEqual({ name: '', dir: '' });
  });
});

describe('softWrapPath', () => {
  it('autorise une coupure après les barres et la ponctuation de chemin', () => {
    const out = softWrapPath('Dossier/Sous-dossier.fichier');
    expect(out).toContain('/\u200B');
    expect(out).toContain('-\u200B');
    expect(out).toContain('.\u200B');
    expect(out.replace(/\u200B/g, '')).toBe('Dossier/Sous-dossier.fichier');
  });

  it('casse un mot trop long sans espace, sans couper un emoji', () => {
    const out = softWrapPath('👩🏻 Supercalifragilisticexpialidocious');
    expect(out.replace(/\u200B/g, '')).toBe('👩🏻 Supercalifragilisticexpialidocious');
    expect(out).toContain('\u200B');
    expect(out.startsWith('👩🏻')).toBe(true);
    expect(out.includes('👩\u200B\u200D')).toBe(false);
  });
});
