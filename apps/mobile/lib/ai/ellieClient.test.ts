import { describe, expect, it } from 'vitest';

import {
  createElectronEllieHttp,
  createFetchHttp,
  describeEllieCapabilities,
  ELLIE_NUM_CTX,
  ellieChatRequestBody,
  getEllieModelCapabilities,
  isThinkingUnsupportedError,
  isToolsUnsupportedError,
  splitThinkTags,
  formatEllieError,
  listEllieModels,
  parseOllamaLine,
  parseOpenAiSseLine,
  streamEllieChat,
  testEllieConnection,
  type EllieHttp,
} from './ellieClient';
import {
  assistantOf,
  assistantSubject,
  assistantWithArticle,
  DEFAULT_AI_CHAT,
  DEFAULT_ELLIE_SYSTEM_PROMPT,
  LEGACY_ELLIE_SYSTEM_PROMPT,
  LEGACY_ELLIE_SYSTEM_PROMPT_V2,
  normalizeAiChat,
  normalizeEllieBaseUrl,
  openaiFrequencyPenalty,
} from './ellieSettings';

describe('ellieSettings', () => {
  it('normalise les défauts et refuse une URL invalide', () => {
    expect(normalizeAiChat(undefined).name).toBe('Assistant');
    expect(normalizeAiChat({ provider: 'openai', baseUrl: ' http://127.0.0.1:1234/v1 ', model: 'qwen' }).provider).toBe('openai');
    expect(normalizeEllieBaseUrl('http://127.0.0.1:11434/v1/')).toBe('http://127.0.0.1:11434');
    expect(() => normalizeEllieBaseUrl('not-a-url')).toThrow(/URL invalide/);
    expect(() => normalizeEllieBaseUrl('http://user:pass@localhost:11434')).toThrow(/identifiants/);
  });

  it('conserve température et pénalité de répétition seulement si elles sont valides, sinon le défaut du serveur', () => {
    expect(normalizeAiChat(undefined).temperature).toBeUndefined();
    expect(normalizeAiChat(undefined).repeatPenalty).toBeUndefined();
    expect(normalizeAiChat({ temperature: 0.9, repeatPenalty: 1.2 })).toMatchObject({ temperature: 0.9, repeatPenalty: 1.2 });
    expect(normalizeAiChat({ temperature: 0, repeatPenalty: 0.5 })).toMatchObject({ temperature: 0, repeatPenalty: 0.5 });
    expect(normalizeAiChat({ temperature: 2, repeatPenalty: 2 })).toMatchObject({ temperature: 2, repeatPenalty: 2 });
    expect(normalizeAiChat({ temperature: 0.851 }).temperature).toBe(0.85);
    expect(normalizeAiChat({ temperature: 9 }).temperature).toBe(2);
    expect(normalizeAiChat({ repeatPenalty: 0.1 }).repeatPenalty).toBe(0.5);
    expect(normalizeAiChat({ temperature: Number.NaN, repeatPenalty: '1.2' }).temperature).toBeUndefined();
    expect(normalizeAiChat({ temperature: Number.NaN, repeatPenalty: '1.2' }).repeatPenalty).toBeUndefined();
  });

  it('convertit la pénalité Ollama (1 = neutre) en frequency_penalty OpenAI', () => {
    expect(openaiFrequencyPenalty(1)).toBe(0);
    expect(openaiFrequencyPenalty(1.2)).toBeCloseTo(0.2);
    expect(openaiFrequencyPenalty(0.5)).toBeCloseTo(-0.5);
    expect(openaiFrequencyPenalty(2)).toBe(1);
  });
});

