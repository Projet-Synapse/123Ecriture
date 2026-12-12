// ✒️ 123ECRITURE — lib/ai/ellieClient.ts — client Ollama / OpenAI-compatible (Ellie)
//////////////////////////////////////////////////////////////////////////////
//
// Client HTTP de l'IA locale : Ollama (`/api/chat`, `/api/tags`) ou
// OpenAI-compatible / LM Studio (`/v1/chat/completions`, `/v1/models`).
// Le transport (`EllieHttp`) est injecté — fetch du navigateur, ou proxy
// Electron (évite le CORS de l'origine `app://`). Testable sans réseau
// (ellieClient.test.ts).
//
// Invariants :
//   • Timeouts : 15 s pour la liste / le test, 5 min pour un tour de chat
//     (chargement d'un modèle). Annulation via AbortSignal (bouton Stop).
//     Sur le bureau, le signal reste dans le renderer : contextBridge le
//     clone en objet plat (sans addEventListener).
//   • Erreurs LISIBLES : timeout, CORS (conseil OLLAMA_ORIGINS=*),
//     modèle introuvable, serveur injoignable.
//   • Le flux est parsé comme NDJSON (Ollama) ou SSE (OpenAI).
//
//////////////////////////////////////////////////////////////////////////////

import { normalizeEllieBaseUrl, openaiFrequencyPenalty, type AiChatSettings } from './ellieSettings';

export const ELLIE_LIST_TIMEOUT_MS = 15_000;
export const ELLIE_CHAT_TIMEOUT_MS = 300_000;

export type EllieRole = 'system' | 'user' | 'assistant' | 'tool';

export type EllieToolCall = {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  // Rang de l'appel dans le flux OpenAI (les fragments suivants ne répètent
  // PAS l'id : seul l'index les relie au premier).
  index?: number;
};

export type EllieChatMessage = {
  role: EllieRole;
  content: string;
  toolCalls?: EllieToolCall[];
  toolCallId?: string;
  toolName?: string;
};

export type EllieToolDef = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

export type EllieHttpResult = {
  ok: boolean;
  status: number;
  text: string;
};

export type EllieHttp = {
  // Réponse complète (liste de modèles, test, chat non streamé).
  request: (input: { url: string; method: string; headers: Record<string, string>; body?: string; signal: AbortSignal }) => Promise<EllieHttpResult>;
  // Stream par lignes (NDJSON ou SSE). Si absent, `request` est utilisé.
  streamLines?: (
    input: { url: string; method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
    onLine: (line: string) => void,
  ) => Promise<EllieHttpResult>;
};

export type EllieChatDelta = {
  content: string;
  toolCalls: EllieToolCall[];
  // Raisonnement du modèle (Ollama `message.thinking`, OpenAI
  // `reasoning_content`, ou balises <think>) — jamais mélangé à `content`.
  thinking: string;
  // Dernier `finish_reason` annoncé par le serveur (« stop », « tool_calls »…).
  finishReason?: string;
};

function headersOf(settings: AiChatSettings): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings.provider === 'openai' && settings.apiKey) {
    headers.Authorization = `Bearer ${settings.apiKey}`;
  }
  return headers;
}

export function formatEllieError(error: unknown, settings?: AiChatSettings): string {
  if (!error) return 'Erreur inconnue.';
  if (typeof error === 'object' && error !== null && (error as { name?: string }).name === 'AbortError') {
    const reason = (error as { message?: string }).message ?? '';
    if (/timeout/i.test(reason) || reason === 'timeout') {
      return 'Délai dépassé : le serveur IA ne répond pas. Vérifie qu’Ollama (ou LM Studio) est lancé, et que l’URL est la bonne (sur un téléphone, ce n’est pas 127.0.0.1 — utilise l’IP du PC).';
    }
    return 'Requête interrompue.';
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/Failed to fetch|NetworkError|Load failed|CORS|TypeError/i.test(message) || error instanceof TypeError) {
    return (
      'Impossible de joindre le serveur IA (réseau ou CORS). Si tu utilises Ollama, relance-le avec OLLAMA_ORIGINS=* ' +
      (settings?.provider === 'ollama' ? "(et OLLAMA_HOST=0.0.0.0 si l'Assistant est sur un autre appareil). " : '') +
      'Vérifie aussi que le serveur écoute bien sur l’URL indiquée.'
    );
  }
  return message;
}

