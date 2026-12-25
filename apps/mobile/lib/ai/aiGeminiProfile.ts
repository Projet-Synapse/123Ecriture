// ✒️ 123ECRITURE — lib/ai/aiGeminiProfile.ts — profil « IA tierce Gemini » (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Profil séparé des réglages de l'IA locale (Murphy : Ollama / LM Studio),
// pour basculer de l'un à l'autre sans retaper l'URL de Murphy.
// Le profil ENTIER (clé comprise) vit dans le stockage privé de l'appareil
// (aiGeminiStorage.ts), jamais dans les préférences ni dans le coffre :
// preferences.json du coffre est synchronisé.
//
//////////////////////////////////////////////////////////////////////////////

import type { AiChatSettings } from './aiSettings';
import { DEFAULT_GEMINI_MODEL } from './aiGemini';

export type AiGeminiProfile = {
  // true = l'Assistant utilise Gemini ; false = l'IA locale (Murphy).
  active: boolean;
  model: string;
  apiKey: string;
};

export const DEFAULT_GEMINI_PROFILE: AiGeminiProfile = { active: false, model: DEFAULT_GEMINI_MODEL, apiKey: '' };

export function normalizeGeminiProfile(raw: unknown): AiGeminiProfile {
  let r: Record<string, unknown> = {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object') r = parsed as Record<string, unknown>;
    } catch {
      /* illisible → défauts */
    }
  } else if (raw && typeof raw === 'object') {
    r = raw as Record<string, unknown>;
  }
  // Modèle vide toléré pendant la saisie (l'envoi demande alors de choisir un modèle).
  const model = typeof r.model === 'string' ? r.model.trim().replace(/^models\//, '') : DEFAULT_GEMINI_MODEL;
  return {
    active: r.active === true,
    model,
    apiKey: typeof r.apiKey === 'string' ? r.apiKey.trim() : '',
  };
}

export function serializeGeminiProfile(profile: AiGeminiProfile): string {
  return JSON.stringify(normalizeGeminiProfile(profile));
}

// Réglages effectifs de l'Assistant : ceux de l'IA locale, ou, si Gemini est
// actif, les mêmes réglages partagés (nom, prompt, température, sources…)
// avec le fournisseur, le modèle et la clé de Gemini.
export function resolveActiveAiChat(local: AiChatSettings, profile: AiGeminiProfile): AiChatSettings {
  if (!profile.active) return local;
  const { apiKey: _localKey, repeatPenalty: _repeat, ...shared } = local;
  void _localKey;
  void _repeat;
  return {
    ...shared,
    provider: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    model: profile.model,
    ...(profile.apiKey ? { apiKey: profile.apiKey } : {}),
  };
}
