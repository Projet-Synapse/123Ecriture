import { describe, expect, test } from 'vitest';

import { buildEllieSystemPrompt } from '../ai/ellieChat';
import { supertagGuide } from './guide';
import { normalizeSupertagsFile, updateSupertag } from './supertags';

const file = normalizeSupertagsFile({ supertags: [
  { id: 'p', name: 'personnage', guide: 'Respecter la fiche.', fields: [] },
  { id: 'm', name: 'mage', extends: 'p', guide: 'Pas de nouveaux sorts.', fields: [] },
  { id: 'l', name: 'lieu', fields: [] },
] });

describe('guide pour l’Assistant', () => {
  test('consignes du supertag et de ses ancêtres, sans doublon', () => {
    expect(supertagGuide(file.supertags, ['mage', 'personnage']).split('\n').sort()).toEqual(['#mage : Pas de nouveaux sorts.', '#personnage : Respecter la fiche.']);
    expect(supertagGuide(file.supertags, ['mage'])).toContain('Respecter la fiche.');
    expect(supertagGuide(file.supertags, ['lieu'])).toBe('');
    expect(updateSupertag(file, 'l', { guide: '  Décrire.  ' }, 'n').supertags[2].guide).toBe('Décrire.');
  });
  test('joint au prompt avec la note, jamais si la note est refusée (aiLock)', () => {
    const settings = { systemPrompt: '' } as Parameters<typeof buildEllieSystemPrompt>[0];
    const note = { relPath: 'Lyra.md', name: 'Lyra', content: 'texte', guide: '#mage : Pas de nouveaux sorts.' };
    expect(buildEllieSystemPrompt(settings, note, true)).toContain('Pas de nouveaux sorts.');
    expect(buildEllieSystemPrompt(settings, note, true, 'note verrouillée')).not.toContain('Pas de nouveaux sorts.');
    expect(buildEllieSystemPrompt(settings, note, false)).not.toContain('Pas de nouveaux sorts.');
  });
});
