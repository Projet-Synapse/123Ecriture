import { describe, expect, it } from 'vitest';

import { clipMiddle, modelButtonLabel, modelChoices, shortModelName } from './ellieModelLabel';

describe('nom court du modèle', () => {
  it('retire le préfixe de registre', () => {
    expect(shortModelName('hf.co/user/gemma-3-12b:Q4_K_M')).toBe('gemma-3-12b:Q4_K_M');
    expect(shortModelName('qwen3:8b')).toBe('qwen3:8b');
    expect(shortModelName('  ')).toBe('');
  });

  it('coupe au milieu les noms trop longs', () => {
    expect(clipMiddle('abcdefghij', 20)).toBe('abcdefghij');
    const clipped = clipMiddle('llama-3.1-8b-instruct-q4_K_M-extra', 16);
    expect(clipped.length).toBe(16);
    expect(clipped).toContain('…');
    expect(clipped.startsWith('llama')).toBe(true);
  });

  it('bouton : « Modèle » si aucun modèle', () => {
    expect(modelButtonLabel('')).toBe('Modèle');
    expect(modelButtonLabel('qwen3:8b')).toBe('qwen3:8b');
  });
});

describe('liste des modèles', () => {
  it('sans doublon, triée, avec le modèle actif même absent du serveur', () => {
    expect(modelChoices(['qwen3:8b', 'gemma3', 'qwen3:8b', ' '], 'llama3')).toEqual(['llama3', 'gemma3', 'qwen3:8b']);
    expect(modelChoices(['b', 'a'], 'a')).toEqual(['a', 'b']);
  });
});
