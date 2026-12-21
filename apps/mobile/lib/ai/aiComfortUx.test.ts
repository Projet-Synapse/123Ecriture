import { beforeEach, describe, expect, it } from 'vitest';

import {
  addAlwaysAllowedFile,
  decideAiAction,
  DEFAULT_AI_GATEWAY,
  isVaultAllowedForAi,
  type AiGatewaySettings,
  type AiJournalEntry,
} from './aiPolicy';
import { runAiTurn } from './aiChat';
import type { AiHttp } from './aiClient';
import { DEFAULT_AI_CHAT } from './aiSettings';
import {
  getAiSessionDraft,
  resetAiSessionDrafts,
  setAiSessionDraft,
} from './aiDrafts';
import {
  persistAiConversationsList,
  resetAiRuntime,
  resolveAiConfirm,
  startAiTurn,
  subscribeAiRuntime,
  type AiConversationPersistence,
  type AiRuntimeSnapshot,
} from './aiRuntime';
import {
  getAiSessionConversation,
  resetAiSession,
  setAiSessionConversation,
} from './aiSession';
import {
  deleteConversation,
  newConversation,
  parseAiConversations,
  scopeConversationsToVault,
  serializeAiConversations,
  type AiConversation,
} from './aiStore';
import type { AiInlineConfirmRequest, McpDeps } from './mcpCore';

function makeStreamingHttp(responses: string[]): AiHttp {
  let turn = 0;
  return {
    request: async () => ({ ok: true, status: 200, text: '{}' }),
    streamLines: async (_input, onLine) => {
      const payload = responses[turn] ?? responses[responses.length - 1];
      turn += 1;
      for (const line of payload.split('\n')) {
        if (line.trim()) onLine(line);
      }
      return { ok: true, status: 200, text: '' };
    },
  };
}

function ollamaToolCall(name: string, args: Record<string, unknown>): string {
  return JSON.stringify({
    message: { role: 'assistant', content: '', tool_calls: [{ function: { name, arguments: args } }] },
    done: true,
  });
}

function ollamaText(content: string): string {
  return JSON.stringify({
    message: { role: 'assistant', content },
    done: true,
  });
}

describe('Confort IA — accès par défaut au coffre actif', () => {
  it('autorise lecture/recherche sur tout le coffre actif par défaut sans refuser les nouveaux coffres', () => {
    expect(DEFAULT_AI_GATEWAY.enabled).toBe(true);
    expect(isVaultAllowedForAi('coffre-actif', 'coffre-actif', DEFAULT_AI_GATEWAY)).toBe(true);
    expect(isVaultAllowedForAi('coffre-actif', 'coffre-actif', { ...DEFAULT_AI_GATEWAY, allowedVaultIds: ['autre'] })).toBe(true);
    expect(isVaultAllowedForAi('coffre-actif', 'coffre-actif', { ...DEFAULT_AI_GATEWAY, excludedVaultIds: ['coffre-actif'] })).toBe(false);
    expect(decideAiAction(DEFAULT_AI_GATEWAY, [], { action: 'read', path: 'Notes/Chapitre 1.md' }, 'coffre-actif').decision).toBe('allow');
    expect(decideAiAction(DEFAULT_AI_GATEWAY, [], { action: 'read', path: '../secret.md' }, 'coffre-actif').decision).toBe('deny');
    expect(decideAiAction(DEFAULT_AI_GATEWAY, [], { action: 'read', path: '.123ecriture/preferences.json' }, 'coffre-actif').decision).toBe('deny');
  });
});

