import { beforeEach, describe, expect, it } from 'vitest';

import { isUpdatePostponed, postponeUpdate, resetPostponedUpdates, updatePromptView } from './updatePromptCore';

describe('updatePromptCore', () => {
  beforeEach(() => resetPostponedUpdates());

  it('propose Oui / Pas maintenant quand une version est disponible', () => {
    const v = updatePromptView({ kind: 'offer', version: '1.1.8' });
    expect(v.primaryLabel).toBe('Oui');
    expect(v.secondaryLabel).toBe('Pas maintenant');
    expect(v.detail).toContain('1.1.8');
  });

  it('montre la progression, la fin et l’erreur', () => {
    expect(updatePromptView({ kind: 'downloading', version: '1.1.8', percent: 42.4 }).detail).toContain('42 %');
    expect(updatePromptView({ kind: 'downloading', version: null, percent: null }).primaryLabel).toBeNull();
    expect(updatePromptView({ kind: 'ready', version: '1.1.8' }).detail).toContain('redémarre');
    expect(updatePromptView({ kind: 'offer', version: '1.1.8', downloaded: true }).primaryLabel).toBe('Oui');
    expect(updatePromptView({ kind: 'handed-off', version: '1.1.8' }).primaryLabel).toBe('Rouvrir le téléchargement');
    expect(updatePromptView({ kind: 'error', message: 'réseau' }).primaryLabel).toBe('Réessayer');
  });

  it('« Pas maintenant » vaut pour ce lancement seulement', () => {
    expect(isUpdatePostponed('1.1.8')).toBe(false);
    postponeUpdate('1.1.8');
    expect(isUpdatePostponed('1.1.8')).toBe(true);
    resetPostponedUpdates();
    expect(isUpdatePostponed('1.1.8')).toBe(false);
  });
});
