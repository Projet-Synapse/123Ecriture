// ✒️ 123ECRITURE — lib/startup/startupTrace.ts — traces de durée au démarrage (logcat / journal)
//////////////////////////////////////////////////////////////////////////////
//
// Mesure chaque étape du démarrage (mode sûr, registre des coffres, cache
// d'arborescence, parcours natif, index des liens, synchro de démarrage) et
// journalise via console.info (visible dans Android logcat sous ReactNativeJS).
// Zéro I/O disque, tampon circulaire en mémoire (max 64 entrées).
//
//////////////////////////////////////////////////////////////////////////////

export type StartupTraceEntry = {
  stage: string;
  atMs: number;
  durationMs?: number;
  detail?: string;
};

const MAX_ENTRIES = 64;
let bootEpochMs = Date.now();
const entries: StartupTraceEntry[] = [];

export function resetStartupTrace(nowMs = Date.now()): void {
  bootEpochMs = nowMs;
  entries.length = 0;
}

export function getStartupTrace(): readonly StartupTraceEntry[] {
  return entries;
}

export function markStartup(stage: string, detail?: string, durationMs?: number): StartupTraceEntry {
  const atMs = Math.max(0, Date.now() - bootEpochMs);
  const entry: StartupTraceEntry = {
    stage,
    atMs,
    ...(durationMs !== undefined ? { durationMs: Math.round(durationMs) } : {}),
    ...(detail ? { detail } : {}),
  };
  if (entries.length >= MAX_ENTRIES) entries.shift();
  entries.push(entry);
  const durPart = entry.durationMs !== undefined ? ` (${entry.durationMs} ms)` : '';
  const detPart = entry.detail ? ` — ${entry.detail}` : '';
  console.info(`[startup] +${entry.atMs}ms ${entry.stage}${durPart}${detPart}`);
  return entry;
}

export async function measureStartup<T>(
  stage: string,
  fn: () => Promise<T>,
  detail?: string,
): Promise<T> {
  const t0 = Date.now();
  try {
    const result = await fn();
    markStartup(stage, detail, Date.now() - t0);
    return result;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    markStartup(`${stage}:error`, detail ? `${detail} (${msg})` : msg, Date.now() - t0);
    throw error;
  }
}
