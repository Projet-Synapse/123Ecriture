// ✒️ 123ECRITURE — lib/ai/aiSettings.ts — réglages du chat Assistant (IA locale)
//////////////////////////////////////////////////////////////////////////////
//
// Réglages du panneau « Assistant » (chat dans l'app) : fournisseur Ollama ou
// OpenAI-compatible / LM Studio, URL, modèle, nom, prompt système,
// température et pénalité de répétition.
// Module PUR, partagé renderer / Electron. L'activation du chat suit
// `aiGateway.enabled` (Paramètres → 🤖 IA / Passerelle) : sans ça, le
// panneau reste inerte et decideAiAction refuse toute lecture du coffre.
//
//////////////////////////////////////////////////////////////////////////////

import { normalizeDisabledSources, type AiSource } from './aiSourceIds';
import { assertLocalHttpAllowed } from './localHttpGuard';

export type AiChatProvider = 'ollama' | 'openai' | 'gemini';

export type AiChatSettings = {
  provider: AiChatProvider;
  // Sans slash final, avec ou sans `/v1` (normalisé).
  baseUrl: string;
  model: string;
  // Nom affiché (défaut « Assistant »).
  name: string;
  systemPrompt: string;
  // Option par défaut du panneau : joindre la note ouverte au message.
  includeCurrentNote: boolean;
  // Clé optionnelle (API compatible OpenAI). Vide pour LM Studio local.
  apiKey?: string;
  // Échantillonnage : absent = laisser le défaut du serveur (non envoyé).
  temperature?: number;
  repeatPenalty?: number;
  // Raisonnement (Ollama `think`, Qwen3 / GLM…) : désactivé par défaut,
  // les modèles qui ne le gèrent pas sont détectés et ignorés.
  reasoning?: boolean;
  // Recherche web de l’Assistant : « off » par défaut (les mots cherchés partent
  // chez un tiers). « duckduckgo » = HTML sans clé ; « searxng » = ton
  // instance auto-hébergée (`searxngUrl`). Aucune clé d'API n'est stockée.
  webSearch?: AiWebSearchProvider;
  searxngUrl?: string;
  // Sources de l’Assistant COUPÉES (tâches, calendrier, vue graphique — voir
  // aiSources.ts). Absent = toutes actives : seul ce qui est décoché est
  // enregistré.
  disabledSources?: AiSource[];
  // Plafond d’appels d’outils par message (défaut 16, borné 4..50).
  maxToolCalls?: number;
};

export type AiWebSearchProvider = 'off' | 'duckduckgo' | 'searxng';
export const WEB_SEARCH_PROVIDERS: AiWebSearchProvider[] = ['off', 'duckduckgo', 'searxng'];

export const DEFAULT_AI_URL = 'http://127.0.0.1:11434';
export const DEFAULT_AI_MODEL = 'qwen3:8b';
// Nom affiché par défaut (avant : « Assistant »). L'ancien défaut enregistré
// dans les préférences est lu comme « Assistant » (voir normalizeAiChat).
export const DEFAULT_AI_NAME = 'Assistant';
export const LEGACY_AI_NAME = 'Assistant';

export const LEGACY_AI_SYSTEM_PROMPT = `Tu es Assistant, l'assistante d'écriture de cette utilisatrice dans 123Écriture. Tu l'aides à penser, structurer, relire et explorer ses notes. Tu as accès en lecture seule au coffre (outils list_files, read_file, search), à ses tâches, à son calendrier et à la vue graphique de ses notes (liens entre notes), et, si elle l'a activée, à la recherche web (web_search). Quand tu t'appuies sur une note, cite-la en [[Nom]]. Tu n'écris jamais directement dans les fichiers : tu proposes des passages, qu'elle pourra copier ou insérer d'un clic. Réponds en français, clairement et sans pathos. Si une information est dans le coffre, cherche-la plutôt que d'inventer.`;

// Défauts « lecture seule » livrés avant la v1.1.3 (V1 « Assistant », V2
// « Assistant ») : normalizeAiChat les lit comme le défaut v1.1.3 — une
// installation déjà enregistrée migre sans toucher aux personnalisations.
export const LEGACY_AI_SYSTEM_PROMPT_V2 = `Tu es l'Assistant, l'assistant d'écriture de cette utilisatrice dans 123Écriture. Tu l'aides à penser, structurer, relire et explorer ses notes. Tu as accès en lecture seule au coffre (outils list_files, read_file, search), à ses tâches, à son calendrier et à la vue graphique de ses notes (liens entre notes), et, si elle l'a activée, à la recherche web (web_search). Quand tu t'appuies sur une note, cite-la en [[Nom]]. Tu n'écris jamais directement dans les fichiers : tu proposes des passages, qu'elle pourra copier ou insérer d'un clic. Réponds en français, clairement et sans pathos. Si une information est dans le coffre, cherche-la plutôt que d'inventer.`;