describe('Confort IA — bulle de confirmation inline (Oui / Toujours / Non)', () => {
  beforeEach(() => {
    resetAiRuntime();
    resetAiSession();
  });

  it('Oui (allow_once) exécute l’action une fois et laisse l’IA finir sa réponse', async () => {
    const files: Record<string, string> = { 'Roman/Ch1.md': 'Ancien texte' };
    const journal: AiJournalEntry[] = [];
    const seenRequests: AiInlineConfirmRequest[] = [];
    const vault: McpDeps = {
      vaultId: 'v-roman',
      vaultName: 'Worldbuilding',
      load: async () => ({ settings: DEFAULT_AI_GATEWAY, locked: [] }),
      listFiles: async () => Object.keys(files),
      readFile: async (p) => files[p],
      log: (e) => journal.push(e),
      write: {
        createFile: async (p, c) => { files[p] = c; },
        editFile: async (p, c) => { files[p] = c; },
        moveFile: async () => undefined,
        deleteFile: async (p) => { delete files[p]; },
      },
    };

    const http = makeStreamingHttp([
      ollamaToolCall('edit_file', { path: 'Roman/Ch1.md', content: 'Nouveau texte', mode: 'replace' }),
      ollamaText('C’est modifié !'),
    ]);

    const res = await runAiTurn({
      settings: { ...DEFAULT_AI_CHAT, model: 'test-model' },
      gateway: DEFAULT_AI_GATEWAY,
      history: [],
      userText: 'Modifie Ch1.md',
      includeNote: false,
      note: null,
      http,
      vault,
      onConfirmAction: async (req) => {
        seenRequests.push(req);
        return 'allow_once';
      },
    });

    expect(seenRequests).toHaveLength(1);
    expect(seenRequests[0].action).toBe('edit');
    expect(seenRequests[0].path).toBe('Roman/Ch1.md');
    expect(files['Roman/Ch1.md']).toBe('Nouveau texte');
    expect(res.content).toContain('C’est modifié');
    expect(journal.some((e) => e.action === 'edit' && e.decision === 'allow')).toBe(true);
  });

  it('Toujours autoriser ce fichier (allow_always) mémorise par coffre et ne redemande plus ensuite', async () => {
    let settings: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY };
    const files: Record<string, string> = { 'Notes/Journal.md': 'v1' };
    const journal: AiJournalEntry[] = [];
    const seenRequests: AiInlineConfirmRequest[] = [];

    const vault: McpDeps = {
      vaultId: 'v1',
      vaultName: 'MonCoffre',
      load: async () => ({ settings, locked: [] }),
      listFiles: async () => Object.keys(files),
      readFile: async (p) => files[p],
      log: (e) => journal.push(e),
      write: {
        createFile: async (p, c) => { files[p] = c; },
        editFile: async (p, c) => { files[p] = c; },
        moveFile: async () => undefined,
        deleteFile: async (p) => { delete files[p]; },
      },
    };

    const http1 = makeStreamingHttp([
      ollamaToolCall('edit_file', { path: 'Notes/Journal.md', content: 'v2', mode: 'replace' }),
      ollamaText('Modifié v2'),
    ]);

    await runAiTurn({
      settings: { ...DEFAULT_AI_CHAT, model: 'test-model' },
      gateway: settings,
      history: [],
      userText: 'Passe en v2',
      includeNote: false,
      note: null,
      http: http1,
      vault,
      onConfirmAction: async (req) => {
        seenRequests.push(req);
        settings = addAlwaysAllowedFile(settings, req.vaultId, req.path);
        return 'allow_always';
      },
    });

    expect(seenRequests).toHaveLength(1);
    expect(files['Notes/Journal.md']).toBe('v2');

    // Deuxième tour sur le MÊME fichier : aucune confirmation demandée !
    const http2 = makeStreamingHttp([
      ollamaToolCall('edit_file', { path: 'Notes/Journal.md', content: 'v3', mode: 'replace' }),
      ollamaText('Modifié v3 sans redemander'),
    ]);
    await runAiTurn({
      settings: { ...DEFAULT_AI_CHAT, model: 'test-model' },
      gateway: settings,
      history: [],
      userText: 'Passe en v3',
      includeNote: false,
      note: null,
      http: http2,
      vault,
      onConfirmAction: async (req) => {
        seenRequests.push(req);
        return 'deny';
      },
    });

    expect(seenRequests).toHaveLength(1);
    expect(files['Notes/Journal.md']).toBe('v3');
  });

  it('Non (deny) refuse l’action, journalise le refus et laisse l’IA poursuivre', async () => {
    const files: Record<string, string> = { 'Notes/Important.md': 'Intact' };
    const journal: AiJournalEntry[] = [];
    const vault: McpDeps = {
      vaultId: 'v1',
      vaultName: 'MonCoffre',
      load: async () => ({ settings: DEFAULT_AI_GATEWAY, locked: [] }),
      listFiles: async () => Object.keys(files),
      readFile: async (p) => files[p],
      log: (e) => journal.push(e),
      write: {
        createFile: async (p, c) => { files[p] = c; },
        editFile: async (p, c) => { files[p] = c; },
        moveFile: async () => undefined,
        deleteFile: async (p) => { delete files[p]; },
      },
    };

    const http = makeStreamingHttp([
      ollamaToolCall('delete_file', { path: 'Notes/Important.md' }),
      ollamaText('Entendu, je n’ai pas supprimé la note.'),
    ]);

    const res = await runAiTurn({
      settings: { ...DEFAULT_AI_CHAT, model: 'test-model' },
      gateway: DEFAULT_AI_GATEWAY,
      history: [],
      userText: 'Supprime Important.md',
      includeNote: false,
      note: null,
      http,
      vault,
      onConfirmAction: async () => 'deny',
    });

    expect(files['Notes/Important.md']).toBe('Intact');
    expect(res.content).toContain('pas supprimé');
    expect(journal.some((e) => e.action === 'delete' && e.decision === 'deny')).toBe(true);
  });

  it('aiRuntime expose pendingConfirm et reprend après resolveAiConfirm', async () => {
    let settings: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY };
    const files: Record<string, string> = { 'A.md': 'hello' };
    const snapshots: AiRuntimeSnapshot[] = [];
    const unsub = subscribeAiRuntime((s) => snapshots.push(s));

    const vault: McpDeps = {
      vaultId: 'v-live',
      vaultName: 'CoffreLive',
      load: async () => ({ settings, locked: [] }),
      listFiles: async () => Object.keys(files),
      readFile: async (p) => files[p],
      log: () => undefined,
      write: {
        createFile: async (p, c) => { files[p] = c; },
        editFile: async (p, c) => { files[p] = c; },
        moveFile: async () => undefined,
        deleteFile: async (p) => { delete files[p]; },
      },
    };
    const http = makeStreamingHttp([
      ollamaToolCall('edit_file', { path: 'A.md', content: 'updated', mode: 'replace' }),
      ollamaText('Fait via runtime !'),
    ]);
    let saved = '';
    const persist: AiConversationPersistence = {
      read: async () => saved,
      write: async (text) => { saved = text; },
    };

    const conv = newConversation(new Date('2026-12-21T20:00:00Z'), 'v-live');
    conv.messages.push({ id: 'u1', role: 'user', content: 'Modifie A.md', at: '2026-12-21T20:00:00Z' });

    startAiTurn({
      conversation: conv,
      settings: { ...DEFAULT_AI_CHAT, model: 'test-model' },
      gateway: settings,
      history: [],
      userText: 'Modifie A.md',
      includeNote: false,
      note: null,
      http,
      vault,
      persist,
      vaultId: 'v-live',
      onAlwaysAllowFile: (vId, relPath) => {
        settings = addAlwaysAllowedFile(settings, vId, relPath);
      },
    });

    // Attend que pendingConfirm apparaisse dans le runtime
    await new Promise<void>((resolve) => {
      const check = () => {
        const pending = snapshots.at(-1)?.pendingConfirm;
        if (pending) {
          resolveAiConfirm(pending.id, 'allow_always');
          resolve();
        } else {
          setTimeout(check, 5);
        }
      };
      check();
    });

    // Attend la fin du tour
    await new Promise<void>((resolve) => {
      const check = () => {
        if (!snapshots.at(-1)?.busy) resolve();
        else setTimeout(check, 5);
      };
      check();
    });

    unsub();
    expect(files['A.md']).toBe('updated');
    expect(settings.alwaysAllowedFiles?.['v-live']).toContain('A.md');
    expect(snapshots.at(-1)?.pendingConfirm).toBeNull();
  });
});