describe('parseurs de flux', () => {
  it('parse le NDJSON Ollama (texte et appels d’outils)', () => {
    expect(parseOllamaLine('')).toBeNull();
    expect(parseOllamaLine('{"message":{"content":"Bon"}}')).toEqual({ content: 'Bon', thinking: '', toolCalls: [] });
    const tools = parseOllamaLine(
      '{"message":{"content":"","tool_calls":[{"function":{"name":"search","arguments":{"query":"dragon"}}}]}}',
    );
    expect(tools).toMatchObject({ content: '', toolCalls: [{ name: 'search', arguments: { query: 'dragon' } }] });
    expect(parseOllamaLine('{"error":"boom"}')).toEqual({ error: 'boom' });
  });

  it('parse le SSE OpenAI (delta, outils incrémentaux, fin)', () => {
    expect(parseOpenAiSseLine('data: [DONE]')).toBe('done');
    expect(parseOpenAiSseLine('data: {"choices":[{"delta":{"content":"He"}}]}')).toEqual({ content: 'He', thinking: '', toolCalls: [] });
    const first = parseOpenAiSseLine(
      'data: {"choices":[{"delta":{"tool_calls":[{"id":"c1","index":0,"function":{"name":"read_file","arguments":"{\\"path\\":"}}]}}]}',
    );
    const second = parseOpenAiSseLine(
      'data: {"choices":[{"delta":{"tool_calls":[{"id":"c1","index":0,"function":{"arguments":"\\"A.md\\"}"}}]}}]}',
    );
    expect(first).toMatchObject({ toolCalls: [{ id: 'c1', name: 'read_file' }] });
    expect(second).toMatchObject({ toolCalls: [{ id: 'c1' }] });
    expect(parseOpenAiSseLine('data: {"error":{"message":"non"}}')).toEqual({ error: 'non' });
  });
});

describe('formatEllieError', () => {
  it('explique timeout, CORS et annulation', () => {
    const timeout = new Error('timeout');
    timeout.name = 'AbortError';
    timeout.message = 'timeout';
    expect(formatEllieError(timeout)).toMatch(/Délai dépassé/);
    expect(formatEllieError(new TypeError('Failed to fetch'), DEFAULT_AI_CHAT)).toMatch(/OLLAMA_ORIGINS=\*/);
    const abort = new Error('Aborted');
    abort.name = 'AbortError';
    expect(formatEllieError(abort)).toMatch(/interrompue/);
  });
});

function httpFrom(responses: EllieHttp['request'] extends (i: infer I) => Promise<infer R> ? { input?: string; result: R }[] : never): EllieHttp {
  const queue = [...responses];
  return {
    async request() {
      const next = queue.shift();
      if (!next) throw new Error('plus de réponses mockées');
      return next.result;
    },
  };
}

