import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_AI_GATEWAY, type AiGatewaySettings } from './aiPolicy';
import type { AiHttp } from './aiClient';
import type { McpDeps } from './mcpCore';
import { planConfigResolution } from '../sync/configMerge';
import { AI_CONVERSATIONS_FILE } from '../sync/aiMerge';
import {
  applyAiTurnResult,
  createVaultAiPersistence,
  getAiRuntimeSnapshot,
  persistAiConversation,
  persistAiConversationsList,
  resetAiPersistQueue,
  resetAiRuntime,
  startAiTurn,
  stopAiTurn,
  subscribeAiRuntime,
  type AiConversationPersistence,
} from './aiRuntime';
import { getAiSessionConversation, setAiSessionConversation } from './aiSession';
import { DEFAULT_AI_CHAT } from './aiSettings';
import {
  AI_INTERRUPTED_TEXT,
  newConversation,
  parseAiConversations,
  serializeAiConversations,
  type AiConversation,
  type AiStoredMessage,
} from './aiStore';

const enabled: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY, enabled: true };

const userMsg = (content: string, id = 'u1'): AiStoredMessage => ({
  id,
  role: 'user',
  content,
  at: '2026-01-01T00:00:00.000Z',
});

function startedConversation(text = 'Bonjour Assistant'): AiConversation {
  const base = newConversation(new Date('2026-01-01T00:00:00.000Z'));
  return { ...base, id: 'conv-a', title: 'Bonjour Assistant', messages: [userMsg(text)], updatedAt: '2026-01-01T00:00:00.000Z' };
}

function vault(): McpDeps {
  return {
    load: async () => ({ settings: enabled, locked: [] }),
    listFiles: async () => [],
    readFile: async () => {
      throw new Error('missing');
    },
    log: () => undefined,
  };
}

function memoryPersist(initial: AiConversation[] = []): AiConversationPersistence & { writes: string[] } {
  const writes: string[] = [];
  let current = initial.length > 0 ? JSON.stringify(initial) : '[]';
  return {
    writes,
    read: async () => current,
    write: async (text: string) => {
      writes.push(text);
      current = text;
    },
  };
}

// Comme le pont Electron / le coffre natif : lire un fichier encore absent
// lève ENOENT, au lieu de renvoyer null.
type DiskPersist = AiConversationPersistence & { writes: string[]; restart: () => DiskPersist };

function missingFilePersist(): DiskPersist {
  let current: string | undefined;
  const writes: string[] = [];
  const api = (): DiskPersist => ({
    writes,
    read: async () => {
      if (current === undefined) {
        throw Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' });
      }
      return current;
    },
    write: async (text: string) => {
      writes.push(text);
      current = text;
    },
    restart: () => api(),
  });
  return api();
}

function httpWithContent(content: string, hold?: { promise: Promise<void> }): AiHttp {
  return {
    request: async ({ signal }) => {
      if (hold) {
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          if (signal.aborted) {
            onAbort();
            return;
          }
          signal.addEventListener('abort', onAbort, { once: true });
          void hold.promise.then(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
          });
        });
      }
      return { ok: true, status: 200, text: `${JSON.stringify({ message: { content } })}\n` };
    },
  };
}

