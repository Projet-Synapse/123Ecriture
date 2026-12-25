// ✒️ 123ECRITURE — lib/ai/aiGemini.ts — IA tierce Gemini (Google AI Studio) pour l'Assistant
//////////////////////////////////////////////////////////////////////////////
//
// Appels NATIFS de l'API Gemini (v1beta) : liste des modèles, génération en
// flux (streamGenerateContent?alt=sse), appels d'outils (functionDeclarations
// / functionCall / functionResponse) et images jointes (inlineData).
// La clé passe dans l'en-tête « x-goog-api-key », jamais dans l'URL (une URL
// peut finir dans un journal ou un message d'erreur).
//
// Signatures de réflexion (« thoughtSignature ») : les modèles Gemini 3 et 4
// les exigent en retour lors des appels d'outils. Elles sont conservées sur
// l'appel d'outil (AiToolCall.thoughtSignature) et renvoyées telles quelles.
//
//////////////////////////////////////////////////////////////////////////////

import type { AiChatDelta, AiChatMessage, AiHttp, AiHttpResult, AiToolCall, AiToolDef } from './aiClient';
import type { AiChatSettings } from './aiSettings';

export const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';

export function geminiHeaders(apiKey: string | undefined): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey?.trim()) headers['x-goog-api-key'] = apiKey.trim();
  return headers;
}

// « models/gemini-x » ou « gemini-x » → « gemini-x ».
export function normalizeGeminiModel(model: string): string {
  return model.trim().replace(/^models\//, '');
}

export function geminiModelUrl(model: string, action: 'generateContent' | 'streamGenerateContent'): string {
  const name = encodeURIComponent(normalizeGeminiModel(model));
  return `${GEMINI_API_BASE}/models/${name}:${action}${action === 'streamGenerateContent' ? '?alt=sse' : ''}`;
}

// Champs du schéma JSON acceptés par Gemini (sous-ensemble OpenAPI).
const SCHEMA_KEYS = new Set([
  'type',
  'format',
  'description',
  'nullable',
  'enum',
  'items',
  'properties',
  'required',
  'minItems',
  'maxItems',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'pattern',
  'anyOf',
  'title',
]);

export function sanitizeGeminiSchema(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return { type: 'object', properties: {} };
  const src = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(src)) {
    if (!SCHEMA_KEYS.has(key) || value === undefined) continue;
    if (key === 'properties' && value && typeof value === 'object') {
      const props: Record<string, unknown> = {};
      for (const [name, sub] of Object.entries(value as Record<string, unknown>)) props[name] = sanitizeGeminiSchema(sub);
      out.properties = props;
    } else if (key === 'items') {
      out.items = sanitizeGeminiSchema(value);
    } else if (key === 'anyOf' && Array.isArray(value)) {
      out.anyOf = value.map((v) => sanitizeGeminiSchema(v));
    } else if (key === 'type' && Array.isArray(value)) {
      // ["string", "null"] → type string + nullable
      const types = value.filter((t) => typeof t === 'string') as string[];
      const main = types.find((t) => t !== 'null');
      if (main) out.type = main;
      if (types.includes('null')) out.nullable = true;
    } else {
      out[key] = value;
    }
  }
  if (!out.type && !out.anyOf) out.type = 'object';
  if (out.type === 'object' && !out.properties) out.properties = {};
  return out;
}

function geminiTools(tools: AiToolDef[] | undefined): unknown[] | undefined {
  if (!tools?.length) return undefined;
  return [
    {
      functionDeclarations: tools.map((tool) => {
        const parameters = sanitizeGeminiSchema(tool.inputSchema);
        const props = parameters.properties as Record<string, unknown> | undefined;
        // Gemini refuse une déclaration dont les paramètres sont un objet vide : on l'omet.
        const empty = parameters.type === 'object' && props && Object.keys(props).length === 0;
        return { name: tool.name, description: tool.description, ...(empty ? {} : { parameters }) };
      }),
    },
  ];
}