function withTimeout(signal: AbortSignal | undefined, ms: number): { signal: AbortSignal; cancel: () => void } {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new DOMException('timeout', 'AbortError')), ms);
  const onAbort = () => ctrl.abort((isAbortSignal(signal) ? signal.reason : undefined) ?? new DOMException('Aborted', 'AbortError'));
  const stop = listenForAbort(signal, onAbort);
  return {
    signal: ctrl.signal,
    cancel: () => {
      clearTimeout(timer);
      stop();
    },
  };
}

function isAbortSignal(value: unknown): value is AbortSignal {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as AbortSignal).addEventListener === 'function' &&
    typeof (value as AbortSignal).removeEventListener === 'function'
  );
}

function nativeSignal(signal: unknown): AbortSignal | undefined {
  return isAbortSignal(signal) ? signal : undefined;
}

function listenForAbort(signal: AbortSignal | undefined, onAbort: () => void): () => void {
  if (!isAbortSignal(signal)) return () => undefined;
  if (signal.aborted) {
    onAbort();
    return () => undefined;
  }
  signal.addEventListener('abort', onAbort, { once: true });
  return () => signal.removeEventListener('abort', onAbort);
}

function newEllieRequestId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// Pont Electron : le renderer écoute le signal natif et n'envoie au preload
// que des données cloneables (url, id, corps) plus un appel `abort(id)`.
export type EllieBridgeApi = {
  request: (input: { id?: string; url: string; method: string; headers: Record<string, string>; body?: string }) => Promise<EllieHttpResult>;
  streamLines: (
    input: { id: string; url: string; method: string; headers: Record<string, string>; body: string },
    onLine: (line: string) => void,
  ) => Promise<EllieHttpResult>;
  abort: (id: string) => void;
};

export function createElectronEllieHttp(api: EllieBridgeApi): EllieHttp {
  return {
    async request(input) {
      const id = newEllieRequestId();
      const stop = listenForAbort(input.signal, () => api.abort(id));
      try {
        return await api.request({
          id,
          url: input.url,
          method: input.method,
          headers: input.headers,
          body: input.body,
        });
      } finally {
        stop();
      }
    },
    async streamLines(input, onLine) {
      const id = newEllieRequestId();
      const stop = listenForAbort(input.signal, () => api.abort(id));
      try {
        return await api.streamLines(
          { id, url: input.url, method: input.method, headers: input.headers, body: input.body },
          onLine,
        );
      } finally {
        stop();
      }
    },
  };
}

// fetch standard → EllieHttp (navigateur, tests, Node 18+, mobile).
export function createFetchHttp(fetchFn: typeof fetch = fetch): EllieHttp {
  return {
    async request(input) {
      const res = await fetchFn(input.url, {
        method: input.method,
        headers: input.headers,
        body: input.body,
        signal: nativeSignal(input.signal),
      });
      const text = await res.text();
      return { ok: res.ok, status: res.status, text };
    },
    async streamLines(input, onLine) {
      const res = await fetchFn(input.url, {
        method: input.method,
        headers: input.headers,
        body: input.body,
        signal: nativeSignal(input.signal),
      });
      if (!res.ok || !res.body || typeof res.body.getReader !== 'function') {
        const text = await res.text();
        if (res.ok) {
          for (const line of text.split('\n')) if (line.trim()) onLine(line);
        }
        return { ok: res.ok, status: res.status, text };
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) onLine(line);
        }
        buffer += decoder.decode();
        if (buffer.trim()) onLine(buffer);
      } finally {
        reader.releaseLock();
      }
      return { ok: true, status: res.status, text: '' };
    },
  };
}

