import { describe, expect, it } from 'vitest';

import { GUIDE_CHAPTERS, searchGuideChapters } from './guideContent';

describe('guide/guideContent', () => {
  it('contient des chapitres aux identifiants uniques, dont un chapitre Supertags détaillé', () => {
    const ids = GUIDE_CHAPTERS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const supertags = GUIDE_CHAPTERS.find((c) => c.id === 'supertags');
    expect(supertags).toBeDefined();
    expect(supertags?.featured).toBe(true);
    expect(supertags?.blocks.length).toBeGreaterThanOrEqual(8);
  });

  it('couvre toutes les sections clés demandées', () => {
    const ids = GUIDE_CHAPTERS.map((c) => c.id);
    for (const id of [
      'demarrage-coffres',
      'notes-editeur',
      'supertags',
      'vue-graphique',
      'canvas',
      'tables-taches-calendrier',
      'frise-cartographie',
      'occurrences',
      'assistant-ia',
      'parametres-mode-sur',
    ]) {
      expect(ids).toContain(id);
    }
  });

  it('filtre par recherche insensible à la casse et aux accents', () => {
    const res = searchGuideChapters(GUIDE_CHAPTERS, 'chronologique');
    expect(res.some((c) => c.id === 'supertags')).toBe(true);

    const resAccents = searchGuideChapters(GUIDE_CHAPTERS, 'fleches path:');
    expect(resAccents.map((c) => c.id)).toEqual(['vue-graphique']);

    const resSafe = searchGuideChapters(GUIDE_CHAPTERS, 'mode sur android');
    expect(resSafe.map((c) => c.id)).toEqual(['parametres-mode-sur']);

    expect(searchGuideChapters(GUIDE_CHAPTERS, '   ')).toHaveLength(GUIDE_CHAPTERS.length);
  });
});
