// ✒️ 123ECRITURE — lib/startup/safeModeCore.ts — logique pure du démarrage de secours Android
//////////////////////////////////////////////////////////////////////////////
//
// Détecte un gel ou un crash survenu pendant le démarrage précédent sur
// Android :
//   • au lancement normal, un drapeau `inProgress: true` est écrit hors du
//     coffre (documentDirectory) ;
//   • il est effacé (`inProgress: false`) dès que l'app est restée réactive
//     pendant SAFE_MODE_STABLE_MS (~20 s) ou qu'elle passe proprement en
//     arrière-plan ;
//   • si ce drapeau est encore présent au lancement suivant (l'app a été
//     tuée par Android / ANR / OOM avant les 20 s), l'app démarre en mode
//     sûr : aucun coffre ouvert automatiquement, aucune synchro auto, aucun
//     index automatique.
//
// Invariants :
//   • Module PUR (aucun import React / React Native / Expo) : testable en Node.
//   • Ne modifie ni ne supprime JAMAIS aucune donnée de coffre.
//
//////////////////////////////////////////////////////////////////////////////

export const SAFE_MODE_STABLE_MS = 20_000;
export const SAFE_MODE_FAILURE_THRESHOLD = 1;

export type StartupFlagState = {
  v: 1;
  inProgress: boolean;
  startedAt: number;
  consecutiveFailures: number;
  lastFailureAt?: number;
};

export type SafeModeStorage = {
  load: () => Promise<string | null>;
  save: (raw: string) => Promise<void>;
};

export type LaunchEvaluation = {
  safeMode: boolean;
  consecutiveFailures: number;
  nextFlag: StartupFlagState;
  reason: string | null;
};

export function parseStartupFlag(raw: string | null | undefined): StartupFlagState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StartupFlagState> | null;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.inProgress !== 'boolean') return null;
    return {
      v: 1,
      inProgress: parsed.inProgress,
      startedAt: typeof parsed.startedAt === 'number' && Number.isFinite(parsed.startedAt) ? parsed.startedAt : 0,
      consecutiveFailures:
        typeof parsed.consecutiveFailures === 'number' && Number.isFinite(parsed.consecutiveFailures) && parsed.consecutiveFailures >= 0
          ? Math.floor(parsed.consecutiveFailures)
          : 0,
      ...(typeof parsed.lastFailureAt === 'number' && Number.isFinite(parsed.lastFailureAt)
        ? { lastFailureAt: parsed.lastFailureAt }
        : {}),
    };
  } catch {
    return null;
  }
}

export function evaluateLaunch(
  prev: StartupFlagState | null,
  now: number,
  threshold: number = SAFE_MODE_FAILURE_THRESHOLD,
): LaunchEvaluation {
  if (prev?.inProgress) {
    const consecutiveFailures = prev.consecutiveFailures + 1;
    if (consecutiveFailures >= threshold) {
      return {
        safeMode: true,
        consecutiveFailures,
        // En mode sûr on ne réarme PAS inProgress : fermer l'app depuis le
        // mode sûr ne doit pas la piéger en mode sûr indéfiniment. Le drapeau
        // sera réarmé si l'utilisatrice quitte le mode sûr pour rouvrir le coffre.
        nextFlag: {
          v: 1,
          inProgress: false,
          startedAt: now,
          consecutiveFailures,
          lastFailureAt: now,
        },
        reason:
          consecutiveFailures > 1
            ? `${consecutiveFailures} démarrages interrompus de suite`
            : 'le démarrage précédent a été interrompu',
      };
    }
    return {
      safeMode: false,
      consecutiveFailures,
      nextFlag: {
        v: 1,
        inProgress: true,
        startedAt: now,
        consecutiveFailures,
        lastFailureAt: now,
      },
      reason: null,
    };
  }
  return {
    safeMode: false,
    consecutiveFailures: 0,
    nextFlag: {
      v: 1,
      inProgress: true,
      startedAt: now,
      consecutiveFailures: 0,
    },
    reason: null,
  };
}

export function buildClearedFlag(now: number): StartupFlagState {
  return {
    v: 1,
    inProgress: false,
    startedAt: now,
    consecutiveFailures: 0,
  };
}

export function buildArmedFlag(now: number, consecutiveFailures = 0): StartupFlagState {
  return {
    v: 1,
    inProgress: true,
    startedAt: now,
    consecutiveFailures,
  };
}

export function createSafeModeController(deps: {
  storage: SafeModeStorage;
  now?: () => number;
  threshold?: number;
}) {
  const now = deps.now ?? Date.now;
  const threshold = deps.threshold ?? SAFE_MODE_FAILURE_THRESHOLD;

  return {
    async beginLaunch(): Promise<LaunchEvaluation> {
      const raw = await deps.storage.load().catch(() => null);
      const prev = parseStartupFlag(raw);
      const evaluation = evaluateLaunch(prev, now(), threshold);
      await deps.storage.save(JSON.stringify(evaluation.nextFlag)).catch(() => undefined);
      return evaluation;
    },
    async markStable(): Promise<void> {
      await deps.storage.save(JSON.stringify(buildClearedFlag(now()))).catch(() => undefined);
    },
    async arm(consecutiveFailures = 0): Promise<void> {
      await deps.storage.save(JSON.stringify(buildArmedFlag(now(), consecutiveFailures))).catch(() => undefined);
    },
  };
}
