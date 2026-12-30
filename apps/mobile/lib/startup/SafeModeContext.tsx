// ✒️ 123ECRITURE — lib/startup/SafeModeContext.tsx — mode sûr au démarrage Android
//////////////////////////////////////////////////////////////////////////////
//
// Monté au-dessus de VaultsProvider dans App.tsx.
//   • Hors Android (desktop Electron, web, iOS) : totalement inerte
//     (safeMode = false, ready = true, aucun fichier écrit).
//   • Sur Android : écrit le drapeau hors-coffre dans documentDirectory,
//     l'efface après 20 s de réactivité ou au passage propre en arrière-plan,
//     et active le mode sûr si le lancement précédent a été interrompu.
//
//////////////////////////////////////////////////////////////////////////////

import * as FileSystem from 'expo-file-system/legacy';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';

import { createSafeModeController, SAFE_MODE_STABLE_MS, type SafeModeStorage } from './safeModeCore';
import { markStartup } from './startupTrace';

type SafeModeContextValue = {
  safeMode: boolean;
  ready: boolean;
  consecutiveFailures: number;
  reason: string | null;
  exitSafeMode: () => void;
};

const DEFAULT_VALUE: SafeModeContextValue = {
  safeMode: false,
  ready: true,
  consecutiveFailures: 0,
  reason: null,
  exitSafeMode: () => undefined,
};

const SafeModeReactContext = createContext<SafeModeContextValue>(DEFAULT_VALUE);

function createAndroidFlagStorage(): SafeModeStorage {
  const path = `${FileSystem.documentDirectory ?? ''}startup-watchdog.json`;
  return {
    load: async () => {
      if (!FileSystem.documentDirectory) return null;
      const info = await FileSystem.getInfoAsync(path);
      return info.exists ? FileSystem.readAsStringAsync(path) : null;
    },
    save: async (raw) => {
      if (!FileSystem.documentDirectory) return;
      await FileSystem.writeAsStringAsync(path, raw);
    },
  };
}

export function SafeModeProvider({ children }: { children: ReactNode }) {
  const isAndroid = Platform.OS === 'android';
  const [ready, setReady] = useState(() => !isAndroid);
  const [safeMode, setSafeMode] = useState(false);
  const [consecutiveFailures, setConsecutiveFailures] = useState(0);
  const [reason, setReason] = useState<string | null>(null);
  const controllerRef = useRef<ReturnType<typeof createSafeModeController> | null>(null);
  const stableTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armedRef = useRef(false);

  const clearStableTimer = useCallback(() => {
    if (stableTimerRef.current) {
      clearTimeout(stableTimerRef.current);
      stableTimerRef.current = null;
    }
  }, []);

  const scheduleStableClear = useCallback(() => {
    clearStableTimer();
    armedRef.current = true;
    stableTimerRef.current = setTimeout(() => {
      stableTimerRef.current = null;
      if (!armedRef.current) return;
      armedRef.current = false;
      markStartup('safe-mode:stable', 'app réactive 20s, drapeau effacé');
      void controllerRef.current?.markStable();
    }, SAFE_MODE_STABLE_MS);
  }, [clearStableTimer]);

  useEffect(() => {
    if (!isAndroid) return;
    const controller = createSafeModeController({ storage: createAndroidFlagStorage() });
    controllerRef.current = controller;
    let cancelled = false;
    const t0 = Date.now();
    void controller.beginLaunch().then((evaluation) => {
      if (cancelled) return;
      setSafeMode(evaluation.safeMode);
      setConsecutiveFailures(evaluation.consecutiveFailures);
      setReason(evaluation.reason);
      setReady(true);
      markStartup(
        evaluation.safeMode ? 'safe-mode:active' : 'safe-mode:normal',
        evaluation.reason ?? 'démarrage normal',
        Date.now() - t0,
      );
      if (!evaluation.safeMode) scheduleStableClear();
    });

    const sub = AppState.addEventListener('change', (nextState) => {
      if ((nextState === 'background' || nextState === 'inactive') && armedRef.current) {
        armedRef.current = false;
        clearStableTimer();
        markStartup('safe-mode:background-clean', 'drapeau effacé en arrière-plan');
        void controller.markStable();
      }
    });

    return () => {
      cancelled = true;
      clearStableTimer();
      sub.remove();
    };
  }, [isAndroid, scheduleStableClear, clearStableTimer]);

  const exitSafeMode = useCallback(() => {
    setSafeMode(false);
    setReason(null);
    if (isAndroid && controllerRef.current) {
      markStartup('safe-mode:exit', 'réouverture manuelle demandée');
      void controllerRef.current.arm(0);
      scheduleStableClear();
    }
  }, [isAndroid, scheduleStableClear]);

  const value = useMemo<SafeModeContextValue>(
    () => ({ safeMode, ready, consecutiveFailures, reason, exitSafeMode }),
    [safeMode, ready, consecutiveFailures, reason, exitSafeMode],
  );

  return <SafeModeReactContext.Provider value={value}>{children}</SafeModeReactContext.Provider>;
}

export function useSafeMode(): SafeModeContextValue {
  return useContext(SafeModeReactContext);
}
