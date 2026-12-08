import { describe, expect, it } from 'vitest';
import {
  conflictCopyName,
  conflictStrategyFor,
  freeConflictCopyName,
  normalizeConflictResolution,
} from './conflictResolution';
import { DEFAULT_SYNC_SETTINGS, normalizeSyncSettings } from './syncSettings';

describe('réglage « Résolution des conflits »', () => {
  it('défaut = Fusionner automatiquement ; valeur inconnue = défaut', () => {
    expect(DEFAULT_SYNC_SETTINGS.conflictResolution).toBe('merge');
    expect(normalizeSyncSettings({}).conflictResolution).toBe('merge');
    expect(normalizeSyncSettings({ conflictResolution: 'n’importe quoi' }).conflictResolution).toBe('merge');
    expect(normalizeConflictResolution(undefined)).toBe('merge');
  });
  it('« Créer un fichier de conflit » est conservé (persisté)', () => {
    expect(normalizeSyncSettings({ conflictResolution: 'conflict-file' }).conflictResolution).toBe('conflict-file');
  });
  it('les autres réglages de synchro ne sont pas perdus', () => {
    const s = normalizeSyncSettings({ enabled: false, conflictResolution: 'conflict-file', linkPreference: { r1: 'local' } });
    expect(s.enabled).toBe(false);
    expect(s.linkPreference).toEqual({ r1: 'local' });
  });
});

describe('stratégie par conflit', () => {
  it('fusion : comportement historique pour tout fichier', () => {
    expect(conflictStrategyFor('merge', 'Notes/a.md')).toBe('merge');
    expect(conflictStrategyFor('merge', '.123ecriture/tasks.json')).toBe('merge');
  });
  it('fichier de conflit : notes et pièces jointes, pas la configuration structurée', () => {
    expect(conflictStrategyFor('conflict-file', 'Notes/a.md')).toBe('conflict-file');
    expect(conflictStrategyFor('conflict-file', 'img/photo.png')).toBe('conflict-file');
    expect(conflictStrategyFor('conflict-file', '.123ecriture/tasks.json')).toBe('merge');
  });
});

describe('nom de la copie de conflit', () => {
  const d = new Date('2026-12-08T10:59:00Z');
  it('à côté de la note, même extension', () => {
    expect(conflictCopyName('Notes/Idées.md', 'PC', d)).toBe('Notes/Idées (conflit PC 2026-12-08 10h59).md');
    expect(conflictCopyName('racine.md', 'Pixel', d)).toBe('racine (conflit Pixel 2026-12-08 10h59).md');
    expect(conflictCopyName('img/photo.png', 'PC', d)).toBe('img/photo (conflit PC 2026-12-08 10h59).png');
  });
  it('nom d’appareil nettoyé (pas de séparateur de chemin)', () => {
    expect(conflictCopyName('a.md', 'PC/Salon', d)).toBe('a (conflit PC Salon 2026-12-08 10h59).md');
  });
  it('nom libre si le premier est pris', () => {
    const first = conflictCopyName('a.md', 'PC', d);
    expect(freeConflictCopyName('a.md', 'PC', d, new Set())).toBe(first);
    expect(freeConflictCopyName('a.md', 'PC', d, new Set([first]))).toBe('a (conflit PC 2 2026-12-08 10h59).md');
  });
});

describe('réactivation de la synchronisation après mise à jour', () => {
  it('« Reprendre » lève la pause sans enregistrer de priorité local/distant', async () => {
    const { loadSyncSettings, saveSyncSettings, resumeSyncAfterUpdate } = await import('./syncSettings');
    saveSyncSettings({ ...loadSyncSettings(), pausedAfterUpdate: true, conflictResolution: 'conflict-file' });
    resumeSyncAfterUpdate();
    const s = loadSyncSettings();
    expect(s.pausedAfterUpdate).toBe(false);
    expect(s.linkPreference).toEqual({});
    // Le réglage persistant est conservé à la reprise.
    expect(s.conflictResolution).toBe('conflict-file');
  });
});
