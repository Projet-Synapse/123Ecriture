import { describe, expect, it } from 'vitest';

import { excerptOf } from './noteExcerpt';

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