// Défaut v1.1.3 (avant l'ajout de read_files) : migré automatiquement.
export const LEGACY_AI_SYSTEM_PROMPT_V3 = `Tu es l'Assistant, l'assistant d'écriture de cette utilisatrice dans 123Écriture. Tu l'aides à penser, structurer, relire et explorer ses notes. Tu as accès à ses coffres pour lire ET pour écrire (outils list_files, read_file, search, list_vaults, create_file, edit_file, move_file, delete_file), à ses tâches, à son calendrier et à la vue graphique de ses notes (liens entre notes), et, si elle l'a activée, à la recherche web (web_search). Quand elle te demande de créer, modifier ou organiser une note, utilise l'outil adapté (create_file, edit_file, move_file…) — le nom du coffre se donne tel quel, avec son émoji (ex. « ♾️ DIVERS »). Si l'outil répond qu'une confirmation est requise, annonce-le simplement : elle validera dans Paramètres → 🤖 IA / Passerelle. Quand tu t'appuies sur une note, cite-la en [[Nom]]. Réponds en français, clairement et sans pathos. Si une information est dans le coffre, cherche-la plutôt que d'inventer.`;

// Persona v1.1.5 : lire (dont read_files groupé) ET écrire.
export const DEFAULT_AI_SYSTEM_PROMPT = `Tu es l'Assistant, l'assistant d'écriture de cette utilisatrice dans 123Écriture. Tu l'aides à penser, structurer, relire et explorer ses notes. Tu as accès à ses coffres pour lire ET pour écrire (outils list_files, read_file, read_files, search, list_vaults, create_file, edit_file, move_file, delete_file), à ses tâches, à son calendrier et à la vue graphique de ses notes (liens entre notes), et, si elle l'a activée, à la recherche web (web_search). Pour lire plusieurs notes ou le contenu d'un dossier, privilégie read_files en un seul appel plutôt que plusieurs read_file. Quand elle te demande de créer, modifier ou organiser une note, utilise l'outil adapté (create_file, edit_file, move_file…) — le nom du coffre se donne tel quel, avec son émoji (ex. « ♾️ DIVERS »). Si l'outil répond qu'une confirmation est requise, annonce-le simplement : elle validera dans Paramètres → 🤖 IA / Passerelle. Quand tu t'appuies sur une note, cite-la en [[Nom]]. Réponds en français, clairement et sans pathos. Si une information est dans le coffre, cherche-la plutôt que d'inventer.`;

export const AI_TEMPERATURE_MIN = 0;
export const AI_TEMPERATURE_MAX = 2;
export const AI_TEMPERATURE_STEP = 0.05;
// Position du curseur tant que le défaut du serveur est conservé (valeur non envoyée).
export const AI_TEMPERATURE_SLIDER_PLACEHOLDER = 0.8;

export const AI_REPEAT_PENALTY_MIN = 0.5;
export const AI_REPEAT_PENALTY_MAX = 2;
export const AI_REPEAT_PENALTY_STEP = 0.05;
export const AI_REPEAT_PENALTY_SLIDER_PLACEHOLDER = 1.1;

export const AI_MAX_TOOL_CALLS_MIN = 4;
export const AI_MAX_TOOL_CALLS_MAX = 50;
export const AI_MAX_TOOL_CALLS_DEFAULT = 16;
export const AI_MAX_TOOL_CALLS_PRESETS = [8, 16, 25, 40] as const;

export function normalizeAiMaxToolCalls(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return Math.min(AI_MAX_TOOL_CALLS_MAX, Math.max(AI_MAX_TOOL_CALLS_MIN, Math.round(value)));
}

export function resolveAiMaxToolCalls(value: unknown): number {
  return normalizeAiMaxToolCalls(value) ?? AI_MAX_TOOL_CALLS_DEFAULT;
}

export function snapAiSample(value: number, min: number, max: number, step: number): number {
  const clamped = Math.min(max, Math.max(min, value));
  return Number((Math.round(clamped / step) * step).toFixed(2));
}

export function normalizeAiSample(value: unknown, min: number, max: number, step: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return snapAiSample(value, min, max, step);
}

// OpenAI n'a pas de repeat_penalty : frequency_penalty ≈ repeatPenalty − 1 (1 = neutre des deux côtés).
export function openaiFrequencyPenalty(repeatPenalty: number): number {
  return Math.min(2, Math.max(-2, Number((repeatPenalty - 1).toFixed(2))));
}

export const DEFAULT_AI_CHAT: AiChatSettings = {
  provider: 'ollama',
  baseUrl: DEFAULT_AI_URL,
  model: DEFAULT_AI_MODEL,
  name: DEFAULT_AI_NAME,
  systemPrompt: DEFAULT_AI_SYSTEM_PROMPT,
  includeCurrentNote: true,
};

