// ✒️ 123ECRITURE — lib/ai/aiGeminiStorage.ts — profil Gemini dans le stockage privé de l'appli
//////////////////////////////////////////////////////////////////////////////
//
// La clé API Gemini reste SUR L'APPAREIL, jamais dans le coffre (donc jamais
// synchronisée) :
//   • Desktop (Electron) et web : localStorage du renderer ;
//   • Android : fichier du stockage privé (documentDirectory).
// Même principe que les rapports de signalement (aiReportStorage.ts).
//
//////////////////////////////////////////////////////////////////////////////

import { useEffect, useState } from 'react';

import { DEFAULT_GEMINI_PROFILE, normalizeGeminiProfile, serializeGeminiProfile, type AiGeminiProfile } from './aiGeminiProfile';

export const AI_GEMINI_STORAGE_KEY = '123ecriture.ai-gemini.v1';
export const AI_GEMINI_FILE_NAME = '123ecriture-ai-gemini.json';

export type AiGeminiBackend = {
  read: () => Promise<string | null>;
  write: (text: string) => Promise<void>;
};

function localStorageBackend(): AiGeminiBackend | null {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (!ls) return null;
    return {
      read: async () => ls.getItem(AI_GEMINI_STORAGE_KEY),
      write: async (text) => ls.setItem(AI_GEMINI_STORAGE_KEY, text),
    };
  } catch {
    return null;
  }
}

async function nativeBackend(): Promise<AiGeminiBackend | null> {
  try {
    const FileSystem = await import('expo-file-system/legacy');
    const dir = FileSystem.documentDirectory;
    if (!dir) return null;
    const path = `${dir}${AI_GEMINI_FILE_NAME}`;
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

let backendPromise: Promise<AiGeminiBackend | null> | null = null;

function backend(): Promise<AiGeminiBackend | null> {
  if (!backendPromise) {
    const ls = localStorageBackend();
    backendPromise = ls ? Promise.resolve(ls) : nativeBackend();
  }
  return backendPromise;
}

export function setAiGeminiBackendForTests(next: AiGeminiBackend | null): void {
  backendPromise = next ? Promise.resolve(next) : null;
  cached = null;
}

let cached: AiGeminiProfile | null = null;
const listeners = new Set<(profile: AiGeminiProfile) => void>();

export function subscribeGeminiProfile(listener: (profile: AiGeminiProfile) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function loadGeminiProfile(): Promise<AiGeminiProfile> {
  if (cached) return cached;
  const b = await backend();
  let profile = DEFAULT_GEMINI_PROFILE;
  if (b) {
    try {
      profile = normalizeGeminiProfile(await b.read());
    } catch {
      profile = DEFAULT_GEMINI_PROFILE;
    }
  }
  cached = profile;
  return profile;
}

let chain: Promise<unknown> = Promise.resolve();

export function updateGeminiProfile(patch: Partial<AiGeminiProfile>): Promise<AiGeminiProfile> {
  const run = chain.then(async () => {
    const current = await loadGeminiProfile();
    const next = normalizeGeminiProfile({ ...current, ...patch });
    const b = await backend();
    if (b) await b.write(serializeGeminiProfile(next));
    cached = next;
    for (const l of listeners) l(next);
    return next;
  });
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

// Profil courant, rechargé quand il change (Paramètres ↔ panneau).
export function useGeminiProfile(): [AiGeminiProfile, (patch: Partial<AiGeminiProfile>) => Promise<AiGeminiProfile>] {
  const [profile, setProfile] = useState<AiGeminiProfile>(cached ?? DEFAULT_GEMINI_PROFILE);
  useEffect(() => {
    let alive = true;
    const unsubscribe = subscribeGeminiProfile((next) => {
      if (alive) setProfile(next);
    });
    void loadGeminiProfile().then((p) => {
      if (alive) setProfile(p);
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);
  return [profile, updateGeminiProfile];
}