export async function listEllieModels(settings: AiChatSettings, http: EllieHttp, signal?: AbortSignal): Promise<string[]> {
  const base = normalizeEllieBaseUrl(settings.baseUrl);
  const url = settings.provider === 'openai' ? `${base}/v1/models` : `${base}/api/tags`;
  const timed = withTimeout(signal, ELLIE_LIST_TIMEOUT_MS);
  try {
    const res = await http.request({ url, method: 'GET', headers: headersOf(settings), signal: timed.signal });
    if (!res.ok) throw new Error(httpErrorMessage(res, settings));
    const data = JSON.parse(res.text) as { data?: unknown; models?: unknown };
    const items = settings.provider === 'openai' ? data.data : data.models;
    if (!Array.isArray(items)) throw new Error('Liste de modèles non reconnue.');
    return items
      .map((item) => {
        if (!item || typeof item !== 'object') return '';
        const rec = item as { id?: unknown; name?: unknown; model?: unknown };
        return String(settings.provider === 'openai' ? rec.id ?? '' : rec.name ?? rec.model ?? '');
      })
      .filter(Boolean);
  } catch (error) {
    throw new Error(formatEllieError(error, settings));
  } finally {
    timed.cancel();
  }
}

export async function testEllieConnection(settings: AiChatSettings, http: EllieHttp, signal?: AbortSignal): Promise<string[]> {
  const models = await listEllieModels(settings, http, signal);
  if (settings.model && !models.includes(settings.model)) {
    throw new Error(
      `Connexion réussie, mais le modèle « ${settings.model} » n’est pas installé. Modèles disponibles : ${models.slice(0, 12).join(', ') || '(aucun)'}.` +
        (settings.provider === 'ollama' ? ` Installe-le avec : ollama pull ${settings.model}` : ''),
    );
  }
  return models;
}

// Capacités annoncées par Ollama pour un modèle (`/api/show`, Ollama ≥ 0.6.4) :
// « tools », « thinking », « vision »… `null` si le serveur ne les donne pas
// (ancien Ollama, LM Studio) — on tente alors les outils, avec repli.
export async function getEllieModelCapabilities(
  settings: AiChatSettings,
  http: EllieHttp,
  signal?: AbortSignal,
): Promise<string[] | null> {
  if (settings.provider !== 'ollama' || !settings.model.trim()) return null;
  const timed = withTimeout(signal, ELLIE_LIST_TIMEOUT_MS);
  try {
    const res = await http.request({
      url: `${normalizeEllieBaseUrl(settings.baseUrl)}/api/show`,
      method: 'POST',
      headers: headersOf(settings),
      body: JSON.stringify({ model: settings.model }),
      signal: timed.signal,
    });
    if (!res.ok) return null;
    const data = JSON.parse(res.text) as { capabilities?: unknown };
    return Array.isArray(data.capabilities) ? data.capabilities.filter((c): c is string => typeof c === 'string') : null;
  } catch {
    return null;
  } finally {
    timed.cancel();
  }
}

// Phrase lisible pour les réglages : ce que le modèle sait faire.
export function describeEllieCapabilities(capabilities: readonly string[] | null): string {
  if (!capabilities) return 'Capacités du modèle non annoncées par le serveur : les outils sont essayés, avec un repli en texte si besoin.';
  const tools = capabilities.includes('tools');
  const thinking = capabilities.includes('thinking');
  return `Outils : ${tools ? 'oui' : 'non (repli en texte)'} · Raisonnement : ${thinking ? 'oui' : 'non'}.`;
}

function httpErrorMessage(res: EllieHttpResult, settings: AiChatSettings): string {
  let msg = res.text.slice(0, 240);
  try {
    const parsed = JSON.parse(res.text) as { error?: unknown };
    if (typeof parsed.error === 'string') msg = parsed.error;
    else if (parsed.error && typeof parsed.error === 'object' && 'message' in parsed.error) {
      msg = String((parsed.error as { message: unknown }).message);
    }
  } catch {
    /* texte brut */
  }
  if (res.status === 404 && settings.model) {
    return settings.provider === 'ollama'
      ? `Modèle « ${settings.model} » introuvable. Installe-le avec : ollama pull ${settings.model}`
      : `Modèle « ${settings.model} » introuvable sur ce serveur.`;
  }
  return `Serveur IA HTTP ${res.status} : ${msg || 'erreur'}`;
}

export function parseOllamaLine(line: string): EllieChatDelta | { error: string } | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (json.error) return { error: typeof json.error === 'string' ? json.error : JSON.stringify(json.error) };
  const message = (json.message && typeof json.message === 'object' ? json.message : {}) as {
    content?: unknown;
    thinking?: unknown;
    tool_calls?: unknown;
  };
  return {
    content: typeof message.content === 'string' ? message.content : '',
    thinking: typeof message.thinking === 'string' ? message.thinking : '',
    toolCalls: parseToolCalls(message.tool_calls),
  };
}