describe('listEllieModels / testEllieConnection / streamEllieChat', () => {
  it('liste les modèles Ollama et OpenAI', async () => {
    const ollama = httpFrom([
      { result: { ok: true, status: 200, text: JSON.stringify({ models: [{ name: 'qwen3:8b' }, { name: 'qwen3:4b' }] }) } },
    ]);
    expect(await listEllieModels(DEFAULT_AI_CHAT, ollama)).toEqual(['qwen3:8b', 'qwen3:4b']);
    const openai = httpFrom([
      { result: { ok: true, status: 200, text: JSON.stringify({ data: [{ id: 'local-qwen' }] }) } },
    ]);
    expect(await listEllieModels({ ...DEFAULT_AI_CHAT, provider: 'openai', baseUrl: 'http://127.0.0.1:1234' }, openai)).toEqual(['local-qwen']);
  });

  it('le test réussit si le modèle est présent, échoue sinon', async () => {
    const ok = httpFrom([{ result: { ok: true, status: 200, text: JSON.stringify({ models: [{ name: 'qwen3:8b' }] }) } }]);
    await expect(testEllieConnection(DEFAULT_AI_CHAT, ok)).resolves.toEqual(['qwen3:8b']);
    const missing = httpFrom([{ result: { ok: true, status: 200, text: JSON.stringify({ models: [{ name: 'autre' }] }) } }]);
    await expect(testEllieConnection(DEFAULT_AI_CHAT, missing)).rejects.toThrow(/n’est pas installé/);
  });

  it('accumule un flux Ollama et remonte une erreur HTTP lisible', async () => {
    const streamed: string[] = [];
    const http: EllieHttp = {
      request: async () => ({ ok: true, status: 200, text: '{"message":{"content":"Bon"}}\n{"message":{"content":"jour"}}\n' }),
    };
    const result = await streamEllieChat(DEFAULT_AI_CHAT, [{ role: 'user', content: 'hi' }], {
      http,
      onDelta: (t) => streamed.push(t),
    });
    expect(result.content).toBe('Bonjour');
    expect(streamed.at(-1)).toBe('Bonjour');

    const errHttp: EllieHttp = {
      request: async () => ({ ok: false, status: 404, text: '{"error":"model not found"}' }),
    };
    await expect(streamEllieChat(DEFAULT_AI_CHAT, [{ role: 'user', content: 'hi' }], { http: errHttp })).rejects.toThrow(
      /ollama pull qwen3:8b/,
    );
  });

  it('n’envoie température et pénalité que si elles sont réglées, au bon champ selon le moteur', () => {
    // Ollama : seul le contexte est envoyé par défaut (voir ELLIE_NUM_CTX).
    expect(ellieChatRequestBody(DEFAULT_AI_CHAT, [{ role: 'user', content: 'hi' }]).options).toEqual({ num_ctx: ELLIE_NUM_CTX });
    expect(ellieChatRequestBody(DEFAULT_AI_CHAT, [{ role: 'user', content: 'hi' }])).not.toHaveProperty('temperature');

    const ollama = ellieChatRequestBody(
      { ...DEFAULT_AI_CHAT, temperature: 0.9, repeatPenalty: 1.2 },
      [{ role: 'user', content: 'hi' }],
    );
    expect(ollama.options).toEqual({ num_ctx: ELLIE_NUM_CTX, temperature: 0.9, repeat_penalty: 1.2 });
    expect(ollama).not.toHaveProperty('temperature');
    expect(ollama).not.toHaveProperty('frequency_penalty');

    const openai = ellieChatRequestBody(
      { ...DEFAULT_AI_CHAT, provider: 'openai', baseUrl: 'http://127.0.0.1:1234', temperature: 0.9, repeatPenalty: 1.2 },
      [{ role: 'user', content: 'hi' }],
    );
    expect(openai.temperature).toBe(0.9);
    expect(openai.frequency_penalty).toBeCloseTo(0.2);
    expect(openai).not.toHaveProperty('options');
    expect(openai).not.toHaveProperty('repeat_penalty');
  });

  it('createFetchHttp relit un flux par lignes', async () => {
    const chunks = [new TextEncoder().encode('{"message":{"content":"A"}}\n{"message":{"content":"B"}}\n')];
    const fetchFn: typeof fetch = async () =>
      ({
        ok: true,
        status: 200,
        text: async () => '',
        body: {
          getReader() {
            let i = 0;
            return {
              async read() {
                if (i >= chunks.length) return { done: true, value: undefined };
                const value = chunks[i];
                i += 1;
                return { done: false, value };
              },
              releaseLock() {},
            };
          },
        },
      }) as unknown as Response;
    const lines: string[] = [];
    const http = createFetchHttp(fetchFn);
    const res = await http.streamLines!(
      { url: 'http://x', method: 'POST', headers: {}, body: '{}', signal: new AbortController().signal },
      (line) => lines.push(line),
    );
    expect(res.ok).toBe(true);
    expect(lines.join('\n')).toContain('content');
  });
});