describe('Confort IA — conversations par coffre et suppression clic droit', () => {
  beforeEach(() => {
    resetAiSession();
    resetAiSessionDrafts();
  });

  it('isole la session et les brouillons par coffre', () => {
    const convA = newConversation(new Date('2026-12-21T10:00:00Z'), 'vault-A');
    const convB = newConversation(new Date('2026-12-21T11:00:00Z'), 'vault-B');
    setAiSessionConversation(convA, 'vault-A');
    setAiSessionConversation(convB, 'vault-B');

    expect(getAiSessionConversation('vault-A')?.id).toBe(convA.id);
    expect(getAiSessionConversation('vault-B')?.id).toBe(convB.id);
    expect(getAiSessionConversation('vault-C')).toBeNull();

    setAiSessionDraft(convA.id, 'Brouillon A', [], new Date(), 'vault-A');
    setAiSessionDraft(convB.id, 'Brouillon B', [], new Date(), 'vault-B');
    expect(getAiSessionDraft(convA.id, 'vault-A')?.text).toBe('Brouillon A');
    expect(getAiSessionDraft(convA.id, 'vault-B')).toBeUndefined();
    expect(getAiSessionDraft(convB.id, 'vault-B')?.text).toBe('Brouillon B');
  });

  it('migration douce : rattache les anciennes conversations sans vaultId au coffre ouvert et filtre les autres', () => {
    const legacy: AiConversation = { id: 'c-old', title: 'Ancienne', createdAt: '2026-12-01', updatedAt: '2026-12-01', messages: [] };
    const other: AiConversation = { id: 'c-other', title: 'Autre', createdAt: '2026-12-02', updatedAt: '2026-12-02', vaultId: 'vault-B', messages: [] };
    const scoped = scopeConversationsToVault([legacy, other], 'vault-A');
    expect(scoped).toHaveLength(1);
    expect(scoped[0].id).toBe('c-old');
    expect(scoped[0].vaultId).toBe('vault-A');
  });

  it('supprime une conversation (active ou non) et persiste sans résurrection', async () => {
    const c1 = newConversation(new Date('2026-12-21T10:00:00Z'), 'vault-A');
    c1.title = 'Première';
    const c2 = newConversation(new Date('2026-12-21T11:00:00Z'), 'vault-A');
    c2.title = 'Seconde';

    // Suppression d'une conversation non active
    const r1 = deleteConversation([c1, c2], c2.id, c1, 'vault-A');
    expect(r1.deletedActive).toBe(false);
    expect(r1.nextActive.id).toBe(c1.id);
    expect(r1.conversations.map((c) => c.id)).toEqual([c1.id]);

    // Suppression de la conversation active -> bascule sur la suivante
    const r2 = deleteConversation([c1, c2], c1.id, c1, 'vault-A');
    expect(r2.deletedActive).toBe(true);
    expect(r2.nextActive.id).toBe(c2.id);

    // Suppression de la dernière conversation -> nouvelle conversation vide du même coffre
    const r3 = deleteConversation([c2], c2.id, c2, 'vault-A');
    expect(r3.deletedActive).toBe(true);
    expect(r3.conversations).toHaveLength(0);
    expect(r3.nextActive.messages).toHaveLength(0);
    expect(r3.nextActive.vaultId).toBe('vault-A');

    // Persistance avec removedIds : ne ressuscite pas depuis le disque
    let disk = serializeAiConversations([c1, c2]);
    const persist: AiConversationPersistence = {
      read: async () => disk,
      write: async (text) => { disk = text; },
    };
    await persistAiConversationsList(persist, [c2], [c1.id]);
    const after = parseAiConversations(disk);
    expect(after.map((c) => c.id)).toEqual([c2.id]);
  });
});