export function parseOpenAiSseLine(line: string): EllieChatDelta | { error: string } | 'done' | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith(':')) return null;
  if (trimmed === 'data: [DONE]') return 'done';
  // Certains serveurs (Open WebUI, proxys) ignorent `stream` et renvoient un
  // seul objet JSON : on le lit comme un message complet.
  if (!trimmed.startsWith('data:') && !trimmed.startsWith('{')) return null;
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (json.error) {
    const err = json.error;
    return { error: typeof err === 'string' ? err : String((err as { message?: unknown })?.message ?? JSON.stringify(err)) };
  }
  const choice = Array.isArray(json.choices) ? (json.choices[0] as Record<string, unknown> | undefined) : undefined;
  // `delta` (flux) ou `message` (réponse complète / dernier fragment de certains serveurs).
  const part = choice?.delta && typeof choice.delta === 'object' ? choice.delta : choice?.message && typeof choice.message === 'object' ? choice.message : {};
  const delta = part as {
    content?: unknown;
    reasoning_content?: unknown;
    reasoning?: unknown;
    tool_calls?: unknown;
  };
  const finishReason = typeof choice?.finish_reason === 'string' ? choice.finish_reason : undefined;
  const reasoning = typeof delta.reasoning_content === 'string' ? delta.reasoning_content : typeof delta.reasoning === 'string' ? delta.reasoning : '';
  return {
    content: typeof delta.content === 'string' ? delta.content : '',
    thinking: reasoning,
    toolCalls: parseToolCalls(delta.tool_calls, true),
    ...(finishReason ? { finishReason } : {}),
  };
}

function parseToolCalls(raw: unknown, incremental = false): EllieToolCall[] {
  if (!Array.isArray(raw)) return [];
  const out: EllieToolCall[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { id?: unknown; index?: unknown; function?: { name?: unknown; arguments?: unknown } };
    const fn = rec.function ?? {};
    let args: Record<string, unknown> = {};
    if (typeof fn.arguments === 'string') {
      try {
        args = JSON.parse(fn.arguments || '{}') as Record<string, unknown>;
      } catch {
        if (incremental) args = { __raw: fn.arguments };
        else args = {};
      }
    } else if (fn.arguments && typeof fn.arguments === 'object') {
      args = fn.arguments as Record<string, unknown>;
    }
    const name = typeof fn.name === 'string' ? fn.name : '';
    if (!name && !incremental) continue;
    const index = typeof rec.index === 'number' ? rec.index : undefined;
    out.push({
      // Flux OpenAI : l'id n'est présent que sur le 1er fragment ; un fragment
      // sans id garde '' et sera relié par son index (mergeToolCalls).
      id: typeof rec.id === 'string' && (rec.id || !incremental) ? rec.id : incremental ? '' : `call_${rec.index ?? out.length}`,
      name,
      arguments: args,
      ...(index !== undefined ? { index } : {}),
    });
  }
  return out;
}

// OpenAI / LM Studio : un appel arrive en morceaux (même id) à recoller.
// Ollama : chaque `tool_calls` est un appel COMPLET, sans id — deux appels
// successifs (ex. deux `search`) ne doivent surtout pas être fusionnés.
function mergeToolCalls(into: EllieToolCall[], add: EllieToolCall[], incremental: boolean): EllieToolCall[] {
  const next = [...into];
  for (const call of add) {
    if (!incremental) {
      next.push({ ...call, id: `call_${next.length}`, arguments: { ...call.arguments } });
      continue;
    }
    // Relie le fragment à son appel : par index (norme OpenAI), sinon par id,
    // sinon (aucun des deux) au dernier appel ouvert si le fragment n'a pas de nom.
    // Deux ids différents ne sont jamais fusionnés, même avec le même index.
    let existing: EllieToolCall | undefined;
    if (call.index !== undefined) existing = next.find((c) => c.index === call.index);
    else if (call.id) existing = next.find((c) => c.id === call.id);
    else if (!call.name) existing = next[next.length - 1];
    if (existing && call.id && existing.id && existing.id !== call.id) existing = undefined;
    if (!existing) {
      next.push({ ...call, id: call.id || `call_${next.length}`, arguments: { ...call.arguments } });
      continue;
    }
    if (!existing.id && call.id) existing.id = call.id;
    if (call.name) existing.name = call.name;
    if (typeof call.arguments.__raw === 'string' || typeof existing.arguments.__raw === 'string') {
      const raw = `${existing.arguments.__raw ?? ''}${call.arguments.__raw ?? ''}`;
      try {
        existing.arguments = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        existing.arguments = { __raw: raw };
      }
    } else {
      existing.arguments = { ...existing.arguments, ...call.arguments };
    }
  }
  return next;
}