describe('createElectronEllieHttp (pont contextBridge)', () => {
  // Un AbortSignal cloné par contextBridge / Structured Clone perd ses
  // méthodes et devient un objet plat — c'est l'erreur de l'ampoule :
  // « input.signal.addEventListener is not a function ».
  const clonedSignal = { aborted: false } as unknown as AbortSignal;

  function mockBridge() {
    const aborted: string[] = [];
    const seen: { request: unknown[]; stream: unknown[] } = { request: [], stream: [] };
    const api = {
      request: async (input: { id?: string; url: string; method: string; headers: Record<string, string>; body?: string }) => {
        seen.request.push(input);
        return { ok: true, status: 200, text: JSON.stringify({ models: [{ name: 'qwen2.5:7b' }] }) };
      },
      streamLines: async (
        input: { id: string; url: string; method: string; headers: Record<string, string>; body: string },
        onLine: (line: string) => void,
      ) => {
        seen.stream.push(input);
        onLine('{"message":{"content":"ok"}}');
        return { ok: true, status: 200, text: '' };
      },
      abort: (id: string) => {
        aborted.push(id);
      },
    };
    return { api, aborted, seen, http: createElectronEllieHttp(api) };
  }

  it('n’appelle pas addEventListener sur un signal cloné (ampoule / chat)', async () => {
    const { http, aborted, seen } = mockBridge();
    const lines: string[] = [];
    await expect(
      http.streamLines!(
        { url: 'http://127.0.0.1:11434/api/chat', method: 'POST', headers: {}, body: '{}', signal: clonedSignal },
        (line) => lines.push(line),
      ),
    ).resolves.toMatchObject({ ok: true, status: 200 });
    expect(lines).toEqual(['{"message":{"content":"ok"}}']);
    expect(aborted).toEqual([]);
    expect(seen.stream).toHaveLength(1);
    expect(seen.stream[0]).not.toHaveProperty('signal');
    expect(seen.stream[0]).toHaveProperty('id');
  });

  it('n’envoie pas le signal au pont pour Tester / Lister les modèles', async () => {
    const { http, seen } = mockBridge();
    const models = await listEllieModels(
      { ...DEFAULT_AI_CHAT, model: 'qwen2.5:7b' },
      http,
      clonedSignal,
    );
    expect(models).toEqual(['qwen2.5:7b']);
    expect(seen.request).toHaveLength(1);
    expect(seen.request[0]).not.toHaveProperty('signal');
    expect(seen.request[0]).toHaveProperty('id');
  });

  it('propage l’annulation d’un AbortSignal natif via abort(id)', async () => {
    const ctrl = new AbortController();
    let resolveStream: (value: { ok: boolean; status: number; text: string }) => void = () => undefined;
    let capturedId = '';
    const aborted: string[] = [];
    const http = createElectronEllieHttp({
      request: async () => ({ ok: true, status: 200, text: '{}' }),
      streamLines: (input) => {
        capturedId = input.id;
        return new Promise((resolve) => {
          resolveStream = resolve;
        });
      },
      abort: (id) => aborted.push(id),
    });
    const pending = http.streamLines!(
      { url: 'http://x', method: 'POST', headers: {}, body: '{}', signal: ctrl.signal },
      () => undefined,
    );
    expect(capturedId).not.toBe('');
    ctrl.abort();
    expect(aborted).toEqual([capturedId]);
    resolveStream({ ok: true, status: 200, text: '' });
    await expect(pending).resolves.toMatchObject({ ok: true });
  });

  it('streamEllieChat reste utilisable avec un signal cloné', async () => {
    const { http } = mockBridge();
    const result = await streamEllieChat(DEFAULT_AI_CHAT, [{ role: 'user', content: 'hi' }], {
      http,
      signal: clonedSignal,
    });
    expect(result.content).toBe('ok');
  });
});

describe('createFetchHttp (signal invalide)', () => {
  it('ignore un signal sans addEventListener au lieu de le passer à fetch', async () => {
    const seen: unknown[] = [];
    const fetchFn: typeof fetch = async (_url, init) => {
      seen.push(init?.signal);
      return {
        ok: true,
        status: 200,
        text: async () => 'ok',
        body: null,
      } as unknown as Response;
    };
    const http = createFetchHttp(fetchFn);
    await http.request({
      url: 'http://x',
      method: 'GET',
      headers: {},
      signal: { aborted: false } as unknown as AbortSignal,
    });
    expect(seen).toEqual([undefined]);
  });
});

