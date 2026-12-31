import { describe, expect, it } from 'vitest';

import { matchesMapImageFormat, visibleMapImageFormats, webAcceptFor } from './mapImageFormats';

describe('formats d’image de la cartographie', () => {
  it('propose PNG, JPG/JPEG, WebP, SVG, GIF, BMP et tous les formats ; TIFF seulement si affichable', () => {
    expect(visibleMapImageFormats({ svg: true, tiff: false }).map((c) => c.id)).toEqual(['png', 'jpeg', 'webp', 'svg', 'gif', 'bmp', 'all']);
    expect(visibleMapImageFormats({ svg: true, tiff: true }).map((c) => c.id)).toContain('tiff');
  });
  it('accept web', () => {
    expect(webAcceptFor('svg')).toEqual({ 'image/svg+xml': ['.svg'] });
    expect(Object.keys(webAcceptFor('all')).length).toBeGreaterThan(5);
  });
  it('vérifie le fichier choisi', () => {
    expect(matchesMapImageFormat('Carte.PNG', 'png')).toBe(true);
    expect(matchesMapImageFormat('Carte.jpg', 'png')).toBe(false);
    expect(matchesMapImageFormat('Carte.jpeg', 'jpeg')).toBe(true);
    expect(matchesMapImageFormat('notes.md', 'all')).toBe(false);
  });
});
