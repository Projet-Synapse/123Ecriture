// ✒️ 123ECRITURE — lib/ai/aiReportStorage.ts — rapports de signalement dans le stockage privé de l'appli
//////////////////////////////////////////////////////////////////////////////
//
// Les rapports de signalement de l'Assistant restent DANS L'APPLI, sur
// l'appareil, jamais dans le coffre (donc jamais synchronisés ni visibles
// par une IA externe) :
//   • Android : fichier du stockage privé (documentDirectory), comme les
//     préférences natives et la session ;
//   • Desktop (Electron) et web : localStorage du renderer.
// Les écritures passent par une file unique (lecture-modification-écriture)
// pour ne pas perdre un rapport écrit en même temps qu'une suppression.
//
//////////////////////////////////////////////////////////////////////////////

import { addAiReport, parseAiReports, removeAiReport, serializeAiReports, type AiReport } from './aiReports';

export const AI_REPORTS_STORAGE_KEY = '123ecriture.ai-reports.v1';
export const AI_REPORTS_FILE_NAME = '123ecriture-ai-reports.json';

export type AiReportBackend = {
  read: () => Promise<string | null>;
  write: (text: string) => Promise<void>;
};

function localStorageBackend(): AiReportBackend | null {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (!ls) return null;
    return {
      read: async () => ls.getItem(AI_REPORTS_STORAGE_KEY),
      write: async (text) => ls.setItem(AI_REPORTS_STORAGE_KEY, text),
    };
  } catch {
    return null;
  }
}

async function nativeBackend(): Promise<AiReportBackend | null> {
  try {
    const FileSystem = await import('expo-file-system/legacy');
    const dir = FileSystem.documentDirectory;
    if (!dir) return null;
    const path = `${dir}${AI_REPORTS_FILE_NAME}`;
    return {
      read: async () => {
        try {
          return await FileSystem.readAsStringAsync(path);
        } catch {
          return null;
        }
      },
      write: async (text) => {
        await FileSystem.writeAsStringAsync(path, text);
      },
    };
  } catch {
    return null;
  }
}

let backendPromise: Promise<AiReportBackend | null> | null = null;

function backend(): Promise<AiReportBackend | null> {
  if (!backendPromise) {
    // Desktop (Electron) et web ont un localStorage ; Android natif n'en a pas.
    const ls = localStorageBackend();
    backendPromise = ls ? Promise.resolve(ls) : nativeBackend();
  }
  return backendPromise;
}

// Pour les tests : remplace le support de stockage.
export function setAiReportBackendForTests(next: AiReportBackend | null): void {
  backendPromise = next ? Promise.resolve(next) : null;
}

export async function loadAiReports(): Promise<AiReport[]> {
  const b = await backend();
  if (!b) return [];
  try {
    return parseAiReports(await b.read());
  } catch {
    return [];
  }
}

let chain: Promise<unknown> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(task, task);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function mutate(change: (reports: AiReport[]) => AiReport[]): Promise<AiReport[]> {
  return enqueue(async () => {
    const b = await backend();
    const current = b ? parseAiReports(await b.read().catch(() => null)) : [];
    const next = change(current);
    if (b) await b.write(serializeAiReports(next));
    notify(next);
    return next;
  });
}

export async function saveAiReport(report: AiReport): Promise<AiReport[]> {
  return mutate((reports) => addAiReport(reports, report));
}

export async function deleteAiReport(id: string): Promise<AiReport[]> {
  return mutate((reports) => removeAiReport(reports, id));
}

export async function clearAiReports(): Promise<AiReport[]> {
  return mutate(() => []);
}

// Abonnement (vue des rapports, rappel des leçons).
const listeners = new Set<(reports: AiReport[]) => void>();

function notify(reports: AiReport[]): void {
  for (const listener of listeners) listener(reports);
}

export function subscribeAiReports(listener: (reports: AiReport[]) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