function parseToolText(text: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    return { result: parsed };
  } catch {
    return { result: text };
  }
}

type GeminiContent = { role: 'user' | 'model'; parts: Record<string, unknown>[] };

// Messages de l'Assistant → contents + systemInstruction Gemini.
export function toGeminiContents(messages: AiChatMessage[]): { contents: GeminiContent[]; systemInstruction?: { parts: { text: string }[] } } {
  const contents: GeminiContent[] = [];
  const system: string[] = [];
  // Nom de l'outil par identifiant d'appel (functionResponse exige le nom).
  const callNames = new Map<string, string>();
  for (const m of messages) {
    if (m.role === 'system') {
      if (m.content.trim()) system.push(m.content);
      continue;
    }
    if (m.role === 'tool') {
      const name = m.toolName || (m.toolCallId ? callNames.get(m.toolCallId) : undefined) || 'outil';
      const part: Record<string, unknown> = {
        functionResponse: { name, response: parseToolText(m.content), ...(m.toolCallId ? { id: m.toolCallId } : {}) },
      };
      const last = contents[contents.length - 1];
      // Résultats consécutifs (appels parallèles) : un seul message « user ».
      if (last && last.role === 'user' && last.parts.every((p) => 'functionResponse' in p)) last.parts.push(part);
      else contents.push({ role: 'user', parts: [part] });
      continue;
    }
    if (m.role === 'assistant') {
      const parts: Record<string, unknown>[] = [];
      if (m.content) parts.push({ text: m.content, ...(m.thoughtSignature && !m.toolCalls?.length ? { thoughtSignature: m.thoughtSignature } : {}) });
      for (const call of m.toolCalls ?? []) {
        callNames.set(call.id, call.name);
        const args = typeof call.arguments.__raw === 'string' ? {} : call.arguments;
        parts.push({
          functionCall: { name: call.name, args, id: call.id },
          ...(call.thoughtSignature ? { thoughtSignature: call.thoughtSignature } : {}),
        });
      }
      if (parts.length === 0) parts.push({ text: '' });
      contents.push({ role: 'model', parts });
      continue;
    }
    const parts: Record<string, unknown>[] = [];
    if (m.content) parts.push({ text: m.content });
    for (const img of m.images ?? []) parts.push({ inlineData: { mimeType: img.mimeType, data: img.base64 } });
    if (parts.length === 0) parts.push({ text: '' });
    contents.push({ role: 'user', parts });
  }
  return { contents, ...(system.length ? { systemInstruction: { parts: system.map((text) => ({ text })) } } : {}) };
}

export function geminiRequestBody(settings: AiChatSettings, messages: AiChatMessage[], tools?: AiToolDef[]): Record<string, unknown> {
  const { contents, systemInstruction } = toGeminiContents(messages);
  const body: Record<string, unknown> = { contents };
  if (systemInstruction) body.systemInstruction = systemInstruction;
  const geminiToolList = geminiTools(tools);
  if (geminiToolList) body.tools = geminiToolList;
  if (typeof settings.temperature === 'number') body.generationConfig = { temperature: settings.temperature };
  return body;
}

let geminiCallSeq = 0;

