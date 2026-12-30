import { describe, expect, it } from 'vitest';

import {
  buildClearedFlag,
  createSafeModeController,
  evaluateLaunch,
  parseStartupFlag,
  type SafeModeStorage,
} from './safeModeCore';
import { getStartupTrace, markStartup, measureStartup, resetStartupTrace } from './startupTrace';

function memoryStorage(initial: string | null = null): SafeModeStorage & { raw: string | null } {
  const store = {
    raw: initial,
    async load() {
      return store.raw;
    },
    async save(next: string) {
      store.raw = next;
    },
  };
  return store;
}

describe('safeModeCore', () => {
  it('premier lancement sans drapeau : démarrage normal et drapeau armé', () => {
    const res = evaluateLaunch(null, 1000);
    expect(res.safeMode).toBe(false);
    expect(res.consecutiveFailures).toBe(0);
    expect(res.nextFlag.inProgress).toBe(true);
  });

  it('lancement précédent proprement terminé : démarrage normal', () => {
    const res = evaluateLaunch(buildClearedFlag(1000), 2000);
    expect(res.safeMode).toBe(false);
    expect(res.consecutiveFailures).toBe(0);
    expect(res.nextFlag.inProgress).toBe(true);
  });

  it('drapeau encore présent au lancement suivant : active le mode sûr et désarme inProgress', () => {
    const first = evaluateLaunch(null, 1000);
    const second = evaluateLaunch(first.nextFlag, 5000);
    expect(second.safeMode).toBe(true);
    expect(second.consecutiveFailures).toBe(1);
    expect(second.nextFlag.inProgress).toBe(false);
    expect(second.reason).toContain('interrompu');

    // Quitter l'app depuis le mode sûr ne la bloque pas indéfiniment au lancement suivant
    const third = evaluateLaunch(second.nextFlag, 9000);
    expect(third.safeMode).toBe(false);
    expect(third.nextFlag.inProgress).toBe(true);
  });

  it('seuil à 2 échecs consécutifs respecté', () => {
    const s1 = evaluateLaunch(null, 1000, 2);
    const s2 = evaluateLaunch(s1.nextFlag, 2000, 2);
    expect(s2.safeMode).toBe(false);
    expect(s2.consecutiveFailures).toBe(1);
    const s3 = evaluateLaunch(s2.nextFlag, 3000, 2);
    expect(s3.safeMode).toBe(true);
    expect(s3.consecutiveFailures).toBe(2);
  });

  it('contrôleur complet : crash -> mode sûr -> sortie manuelle -> stabilisation', async () => {
    let t = 1000;
    const storage = memoryStorage();
    const ctrl = createSafeModeController({ storage, now: () => (t += 100) });

    const launch1 = await ctrl.beginLaunch();
    expect(launch1.safeMode).toBe(false);
    expect(parseStartupFlag(storage.raw)?.inProgress).toBe(true);

    // Crash simulé (markStable jamais appelé)
    const launch2 = await ctrl.beginLaunch();
    expect(launch2.safeMode).toBe(true);
    expect(parseStartupFlag(storage.raw)?.inProgress).toBe(false);

    // L'utilisatrice quitte le mode sûr pour rouvrir son coffre : réarmé
    await ctrl.arm();
    expect(parseStartupFlag(storage.raw)?.inProgress).toBe(true);

    // L'app tient 20 s : effacé
    await ctrl.markStable();
    expect(parseStartupFlag(storage.raw)?.inProgress).toBe(false);

    const launch3 = await ctrl.beginLaunch();
    expect(launch3.safeMode).toBe(false);
  });

  it('ignore un JSON corrompu sans bloquer le démarrage', () => {
    expect(parseStartupFlag('{invalide')).toBeNull();
    expect(parseStartupFlag(null)).toBeNull();
  });
});

describe('startupTrace', () => {
  it('enregistre les étapes et mesures de durée', async () => {
    resetStartupTrace(Date.now());
    markStartup('boot', 'test');
    const out = await measureStartup('step', async () => 42, 'ok');
    expect(out).toBe(42);
    const trace = getStartupTrace();
    expect(trace.length).toBe(2);
    expect(trace[0].stage).toBe('boot');
    expect(trace[1].stage).toBe('step');
    expect(typeof trace[1].durationMs).toBe('number');
  });
});
