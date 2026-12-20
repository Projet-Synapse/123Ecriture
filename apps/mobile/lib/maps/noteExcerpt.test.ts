import { describe, expect, it } from 'vitest';

import { descriptionExcerptOf, excerptOf } from './noteExcerpt';

describe('extrait de note', () => {
  it('retire le frontmatter, les titres et réduit les liens', () => {
    expect(excerptOf('---\nid: 1\ntags: [ville]\n---\n# Port-Réal\nCapitale du [[Royaume|royaume]], voir [carte](x.png).\n![[img.png]]')).toBe('Port-Réal Capitale du royaume, voir carte.');
  });
  it('coupe proprement', () => {
    const e = excerptOf('mot '.repeat(100), 30);
    expect(e.endsWith('…')).toBe(true);
    expect(e.length).toBeLessThanOrEqual(31);
  });
});

describe('aperçu de description d’une note liée', () => {
  it('privilégie la propriété frontmatter description (simple, entre guillemets ou multiligne)', () => {
    expect(descriptionExcerptOf('---\ndescription: "Un cellier frais rempli de [[Conserves|bocaux]]."\nsummary: Autre\n---\n# Cellier\nTexte du corps')).toBe('Un cellier frais rempli de bocaux.');
    expect(descriptionExcerptOf('---\ndescription: |\n  Ligne un\n  Ligne deux\n---\nCorps')).toBe('Ligne un Ligne deux');
  });

  it('reconnaît résumé / resume / summary si description est absent', () => {
    expect(descriptionExcerptOf('---\nrésumé: Réserve sous-sol\n---\nCorps')).toBe('Réserve sous-sol');
    expect(descriptionExcerptOf('---\nsummary: Basement pantry\n---\nCorps')).toBe('Basement pantry');
  });

  it('se replie sur le corps Markdown nettoyé et gère les notes vides', () => {
    expect(descriptionExcerptOf('---\ntags: [lieu]\n---\n# Cellier\nDes étagères en **bois** et des pots.')).toBe('Cellier Des étagères en bois et des pots.');
    expect(descriptionExcerptOf('---\ntags: [lieu]\n---\n')).toBe('');
    expect(descriptionExcerptOf('')).toBe('');
  });
});