// Sépare le texte visible du raisonnement porté par des balises <think>…</think>
// (Qwen3 / DeepSeek sur LM Studio, ou Ollama sans le champ `thinking`).
// Une balise ouvrante pas encore refermée compte déjà comme raisonnement.
export function splitThinkTags(raw: string): { content: string; thinking: string } {
  if (!raw.includes('<think>')) return { content: raw, thinking: '' };
  const parts: string[] = [];
  let content = '';
  let rest = raw;
  while (rest.length > 0) {
    const open = rest.indexOf('<think>');
    if (open === -1) {
      content += rest;
      break;
    }
    content += rest.slice(0, open);
    const afterOpen = rest.slice(open + '<think>'.length);
    const close = afterOpen.indexOf('</think>');
    if (close === -1) {
      parts.push(afterOpen.trim());
      break;
    }
    parts.push(afterOpen.slice(0, close).trim());
    rest = afterOpen.slice(close + '</think>'.length);
  }
  return { content: content.replace(/^\s+/, ''), thinking: parts.filter(Boolean).join('\n') };
}

// Messages d'erreur des serveurs quand le modèle n'a pas la capacité demandée.
export function isToolsUnsupportedError(message: string): boolean {
  return /does not support tools|tools? (is|are) not supported|tool use is not supported|does not support function/i.test(message);
}

export function isThinkingUnsupportedError(message: string): boolean {
  return /does not support thinking|thinking (is )?not supported|think.*not supported/i.test(message);
}

function toolsPayload(tools: EllieToolDef[] | undefined): unknown[] | undefined {
  if (!tools?.length) return undefined;
  return tools.map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
  }));
}

function toProviderMessages(messages: EllieChatMessage[], provider: AiChatSettings['provider']): unknown[] {
  return messages.map((m) => {
    if (provider === 'openai') {
      if (m.role === 'tool') return { role: 'tool', content: m.content, tool_call_id: m.toolCallId ?? '' };
      if (m.role === 'assistant' && m.toolCalls?.length) {
        return {
          role: 'assistant',
          content: m.content || null,
          tool_calls: m.toolCalls.map((c) => ({
            id: c.id,
            type: 'function',
            function: { name: c.name, arguments: JSON.stringify(c.arguments) },
          })),
        };
      }
      return { role: m.role, content: m.content };
    }
    if (m.role === 'tool') return { role: 'tool', content: m.content, tool_name: m.toolName ?? '' };
    if (m.role === 'assistant' && m.toolCalls?.length) {
      return {
        role: 'assistant',
        content: m.content,
        tool_calls: m.toolCalls.map((c) => ({ function: { name: c.name, arguments: c.arguments } })),
      };
    }
    return { role: m.role, content: m.content };
  });
}

// Corps de /api/chat (Ollama) ou /v1/chat/completions (OpenAI / LM Studio).
// temperature et repeatPenalty ne sont ajoutés que s'ils sont réglés :
// Ollama → options.temperature / options.repeat_penalty ;
// OpenAI → temperature / frequency_penalty (repeatPenalty − 1).
// Contexte demandé à Ollama (en jetons). Sans cela, Ollama prend 4 096 jetons
// sur un GPU de moins de 24 Go et, quand la conversation dépasse, jette
// SILENCIEUSEMENT les premiers messages (consignes, question) : Ellie se met
// alors à répéter les mêmes appels d'outils. 8 192 coûte ~0,5 Go de plus pour
// un modèle 7B. Envoyé à CHAQUE requête Ollama (même valeur partout : sinon
// Ollama rechargerait le modèle à chaque changement).
export const ELLIE_NUM_CTX = 8192;