describe('raisonnement (think)', () => {
  const messages = [{ role: 'user' as const, content: 'salut' }];

  it('n’envoie think:true à Ollama que sur demande', () => {
    expect(ellieChatRequestBody(DEFAULT_AI_CHAT, messages).think).toBe(false);
    expect(ellieChatRequestBody(DEFAULT_AI_CHAT, messages, undefined, true).think).toBe(true);
    expect('think' in ellieChatRequestBody({ ...DEFAULT_AI_CHAT, provider: 'openai' }, messages, undefined, true)).toBe(false);
  });

  it('lit le raisonnement streamé par Ollama (message.thinking) sans le mélanger à la réponse', async () => {
    const http: EllieHttp = {
      request: async () => ({
        ok: true,
        status: 200,
        text: [
          '{"message":{"thinking":"Je cherche"}}',
          '{"message":{"thinking":" les notes."}}',
          '{"message":{"content":"Voilà"}}',
        ].join('\n'),
      }),
    };
    const seen: string[] = [];
    const result = await streamEllieChat(DEFAULT_AI_CHAT, messages, { http, think: true, onThinking: (t) => seen.push(t) });
    expect(result.thinking).toBe('Je cherche les notes.');
    expect(result.content).toBe('Voilà');
    expect(seen.at(-1)).toBe('Je cherche les notes.');
  });

  it('lit reasoning_content (OpenAI / LM Studio)', () => {
    expect(parseOpenAiSseLine('data: {"choices":[{"delta":{"reasoning_content":"hmm"}}]}')).toMatchObject({ thinking: 'hmm', content: '' });
  });

  it('sépare les balises <think> du texte visible, même non refermées', () => {
    expect(splitThinkTags('Bonjour')).toEqual({ content: 'Bonjour', thinking: '' });
    expect(splitThinkTags('<think>je réfléchis</think>\n\nRéponse')).toEqual({ content: 'Réponse', thinking: 'je réfléchis' });
    expect(splitThinkTags('<think>en cours')).toEqual({ content: '', thinking: 'en cours' });
  });

  it('reconnaît les refus de capacité des serveurs', () => {
    expect(isToolsUnsupportedError('Serveur IA HTTP 400 : registry.ollama.ai/library/gemma does not support tools')).toBe(true);
    expect(isThinkingUnsupportedError('Serveur IA HTTP 400 : "x" does not support thinking')).toBe(true);
    expect(isToolsUnsupportedError('Délai dépassé')).toBe(false);
  });
});

describe('appels d’outils Ollama', () => {
  it('ne fusionne pas deux appels successifs sans id (ex. deux recherches)', async () => {
    const http: EllieHttp = {
      request: async () => ({
        ok: true,
        status: 200,
        text: [
          '{"message":{"tool_calls":[{"function":{"name":"search","arguments":{"query":"dragon"}}}]}}',
          '{"message":{"tool_calls":[{"function":{"name":"search","arguments":{"query":"elfe"}}}]}}',
        ].join('\n'),
      }),
    };
    const result = await streamEllieChat(DEFAULT_AI_CHAT, [{ role: 'user', content: 'x' }], { http });
    expect(result.toolCalls.map((c) => c.arguments.query)).toEqual(['dragon', 'elfe']);
    expect(new Set(result.toolCalls.map((c) => c.id)).size).toBe(2);
  });
});

describe('capacités du modèle', () => {
  it('lit /api/show (Ollama) et décrit ce que le modèle sait faire', async () => {
    const http: EllieHttp = {
      request: async (input) => {
        expect(input.url).toMatch(/\/api\/show$/);
        return { ok: true, status: 200, text: '{"capabilities":["completion","tools","thinking"]}' };
      },
    };
    const caps = await getEllieModelCapabilities(DEFAULT_AI_CHAT, http);
    expect(caps).toEqual(['completion', 'tools', 'thinking']);
    expect(describeEllieCapabilities(caps)).toBe('Outils : oui · Raisonnement : oui.');
    expect(describeEllieCapabilities(['completion', 'tools'])).toBe('Outils : oui · Raisonnement : non.');
    expect(describeEllieCapabilities(['completion'])).toMatch(/Outils : non \(repli en texte\)/);
  });

  it('renvoie null sans erreur si le serveur ne sait pas (ancien Ollama, LM Studio)', async () => {
    const old: EllieHttp = { request: async () => ({ ok: true, status: 200, text: '{"details":{}}' }) };
    expect(await getEllieModelCapabilities(DEFAULT_AI_CHAT, old)).toBeNull();
    const down: EllieHttp = { request: async () => { throw new Error('boom'); } };
    expect(await getEllieModelCapabilities(DEFAULT_AI_CHAT, down)).toBeNull();
    expect(await getEllieModelCapabilities({ ...DEFAULT_AI_CHAT, provider: 'openai' }, old)).toBeNull();
    expect(describeEllieCapabilities(null)).toMatch(/non annoncées/);
  });
});