// Une ligne du flux SSE Gemini (« data: {...} ») → fragment, erreur, ou null.
export function parseGeminiSseLine(line: string): AiChatDelta | { error: string } | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data:')) return null;
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === '[DONE]') return null;
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(payload) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (json.error && typeof json.error === 'object') {
    const message = (json.error as { message?: unknown }).message;
    return { error: typeof message === 'string' ? message : 'Erreur Gemini.' };
  }
  const candidates = Array.isArray(json.candidates) ? (json.candidates as Record<string, unknown>[]) : [];
  const first = candidates[0];
  const delta: AiChatDelta = { content: '', toolCalls: [], thinking: '' };
  if (!first) {
    const feedback = json.promptFeedback as { blockReason?: unknown } | undefined;
    if (feedback && typeof feedback.blockReason === 'string') return { error: `Gemini a bloqué la demande (${feedback.blockReason}).` };
    return delta;
  }
  const content = first.content as { parts?: unknown } | undefined;
  const parts = Array.isArray(content?.parts) ? (content.parts as Record<string, unknown>[]) : [];
  for (const part of parts) {
    if (part.functionCall && typeof part.functionCall === 'object') {
      const fc = part.functionCall as { name?: unknown; args?: unknown; id?: unknown };
      const call: AiToolCall = {
        id: typeof fc.id === 'string' && fc.id ? fc.id : `gemini_${Date.now().toString(36)}_${(geminiCallSeq += 1)}`,
        name: typeof fc.name === 'string' ? fc.name : '',
        arguments: fc.args && typeof fc.args === 'object' && !Array.isArray(fc.args) ? (fc.args as Record<string, unknown>) : {},
      };
      if (typeof part.thoughtSignature === 'string') call.thoughtSignature = part.thoughtSignature;
      delta.toolCalls.push(call);
      continue;
    }
    if (typeof part.text === 'string') {
      if (part.thought === true) delta.thinking += part.text;
      else delta.content += part.text;
    }
  }
  if (typeof first.finishReason === 'string') delta.finishReason = first.finishReason;
  return delta;
}

function geminiHttpError(res: AiHttpResult, model: string): string {
  let msg = res.text.slice(0, 240);
  let reason = '';
  try {
    const parsed = JSON.parse(res.text) as { error?: { message?: unknown; status?: unknown; details?: unknown } };
    if (parsed.error && typeof parsed.error.message === 'string') msg = parsed.error.message;
    if (parsed.error && typeof parsed.error.status === 'string') reason = parsed.error.status;
  } catch {
    /* texte brut */
  }
  if (res.status === 400 && /API key not valid|API_KEY_INVALID/i.test(res.text)) return 'Clé API Gemini refusée : vérifie la clé dans Paramètres → 🤖 IA / Passerelle.';
  if (res.status === 401 || res.status === 403) return `Accès Gemini refusé (HTTP ${res.status}) : vérifie la clé API et ses droits. ${msg}`.trim();
  if (res.status === 404) return `Modèle Gemini « ${model} » introuvable. Liste les modèles pour en choisir un.`;
  if (res.status === 429) return 'Quota Gemini atteint (HTTP 429). Réessaie plus tard ou vérifie les limites de ta clé.';
  return `Gemini HTTP ${res.status}${reason ? ` (${reason})` : ''} : ${msg || 'erreur'}`;
}

export async function listGeminiModels(settings: AiChatSettings, http: AiHttp, signal: AbortSignal): Promise<string[]> {
  if (!settings.apiKey?.trim()) throw new Error('Ajoute ta clé API Gemini dans Paramètres → 🤖 IA / Passerelle.');
  const names: string[] = [];
  let pageToken = '';
  for (let page = 0; page < 5; page += 1) {
    const url = `${GEMINI_API_BASE}/models?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const res = await http.request({ url, method: 'GET', headers: geminiHeaders(settings.apiKey), signal });
    if (!res.ok) throw new Error(geminiHttpError(res, settings.model));
    const data = JSON.parse(res.text) as { models?: unknown; nextPageToken?: unknown };
    if (!Array.isArray(data.models)) throw new Error('Liste de modèles Gemini non reconnue.');
    for (const item of data.models) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as { name?: unknown; supportedGenerationMethods?: unknown };
      const methods = Array.isArray(rec.supportedGenerationMethods) ? rec.supportedGenerationMethods : [];
      if (!methods.includes('generateContent')) continue;
      const name = typeof rec.name === 'string' ? normalizeGeminiModel(rec.name) : '';
      // Modèles hors chat (images, voix, embeddings, direct) écartés.
      if (!name || /embedding|tts|image|imagen|live|veo|robotics|aqa|computer-use/i.test(name)) continue;
      names.push(name);
    }
    pageToken = typeof data.nextPageToken === 'string' ? data.nextPageToken : '';
    if (!pageToken) break;
  }
  return names;
}

export { geminiHttpError };
