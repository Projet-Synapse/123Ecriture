import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_AI_GATEWAY, type AiGatewaySettings } from './aiPolicy';
import type { AiHttp } from './aiClient';
import type { McpDeps } from './mcpCore';
import { getAiRuntimeSnapshot, resetAiRuntime, runAiReviewTurn, startAiTurn, type AiConversationPersistence } from './aiRuntime';
import { DEFAULT_AI_CHAT } from './aiSettings';
import { newConversation, type AiConversation, type AiStoredMessage } from './aiStore';
import { setAiReportBackendForTests } from './aiReportStorage';
import { serializeAiReports, type AiReport } from './aiReports';

const enabled: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY, enabled: true };

const msg = (role: 'user' | 'assistant', content: string, id: string): AiStoredMessage => ({ id, role, content, at: '2026-01-01T00:00:00.000Z' });

function conversation(): AiConversation {
  const base = newConversation(new Date('2026-01-01T00:00:00.000Z'));
  return { ...base, id: 'conv-r', messages: [msg('user', 'Qui est Aria ?', 'u1'), msg('assistant', 'Aria est une pirate.', 'a1')] };
}

function vault(): McpDeps & { write?: unknown } {
  return {
    load: async () => ({ settings: enabled, locked: [] }),
    listFiles: async () => [],
    readFile: async () => {
      throw new Error('missing');
    },
    log: () => undefined,
  };
}

function recordingHttp(content: string): AiHttp & { bodies: string[] } {
  const bodies: string[] = [];
  return {
    bodies,
    request: async ({ body }) => {
      bodies.push(body ?? '');
      return { ok: true, status: 200, text: `${JSON.stringify({ message: { content } })}\n` };
    },
  };
}

function persistSpy(): AiConversationPersistence & { writes: string[] } {
  const writes: string[] = [];
  return { writes, read: async () => '[]', write: async (t) => void writes.push(t) };
}

const report: AiReport = {
  id: 'rep_t',
  at: '2026-12-24T10:00:00.000Z',
  vaultId: 'default',
  conversationId: 'conv-r',
  messageId: 'a1',
  variantIndex: 0,
  userRequest: 'Qui est Aria ?',
  faultyAnswer: 'Aria est une pirate.',
  kinds: ['hallucination'],
  sources: [],
  lesson: 'Relis la fiche du personnage avant de le décrire.',
  status: 'done',
};

let stored: string | null = null;

beforeEach(() => {
  resetAiRuntime();
  stored = null;
  setAiReportBackendForTests({ read: async () => stored, write: async (t) => void (stored = t) });
});

afterEach(() => {
  setAiReportBackendForTests(null);
  resetAiRuntime();
});

describe('signalement — examen silencieux', () => {
  it('ne touche pas à la conversation et coupe les outils d’écriture', async () => {
    const http = recordingHttp('{"constat":"c","cause":"k","correction":"x","lesson":"l"}');
    const result = await runAiReviewTurn({
      conversation: conversation(),
      settings: DEFAULT_AI_CHAT,
      gateway: enabled,
      history: [msg('user', 'Qui est Aria ?', 'u1'), msg('assistant', 'Aria est une pirate.', 'a1')],
      userText: '',
      includeNote: false,
      note: null,
      http,
      vault: { ...vault(), write: async () => undefined } as unknown as McpDeps,
      reviewPrompt: 'EXAMEN D’UN SIGNALEMENT',
    });
    expect(result).toEqual({ ok: true, text: '{"constat":"c","cause":"k","correction":"x","lesson":"l"}' });
    expect(http.bodies.join('\n')).not.toContain('"create_file"');
    expect(http.bodies.join('\n')).toContain('EXAMEN D’UN SIGNALEMENT');
    expect(getAiRuntimeSnapshot().busy).toBe(false);
    expect(getAiRuntimeSnapshot().reviewing).toBe(false);
  });
});

describe('signalement — rappel des leçons et régénération', () => {
  it('ajoute les leçons des rapports au prompt système, et le rapport à la régénération', async () => {
    stored = serializeAiReports([report]);
    const http = recordingHttp('Aria est une chevalière.');
    const persist = persistSpy();
    const conv = conversation();
    expect(
      startAiTurn({
        conversation: conv,
        settings: DEFAULT_AI_CHAT,
        gateway: enabled,
        history: [msg('user', 'Qui est Aria ?', 'u1')],
        userText: 'Qui est Aria ?',
        includeNote: false,
        note: null,
        http,
        vault: vault(),
        persist,
        replaceAssistantId: 'a1',
        reportContext: report,
      }),
    ).toBe(true);
    await vi.waitFor(() => expect(getAiRuntimeSnapshot().busy).toBe(false));
    const body = http.bodies.join('\n');
    expect(body).toContain('LEÇONS DES SIGNALEMENTS PRÉCÉDENTS');
    expect(body).toContain('Relis la fiche du personnage avant de le décrire.');
    expect(body).toContain('RÉPONSE SIGNALÉE');
    const saved = JSON.parse(persist.writes.at(-1) ?? '[]') as AiConversation[];
    const assistant = saved[0].messages.find((m) => m.id === 'a1');
    expect(assistant?.variants).toEqual(['Aria est une pirate.', 'Aria est une chevalière.']);
  });

  it('sans rapport, le prompt système ne contient pas de rappel', async () => {
    const http = recordingHttp('Bonjour.');
    startAiTurn({
      conversation: { ...conversation(), messages: [msg('user', 'Salut', 'u1')] },
      settings: DEFAULT_AI_CHAT,
      gateway: enabled,
      history: [],
      userText: 'Salut',
      includeNote: false,
      note: null,
      http,
      vault: vault(),
      persist: persistSpy(),
    });
    await vi.waitFor(() => expect(getAiRuntimeSnapshot().busy).toBe(false));
    expect(http.bodies.join('\n')).not.toContain('LEÇONS DES SIGNALEMENTS');
  });
});
