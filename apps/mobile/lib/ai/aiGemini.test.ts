import { describe, expect, it } from 'vitest';

import { listAiModels, streamAiChat, type AiHttp } from './aiClient';
import { geminiModelUrl, parseGeminiSseLine, sanitizeGeminiSchema, toGeminiContents } from './aiGemini';
import { DEFAULT_GEMINI_PROFILE, normalizeGeminiProfile, resolveActiveAiChat } from './aiGeminiProfile';
import { DEFAULT_AI_CHAT } from './aiSettings';

type Call = { url: string; method: string; headers: Record<string, string>; body?: string };

function fakeHttp(responses: { ok?: boolean; status?: number; text: string }[], calls: Call[]): AiHttp {
  let i = 0;
  return {
    request: async (input) => {
      calls.push({ url: input.url, method: input.method, headers: input.headers, body: input.body });
      const r = responses[Math.min(i++, responses.length - 1)];
      return { ok: r.ok ?? true, status: r.status ?? 200, text: r.text };
    },
  };
}

const geminiSettings = { ...DEFAULT_AI_CHAT, provider: 'gemini' as const, model: 'gemini-3.8-flash', apiKey: 'CLE-TEST' };

describe('profil Gemini', () => {
  it('reste séparé de l’IA locale et ne change rien quand il est inactif', () => {
    const local = { ...DEFAULT_AI_CHAT, baseUrl: 'http://192.168.1.26:11434', model: 'murphy' };
    expect(resolveActiveAiChat(local, DEFAULT_GEMINI_PROFILE)).toBe(local);
    const active = resolveActiveAiChat({ ...local, apiKey: 'sk-local' }, { active: true, model: 'gemini-3.8-flash', apiKey: 'CLE-TEST' });
    expect(active.provider).toBe('gemini');
    expect(active.apiKey).toBe('CLE-TEST');
    expect(active.systemPrompt).toBe(local.systemPrompt);
    expect(local.baseUrl).toBe('http://192.168.1.26:11434');
  });

  it('normalise un profil illisible', () => {
    expect(normalizeGeminiProfile('pas du json')).toEqual(DEFAULT_GEMINI_PROFILE);
    expect(normalizeGeminiProfile({ active: true, model: 'models/gemini-x', apiKey: ' k ' })).toEqual({ active: true, model: 'gemini-x', apiKey: 'k' });
  });
});

describe('requêtes Gemini', () => {
  it('met la clé dans l’en-tête, jamais dans l’URL', async () => {
    const calls: Call[] = [];
    const http = fakeHttp([{ text: 'data: {"candidates":[{"content":{"parts":[{"text":"Bonjour"}]},"finishReason":"STOP"}]}' }], calls);
    const res = await streamAiChat(geminiSettings, [{ role: 'user', content: 'Salut' }], { http });
    expect(res.content).toBe('Bonjour');
    expect(calls[0].url).toBe(geminiModelUrl('gemini-3.8-flash', 'streamGenerateContent'));
    expect(calls[0].url).not.toContain('CLE-TEST');
    expect(calls[0].url).toContain(':streamGenerateContent?alt=sse');
    expect(calls[0].headers['x-goog-api-key']).toBe('CLE-TEST');
  });

  it('refuse sans clé, avec un message clair', async () => {
    await expect(streamAiChat({ ...geminiSettings, apiKey: undefined }, [{ role: 'user', content: 'x' }], { http: fakeHttp([{ text: '' }], []) })).rejects.toThrow(
      /clé API Gemini/,
    );
  });

  it('liste les modèles de chat et ignore les autres', async () => {
    const calls: Call[] = [];
    const http = fakeHttp(
      [
        {
          text: JSON.stringify({
            models: [
              { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-3.8-flash-tts', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-embedding-2', supportedGenerationMethods: ['embedContent'] },
            ],
          }),
        },
      ],
      calls,
    );
    expect(await listAiModels(geminiSettings, http)).toEqual(['gemini-3.8-flash']);
    expect(calls[0].headers['x-goog-api-key']).toBe('CLE-TEST');
    expect(calls[0].url).not.toContain('CLE-TEST');
  });

  it('traduit les messages, outils, résultats et images', () => {
    const { contents, systemInstruction } = toGeminiContents([
      { role: 'system', content: 'Consigne' },
      { role: 'user', content: 'Lis', images: [{ mimeType: 'image/png', base64: 'AAAA', dataUrl: 'data:image/png;base64,AAAA' }] },
      {
        role: 'assistant',
        content: '',
        toolCalls: [
          { id: 'fc1', name: 'search', arguments: { query: 'a' }, thoughtSignature: 'SIG' },
          { id: 'fc2', name: 'list_files', arguments: {} },
        ],
      },
      { role: 'tool', content: 'résultat texte', toolCallId: 'fc1', toolName: 'search' },
      { role: 'tool', content: '{"files":[]}', toolCallId: 'fc2' },
    ]);
    expect(systemInstruction).toEqual({ parts: [{ text: 'Consigne' }] });
    expect(contents[0]).toEqual({ role: 'user', parts: [{ text: 'Lis' }, { inlineData: { mimeType: 'image/png', data: 'AAAA' } }] });
    expect(contents[1].parts[0]).toEqual({ functionCall: { name: 'search', args: { query: 'a' }, id: 'fc1' }, thoughtSignature: 'SIG' });
    expect(contents[2].role).toBe('user');
    expect(contents[2].parts).toHaveLength(2);
    expect(contents[2].parts[0]).toEqual({ functionResponse: { name: 'search', response: { result: 'résultat texte' }, id: 'fc1' } });
    expect(contents[2].parts[1]).toEqual({ functionResponse: { name: 'list_files', response: { files: [] }, id: 'fc2' } });
  });

  it('lit les appels d’outils et leur signature dans le flux', () => {
    const line =
      'data: {"candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"read_file","args":{"path":"a.md"},"id":"abc"},"thoughtSignature":"SIG1"},{"text":"réflexion","thought":true}]}}]}';
    const parsed = parseGeminiSseLine(line);
    expect(parsed && 'toolCalls' in parsed ? parsed.toolCalls : null).toEqual([
      { id: 'abc', name: 'read_file', arguments: { path: 'a.md' }, thoughtSignature: 'SIG1' },
    ]);
    expect(parsed && 'thinking' in parsed ? parsed.thinking : null).toBe('réflexion');
    expect(parseGeminiSseLine('')).toBeNull();
  });

  it('nettoie les schémas d’outils', () => {
    expect(
      sanitizeGeminiSchema({ $schema: 'x', type: 'object', additionalProperties: false, properties: { p: { type: ['string', 'null'], default: 1 } }, required: ['p'] }),
    ).toEqual({ type: 'object', properties: { p: { type: 'string', nullable: true } }, required: ['p'] });
  });
});