describe('réglages raisonnement et recherche web', () => {
  it('désactivés par défaut, conservés seulement s’ils sont valides', () => {
    const d = normalizeAiChat(undefined);
    expect(d.reasoning).toBeUndefined();
    expect(d.webSearch).toBeUndefined();
    expect(d.searxngUrl).toBeUndefined();
    expect(normalizeAiChat({ reasoning: true, webSearch: 'duckduckgo' })).toMatchObject({ reasoning: true, webSearch: 'duckduckgo' });
    expect(normalizeAiChat({ reasoning: 'oui', webSearch: 'google' }).reasoning).toBeUndefined();
    expect(normalizeAiChat({ webSearch: 'google' }).webSearch).toBeUndefined();
    expect(normalizeAiChat({ webSearch: 'off' }).webSearch).toBeUndefined();
    expect(normalizeAiChat({ webSearch: 'searxng', searxngUrl: ' http://192.168.1.2:8080 ' })).toMatchObject({
      webSearch: 'searxng',
      searxngUrl: 'http://192.168.1.2:8080',
    });
  });
});

describe('renommage Ellie → Assistant', () => {
  it('lit l’ancien nom par défaut « Ellie » comme « Assistant », garde un nom personnalisé', () => {
    expect(normalizeAiChat({ name: 'Ellie' }).name).toBe('Assistant');
    expect(normalizeAiChat({ name: '  ' }).name).toBe('Assistant');
    expect(normalizeAiChat({ name: 'Nova' }).name).toBe('Nova');
  });

  it('remplace les anciens prompts système par défaut (V1 Ellie et V2 lecture seule), garde un prompt personnalisé', () => {
    expect(normalizeAiChat({ systemPrompt: LEGACY_ELLIE_SYSTEM_PROMPT }).systemPrompt).toBe(DEFAULT_ELLIE_SYSTEM_PROMPT);
    expect(normalizeAiChat({ systemPrompt: LEGACY_ELLIE_SYSTEM_PROMPT_V2 }).systemPrompt).toBe(DEFAULT_ELLIE_SYSTEM_PROMPT);
    // Écart E3 du 21/12/2026 : le défaut ne doit plus contredire les outils
    // d'écriture annoncés par ellieChat.ts — sinon le modèle tranche au coup par coup.
    expect(DEFAULT_ELLIE_SYSTEM_PROMPT).not.toMatch(/lecture seule|n'écris jamais/);
    expect(DEFAULT_ELLIE_SYSTEM_PROMPT).toMatch(/create_file/);
    expect(DEFAULT_ELLIE_SYSTEM_PROMPT).not.toMatch(/Ellie/);
    expect(normalizeAiChat({ systemPrompt: 'Tu es Marnus.' }).systemPrompt).toBe('Tu es Marnus.');
  });

  it('ajoute l’article pour « Assistant », pas pour un nom personnalisé', () => {
    expect(assistantSubject('Assistant')).toBe("L'Assistant");
    expect(assistantWithArticle('Assistant')).toBe("l'Assistant");
    expect(assistantOf('Assistant')).toBe("de l'Assistant");
    expect(assistantSubject('Nova')).toBe('Nova');
    expect(assistantWithArticle('Nova')).toBe('Nova');
    expect(assistantOf('Nova')).toBe('de Nova');
    expect(assistantOf('Alice')).toBe("d'Alice");
  });
});