export function ellieChatRequestBody(
  settings: AiChatSettings,
  messages: EllieChatMessage[],
  tools?: EllieToolDef[],
  think = false,
): Record<string, unknown> {
  const openai = settings.provider === 'openai';
  const body: Record<string, unknown> = openai
    ? {
        model: settings.model,
        messages: toProviderMessages(messages, 'openai'),
        stream: true,
        tools: toolsPayload(tools),
      }
    : {
        model: settings.model,
        messages: toProviderMessages(messages, 'ollama'),
        stream: true,
        think,
        keep_alive: '30m',
        tools: toolsPayload(tools),
      };
  if (openai) {
    if (typeof settings.temperature === 'number') body.temperature = settings.temperature;
    if (typeof settings.repeatPenalty === 'number') body.frequency_penalty = openaiFrequencyPenalty(settings.repeatPenalty);
  } else {
    const sampling: Record<string, number> = { num_ctx: ELLIE_NUM_CTX };
    if (typeof settings.temperature === 'number') sampling.temperature = settings.temperature;
    if (typeof settings.repeatPenalty === 'number') sampling.repeat_penalty = settings.repeatPenalty;
    if (Object.keys(sampling).length > 0) body.options = sampling;
  }
  return body;
}

export async function streamEllieChat(
  settings: AiChatSettings,
  messages: EllieChatMessage[],
  options: {
    http: EllieHttp;
    tools?: EllieToolDef[];
    signal?: AbortSignal;
    onDelta?: (fullText: string) => void;
    // Raisonnement streamé (cumul). `think` : demande le raisonnement à Ollama.
    onThinking?: (fullThinking: string) => void;
    think?: boolean;
  },
): Promise<EllieChatDelta> {
  if (!settings.model.trim()) throw new Error('Choisis un modèle dans Paramètres → 🤖 IA / Passerelle.');
  const base = normalizeEllieBaseUrl(settings.baseUrl);
  const openai = settings.provider === 'openai';
  const url = openai ? `${base}/v1/chat/completions` : `${base}/api/chat`;
  const body = ellieChatRequestBody(settings, messages, options.tools, options.think === true);
  const timed = withTimeout(options.signal, ELLIE_CHAT_TIMEOUT_MS);
  let raw = '';
  let shown = '';
  let nativeThinking = '';
  let shownThinking = '';
  let toolCalls: EllieToolCall[] = [];
  let finishReason: string | undefined;
  const onLine = (line: string) => {
    const parsed = openai ? parseOpenAiSseLine(line) : parseOllamaLine(line);
    if (!parsed || parsed === 'done') return;
    if ('error' in parsed) throw new Error(parsed.error);
    if (parsed.finishReason) finishReason = parsed.finishReason;
    if (parsed.content) raw += parsed.content;
    if (parsed.thinking) nativeThinking += parsed.thinking;
    const split = splitThinkTags(raw);
    const thinking = `${nativeThinking}${nativeThinking && split.thinking ? '\n' : ''}${split.thinking}`;
    if (split.content !== shown) {
      shown = split.content;
      options.onDelta?.(shown);
    }
    if (thinking !== shownThinking) {
      shownThinking = thinking;
      options.onThinking?.(thinking);
    }
    if (parsed.toolCalls.length) toolCalls = mergeToolCalls(toolCalls, parsed.toolCalls, openai);
  };
  try {
    const input = {
      url,
      method: 'POST',
      headers: headersOf(settings),
      body: JSON.stringify(body),
      signal: timed.signal,
    };
    const res = options.http.streamLines
      ? await options.http.streamLines(input, onLine)
      : await (async () => {
          const r = await options.http.request(input);
          if (r.ok) for (const line of r.text.split('\n')) onLine(line);
          return r;
        })();
    if (!res.ok) throw new Error(httpErrorMessage(res, settings));
    return { content: shown, thinking: shownThinking, toolCalls: toolCalls.filter((c) => c.name), ...(finishReason ? { finishReason } : {}) };
  } catch (error) {
    throw new Error(formatEllieError(error, settings));
  } finally {
    timed.cancel();
  }
}


// Transport du renderer : proxy Electron s'il existe (app packagée),
// sinon fetch direct (web, mobile, tests).
export function resolveEllieHttp(): EllieHttp {
  const api = typeof window !== 'undefined' ? window.ellie : undefined;
  if (api) return createElectronEllieHttp(api);
  return createFetchHttp();
}