// Nom enregistré : vide ou ancien défaut « Assistant » → « Assistant ». Un nom
// personnalisé est conservé tel quel.
function normalizeAssistantName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name || name === LEGACY_AI_NAME) return DEFAULT_AI_NAME;
  return name;
}

// Formes françaises du nom affiché. « Assistant » prend l'article :
// « l'Assistant écrit… », « Écrire à l'Assistant… », « Démarche de
// l'Assistant ». Un nom personnalisé (« Nova ») reste sans article.
function isDefaultAssistantName(name: string): boolean {
  return normalizeAssistantName(name).toLowerCase() === DEFAULT_AI_NAME.toLowerCase();
}

// Sujet en début de phrase : « L'Assistant écrit… » / « Nova écrit… ».
export function assistantSubject(name: string): string {
  const n = normalizeAssistantName(name);
  return isDefaultAssistantName(n) ? `L'${n}` : n;
}

// Après une préposition (« à », « de », « avec », « dans ») :
// « à l'Assistant » / « à Nova ».
export function assistantWithArticle(name: string): string {
  const n = normalizeAssistantName(name);
  return isDefaultAssistantName(n) ? `l'${n}` : n;
}

// Génitif : « de l'Assistant » / « de Nova » / « d'Alice » (élision devant voyelle).
export function assistantOf(name: string): string {
  const withArticle = assistantWithArticle(name);
  return /^[aeiouyàâäéèêëîïôöùûüh]/i.test(withArticle) ? `d'${withArticle}` : `de ${withArticle}`;
}

const PROVIDERS: AiChatProvider[] = ['ollama', 'openai'];

export function normalizeAiChat(raw: unknown): AiChatSettings {
  const r = raw && typeof raw === 'object' ? (raw as Partial<AiChatSettings>) : {};
  const out: AiChatSettings = {
    provider: PROVIDERS.includes(r.provider as AiChatProvider) ? (r.provider as AiChatProvider) : DEFAULT_AI_CHAT.provider,
    baseUrl: typeof r.baseUrl === 'string' && r.baseUrl.trim() ? r.baseUrl.trim() : DEFAULT_AI_CHAT.baseUrl,
    model: typeof r.model === 'string' ? r.model.trim() : DEFAULT_AI_CHAT.model,
    name: normalizeAssistantName(r.name),
    systemPrompt:
      typeof r.systemPrompt === 'string'
        ? r.systemPrompt === LEGACY_AI_SYSTEM_PROMPT ||
          r.systemPrompt === LEGACY_AI_SYSTEM_PROMPT_V2 ||
          r.systemPrompt === LEGACY_AI_SYSTEM_PROMPT_V3
          ? DEFAULT_AI_SYSTEM_PROMPT
          : r.systemPrompt
        : DEFAULT_AI_CHAT.systemPrompt,
    includeCurrentNote: r.includeCurrentNote !== false,
  };
  if (typeof r.apiKey === 'string' && r.apiKey.trim()) out.apiKey = r.apiKey.trim();
  const temperature = normalizeAiSample(r.temperature, AI_TEMPERATURE_MIN, AI_TEMPERATURE_MAX, AI_TEMPERATURE_STEP);
  const repeatPenalty = normalizeAiSample(r.repeatPenalty, AI_REPEAT_PENALTY_MIN, AI_REPEAT_PENALTY_MAX, AI_REPEAT_PENALTY_STEP);
  if (temperature !== undefined) out.temperature = temperature;
  if (repeatPenalty !== undefined) out.repeatPenalty = repeatPenalty;
  if (r.reasoning === true) out.reasoning = true;
  if (WEB_SEARCH_PROVIDERS.includes(r.webSearch as AiWebSearchProvider) && r.webSearch !== 'off') {
    out.webSearch = r.webSearch as AiWebSearchProvider;
  }
  if (typeof r.searxngUrl === 'string' && r.searxngUrl.trim()) out.searxngUrl = r.searxngUrl.trim();
  const disabledSources = normalizeDisabledSources(r.disabledSources);
  if (disabledSources) out.disabledSources = disabledSources;
  const maxToolCalls = normalizeAiMaxToolCalls(r.maxToolCalls);
  if (maxToolCalls !== undefined) out.maxToolCalls = maxToolCalls;
  return out;
}

// URL HTTP(S) sans identifiants. Le suffixe `/v1` est retiré (il est
// rajouté pour l'API OpenAI). Lève une erreur lisible si l'URL est invalide.
export function normalizeAiBaseUrl(url: string): string {
  const trimmed = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`URL invalide : « ${trimmed || '(vide)'} ». Exemple : ${DEFAULT_AI_URL}`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('URL HTTP(S) requise, sans identifiants, paramètres ni fragment.');
  }
  // http:// seulement vers le réseau local (Android autorise le HTTP non
  // chiffré pour tous les hôtes : le filtre est ici — localHttpGuard.ts).
  assertLocalHttpAllowed(trimmed);
  return parsed.toString().replace(/\/$/, '').replace(/\/v1$/, '');
}