async function waitUntil(predicate: () => boolean, ms = 1000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > ms) throw new Error('timeout in test');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('aiRuntime', () => {
  beforeEach(() => {
    resetAiRuntime();
    resetAiPersistQueue();
    setAiSessionConversation(null);
  });

  afterEach(() => {
    resetAiRuntime();
    resetAiPersistQueue();
    setAiSessionConversation(null);
  });

  it('enregistre le message de l’utilisatrice tout de suite, puis la réponse même sans écran', async () => {
    let release!: () => void;
    const hold = { promise: new Promise<void>((resolve) => { release = resolve; }) };
    const persist = memoryPersist();
    const started = startedConversation();
    const snapshots: string[] = [];
    const off = subscribeAiRuntime((s) => {
      if (s.busy) snapshots.push('busy');
      if (!s.busy && s.conversation?.messages.some((m) => m.role === 'assistant' && !m.status)) snapshots.push('done');
    });

    expect(
      startAiTurn({
        conversation: started,
        settings: DEFAULT_AI_CHAT,
        gateway: enabled,
        history: [],
        userText: 'Bonjour Assistant',
        includeNote: false,
        note: null,
        http: httpWithContent('Voici mon avis.', hold),
        vault: vault(),
        persist,
      }),
    ).toBe(true);
    expect(getAiRuntimeSnapshot().busy).toBe(true);
    expect(getAiRuntimeSnapshot().conversationId).toBe('conv-a');

    await waitUntil(() => persist.writes.length >= 1);
    const first = parseAiConversations(persist.writes[0]);
    expect(first[0].messages).toHaveLength(1);
    expect(first[0].messages[0]).toMatchObject({ role: 'user', content: 'Bonjour Assistant' });

    // L'écran se « démonte » : plus aucun abonné, et on n'appelle PAS Stop.
    off();
    expect(getAiRuntimeSnapshot().busy).toBe(true);

    release();
    await waitUntil(() => !getAiRuntimeSnapshot().busy);
    const last = parseAiConversations(persist.writes.at(-1));
    expect(last[0].messages).toHaveLength(2);
    expect(last[0].messages[1]).toMatchObject({ role: 'assistant', content: 'Voici mon avis.' });
    expect(last[0].messages[1].status).toBeUndefined();
    expect(getAiSessionConversation()?.messages[1].content).toBe('Voici mon avis.');
    expect(snapshots.includes('busy')).toBe(true);
  });

  it('Stop interrompt et enregistre « réponse interrompue » (avec le brouillon s’il y en a un)', async () => {
    let release!: () => void;
    const hold = { promise: new Promise<void>((resolve) => { release = resolve; }) };
    const persist = memoryPersist();
    const started = startedConversation();

    startAiTurn({
      conversation: started,
      settings: DEFAULT_AI_CHAT,
      gateway: enabled,
      history: [],
      userText: 'Bonjour Assistant',
      includeNote: false,
      note: null,
      http: {
        request: async ({ signal }) => {
          // Premier ticket de flux, puis on attend (pour tester le brouillon).
          return new Promise((resolve, reject) => {
            const onAbort = () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
            if (signal.aborted) {
              onAbort();
              return;
            }
            signal.addEventListener('abort', onAbort, { once: true });
            void hold.promise.then(() => {
              signal.removeEventListener('abort', onAbort);
              resolve({ ok: true, status: 200, text: `${JSON.stringify({ message: { content: 'début' } })}\n` });
            });
          });
        },
      },
      vault: vault(),
      persist,
    });

    await waitUntil(() => getAiRuntimeSnapshot().busy);
    stopAiTurn();
    await waitUntil(() => !getAiRuntimeSnapshot().busy);
    release();

    const last = parseAiConversations(persist.writes.at(-1));
    expect(last[0].messages).toHaveLength(2);
    expect(last[0].messages[1]).toMatchObject({
      role: 'assistant',
      content: AI_INTERRUPTED_TEXT,
      status: 'interrupted',
    });
    expect(getAiRuntimeSnapshot().error).toBeNull();
  });

  it('refuse de lancer une seconde génération tant que la première tourne', async () => {
    let release!: () => void;
    const hold = { promise: new Promise<void>((resolve) => { release = resolve; }) };
    const persist = memoryPersist();
    const opts = {
      conversation: startedConversation(),
      settings: DEFAULT_AI_CHAT,
      gateway: enabled,
      history: [],
      userText: 'Bonjour Assistant',
      includeNote: false as const,
      note: null,
      http: httpWithContent('ok', hold),
      vault: vault(),
      persist,
    };
    expect(startAiTurn(opts)).toBe(true);
    expect(startAiTurn({ ...opts, conversation: { ...opts.conversation, id: 'conv-b' } })).toBe(false);
    release();
    await waitUntil(() => !getAiRuntimeSnapshot().busy);
  });

  it('n’écrase pas une autre conversation de session (Nouvelle pendant la génération)', async () => {
    let release!: () => void;
    const hold = { promise: new Promise<void>((resolve) => { release = resolve; }) };
    const persist = memoryPersist();
    const started = startedConversation();
    setAiSessionConversation(started);
    startAiTurn({
      conversation: started,
      settings: DEFAULT_AI_CHAT,
      gateway: enabled,
      history: [],
      userText: 'Bonjour Assistant',
      includeNote: false,
      note: null,
      http: httpWithContent('avis', hold),
      vault: vault(),
      persist,
    });
    const fresh = newConversation(new Date('2026-01-02T00:00:00.000Z'));
    setAiSessionConversation(fresh);
    release();
    await waitUntil(() => !getAiRuntimeSnapshot().busy);
    expect(getAiSessionConversation()?.id).toBe(fresh.id);
    const saved = parseAiConversations(persist.writes.at(-1)).find((c) => c.id === 'conv-a');
    expect(saved?.messages[1].content).toBe('avis');
  });

  it('applyAiTurnResult confirme les pièces jointes conservées', () => {
    const started: AiConversation = {
      ...startedConversation(),
      messages: [{ ...userMsg('résume'), attachments: [{ relPath: 'A.md', name: 'A' }] }],
    };
    const next = applyAiTurnResult(
      started,
      {
        content: 'ok',
        messages: [],
        attachmentWarnings: [],
        attached: [{ relPath: 'A.md', name: 'A' }],
        deniedAttachments: [],
        notices: [],
      },
      false,
      null,
      new Date('2026-01-01T01:00:00.000Z'),
    );
    expect(next.messages[0].attachments).toEqual([{ relPath: 'A.md', name: 'A' }]);
    expect(next.messages[1].content).toBe('ok');
  });

  it('persistAiConversation insère la conversation en tête sans perdre les autres', async () => {
    const other = { ...newConversation(), id: 'other', title: 'Autre' };
    const persist = memoryPersist([other]);
    await persistAiConversation(persist, startedConversation());
    const list = parseAiConversations(persist.writes[0]);
    expect(list.map((c) => c.id).sort()).toEqual(['conv-a', 'other'].sort());
  });

  it('une régénération remplace la dernière réponse par une variante, sans nouveau message', async () => {
    let release!: () => void;
    const hold = { promise: new Promise<void>((resolve) => { release = resolve; }) };
    const persist = memoryPersist();
    const started: AiConversation = {
      ...startedConversation(),
      messages: [
        userMsg('Bonjour Assistant'),
        { id: 'a1', role: 'assistant', content: 'premier avis', at: '2026-01-01T00:01:00.000Z' },
      ],
    };
    expect(
      startAiTurn({
        conversation: started,
        settings: DEFAULT_AI_CHAT,
        gateway: enabled,
        history: [],
        userText: 'Bonjour Assistant',
        includeNote: false,
        note: null,
        http: httpWithContent('second avis', hold),
        vault: vault(),
        persist,
        replaceAssistantId: 'a1',
      }),
    ).toBe(true);
    expect(getAiRuntimeSnapshot().regenerating).toBe(true);
    expect(persist.writes).toHaveLength(0); // pas d'écriture avant la fin
    release();
    await waitUntil(() => !getAiRuntimeSnapshot().busy);
    const last = parseAiConversations(persist.writes.at(-1))[0];
    expect(last.messages).toHaveLength(2);
    expect(last.messages[1].content).toBe('second avis');
    expect(last.messages[1].variants).toEqual(['premier avis', 'second avis']);
    expect(getAiRuntimeSnapshot().regenerating).toBe(false);
  });

  it('createVaultAiPersistence lit et écrit via window.vault', async () => {
    const files: Record<string, string> = {};
    (globalThis as { window?: unknown }).window = {
      vault: {
        readNote: async (path: string) => files[path] ?? null,
        writeNote: async (path: string, text: string) => {
          files[path] = text;
        },
      },
    };
    const persist = createVaultAiPersistence();
    await persist.write('hello');
    expect(await persist.read()).toBe('hello');
    delete (globalThis as { window?: unknown }).window;
  });

  it('createVaultAiPersistence : un fichier absent (ENOENT) se lit comme vide', async () => {
    (globalThis as { window?: unknown }).window = {
      vault: {
        readNote: async () => {
          throw Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' });
        },
        writeNote: async () => undefined,
      },
    };
    const persist = createVaultAiPersistence();
    expect(await persist.read()).toBeNull();
    delete (globalThis as { window?: unknown }).window;
  });

  it('persistAiConversation crée le fichier même si la lecture lève ENOENT', async () => {
    const persist = missingFilePersist();
    await persistAiConversation(persist, startedConversation());
    expect(persist.writes).toHaveLength(1);
    const list = parseAiConversations(persist.writes[0]);
    expect(list.map((c) => c.id)).toEqual(['conv-a']);
    expect(list[0].messages[0].content).toBe('Bonjour Assistant');
  });

  it('l’historique survit à un redémarrage et à un cycle de synchro (fichier d’abord absent, cloud vide ou ancien)', async () => {
    const persist = missingFilePersist();
    const started = startedConversation();
    expect(
      startAiTurn({
        conversation: started,
        settings: DEFAULT_AI_CHAT,
        gateway: enabled,
        history: [],
        userText: 'Bonjour Assistant',
        includeNote: false,
        note: null,
        http: httpWithContent('Enchantée.'),
        vault: vault(),
        persist,
      }),
    ).toBe(true);
    await waitUntil(() => !getAiRuntimeSnapshot().busy);

    // Redémarrage : nouvelle file, relecture du fichier maintenant créé.
    resetAiPersistQueue();
    const afterRestart = persist.restart();
    const diskText = await afterRestart.read();
    const reloaded = parseAiConversations(diskText);
    expect(reloaded).toHaveLength(1);
    expect(reloaded[0].id).toBe('conv-a');
    expect(reloaded[0].messages.some((m) => m.role === 'assistant' && m.content === 'Enchantée.')).toBe(true);

    // Une autre conversation déjà sur le disque n’est pas écrasée au tour suivant.
    const other = { ...newConversation(new Date('2026-12-01T00:00:00Z')), id: 'other', title: 'Autre' };
    await persistAiConversationsList(afterRestart, [other]);
    const both = parseAiConversations(afterRestart.writes.at(-1));
    expect(both.map((c) => c.id).sort()).toEqual(['conv-a', 'other'].sort());

    const localText = afterRestart.writes.at(-1) as string;
    const emptyCloud = serializeAiConversations([]);
    const staleCloud = serializeAiConversations([
      { ...started, updatedAt: '2020-01-01T00:00:00.000Z', messages: [] },
    ]);

    const vsEmpty = planConfigResolution(emptyCloud, localText, emptyCloud, 'remote', AI_CONVERSATIONS_FILE);
    expect(vsEmpty.reason).toBe('merged');
    expect(parseAiConversations(vsEmpty.final).map((c) => c.id).sort()).toEqual(['conv-a', 'other'].sort());

    const vsStale = planConfigResolution(staleCloud, localText, staleCloud, 'remote', AI_CONVERSATIONS_FILE);
    expect(parseAiConversations(vsStale.final).find((c) => c.id === 'conv-a')?.messages.some((m) => m.content === 'Enchantée.')).toBe(
      true,
    );

    // Les brouillons ne sont pas touchés par cette écriture.
    expect(afterRestart.writes.every((w) => !w.includes('assistant-drafts'))).toBe(true);
  });

  it('publie les étapes en direct, puis les enregistre avec la réponse', async () => {
    const persist = memoryPersist();
    const calls: string[] = [];
    let n = 0;
    const http: AiHttp = {
      request: async () => {
        n += 1;
        calls.push(String(n));
        return {
          ok: true,
          status: 200,
          text:
            n === 1
              ? `${JSON.stringify({ message: { content: '', tool_calls: [{ function: { name: 'list_files', arguments: {} } }] } })}\n`
              : `${JSON.stringify({ message: { content: 'Voilà.' } })}\n`,
        };
      },
    };
    const live: string[][] = [];
    const unsubscribe = subscribeAiRuntime((snap) => {
      if (snap.busy && snap.process.steps.length > 0) live.push(snap.process.steps.map((st) => st.status));
    });
    expect(
      startAiTurn({
        conversation: startedConversation(),
        settings: DEFAULT_AI_CHAT,
        gateway: enabled,
        history: [],
        userText: 'liste',
        includeNote: false,
        note: null,
        http,
        vault: vault(),
        persist,
      }),
    ).toBe(true);
    await waitUntil(() => !getAiRuntimeSnapshot().busy);
    unsubscribe();
    expect(live.some((st) => st[0] === 'running')).toBe(true);
    const snap = getAiRuntimeSnapshot();
    expect(snap.process.steps).toEqual([]);
    const assistant = snap.conversation?.messages.at(-1);
    expect(assistant?.content).toBe('Voilà.');
    expect(assistant?.process?.steps[0]).toMatchObject({ kind: 'vault_list', status: 'done', label: '📂 Liste du dossier : racine du coffre → 0 élément' });
    const [saved] = parseAiConversations(persist.writes.at(-1));
    expect(saved.messages.at(-1)?.process?.steps).toHaveLength(1);
  });
});
