import { beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_AI_GATEWAY, type AiGatewaySettings, type AiJournalEntry } from './aiPolicy';
import {
  buildEllieSystemPrompt,
  buildEllieToolsPrompt,
  canIncludeCurrentNote,
  ELLIE_MAX_TOOL_CALLS,
  ellieToolDefs,
  parseTextToolCall,
  resetEllieCapabilityCache,
  runEllieTurn,
  stripTextToolCall,
} from './ellieChat';
import type { EllieLiveProcess } from './ellieProcess';
import { createEllieVaultSearch } from './ellieVault';
import { DEFAULT_AI_CHAT, type AiChatSettings } from './ellieSettings';
import type { EllieHttp } from './ellieClient';
import type { McpDeps } from './mcpCore';

const enabled: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY, enabled: true };

function vault(locked: string[] = [], files: Record<string, string> = {}): { deps: McpDeps; journal: AiJournalEntry[] } {
  const journal: AiJournalEntry[] = [];
  return {
    journal,
    deps: {
      load: async () => ({ settings: enabled, locked }),
      listFiles: async () => Object.keys(files),
      readFile: async (p) => {
        if (!(p in files)) throw new Error('missing');
        return files[p];
      },
      log: (e) => journal.push(e),
    },
  };
}

describe('contexte note courante', () => {
  it('refuse une note verrouillée ou la passerelle éteinte', () => {
    expect(canIncludeCurrentNote(DEFAULT_AI_GATEWAY, [], 'A.md').ok).toBe(false);
    expect(canIncludeCurrentNote(enabled, ['Privé'], 'Privé/secret.md').ok).toBe(false);
    expect(canIncludeCurrentNote(enabled, [], 'Public.md')).toEqual({ ok: true });
  });

  it('joint la note au prompt seulement si autorisée', () => {
    const prompt = buildEllieSystemPrompt(DEFAULT_AI_CHAT, { relPath: 'A.md', name: 'A', content: 'hello' }, true);
    expect(prompt).toContain('hello');
    expect(prompt).toContain('A.md');
    const denied = buildEllieSystemPrompt(DEFAULT_AI_CHAT, null, true, '« Privé/x.md » est verrouillé pour l’IA.');
    expect(denied).toContain('verrouillé');
    expect(denied).not.toContain('secret');
    const withAttach = buildEllieSystemPrompt(DEFAULT_AI_CHAT, null, false, undefined, 'Notes jointes (lecture seule) :\n\n« B » (B.md)\n\ncorps');
    expect(withAttach).toContain('B.md');
    expect(withAttach).toContain('corps');
  });

  it('conserve un prompt système personnalisé (l’ampoule ne l’écrase pas)', () => {
    const custom = { ...DEFAULT_AI_CHAT, systemPrompt: 'Tu es Marnus, direct et précis.' };
    const prompt = buildEllieSystemPrompt(custom, { relPath: 'A.md', name: 'A', content: 'hello' }, true);
    expect(prompt.startsWith('Tu es Marnus, direct et précis.')).toBe(true);
    expect(prompt).toContain('hello');
  });
});

describe('runEllieTurn', () => {
  it('refuse si l’IA n’est pas activée', async () => {
    const { deps } = vault();
    await expect(
      runEllieTurn({
        settings: DEFAULT_AI_CHAT,
        gateway: DEFAULT_AI_GATEWAY,
        history: [],
        userText: 'salut',
        includeNote: false,
        note: null,
        http: { request: async () => ({ ok: true, status: 200, text: '' }) },
        vault: deps,
      }),
    ).rejects.toThrow(/n’est pas activée/);
  });

  it('renvoie le texte streamé sans outil', async () => {
    const { deps } = vault();
    const http: EllieHttp = {
      request: async () => ({ ok: true, status: 200, text: '{"message":{"content":"Idée"}}\n{"message":{"content":" claire"}}\n' }),
    };
    const result = await runEllieTurn({
      settings: DEFAULT_AI_CHAT,
      gateway: enabled,
      history: [],
      userText: 'aide-moi',
      includeNote: false,
      note: null,
      http,
      vault: deps,
    });
    expect(result.content).toBe('Idée claire');
    expect(result.messages.at(-1)).toMatchObject({ role: 'assistant', content: 'Idée claire' });
  });

  it('exécute un outil puis un second tour, en respectant un verrou', async () => {
    const { deps, journal } = vault(['Privé'], { 'Public.md': 'dragon visible', 'Privé/x.md': 'secret' });
    let turn = 0;
    const http: EllieHttp = {
      request: async ({ body }) => {
        turn += 1;
        const parsed = JSON.parse(body ?? '{}') as { messages?: unknown[] };
        if (turn === 1) {
          return {
            ok: true,
            status: 200,
            text: JSON.stringify({
              message: { content: '', tool_calls: [{ function: { name: 'read_file', arguments: { path: 'Privé/x.md' } } }] },
            }),
          };
        }
        const last = JSON.stringify(parsed.messages ?? []);
        expect(last).toMatch(/verrouillé|Refusé/);
        return { ok: true, status: 200, text: '{"message":{"content":"Je ne peux pas lire ce fichier."}}\n' };
      },
    };
    const result = await runEllieTurn({
      settings: DEFAULT_AI_CHAT,
      gateway: enabled,
      history: [],
      userText: 'lis Privé/x.md',
      includeNote: false,
      note: null,
      http,
      vault: deps,
    });
    expect(result.content).toMatch(/ne peux pas/);
    expect(journal.some((e) => e.decision === 'deny')).toBe(true);
  });

  it('un search autorisé passe par la même logique que la passerelle', async () => {
    const { deps, journal } = vault([], { 'Roman.md': 'un dragon rouge' });
    let turn = 0;
    const http: EllieHttp = {
      request: async () => {
        turn += 1;
        if (turn === 1) {
          return {
            ok: true,
            status: 200,
            text: JSON.stringify({
              message: { content: '', tool_calls: [{ function: { name: 'search', arguments: { query: 'dragon' } } }] },
            }),
          };
        }
        return { ok: true, status: 200, text: '{"message":{"content":"Trouvé dans Roman.md"}}\n' };
      },
    };
    const result = await runEllieTurn({
      settings: DEFAULT_AI_CHAT,
      gateway: enabled,
      history: [],
      userText: 'cherche dragon',
      includeNote: false,
      note: null,
      http,
      vault: deps,
    });
    expect(result.content).toMatch(/Roman/);
    expect(journal.some((e) => e.action === 'search' && e.decision === 'allow')).toBe(true);
  });
});

describe('notes jointes dans un tour', () => {
  it('joint une note autorisée et refuse une note verrouillée, sans y lire le secret', async () => {
    const { deps } = vault(['Privé'], { 'Public.md': 'dragon visible', 'Privé/x.md': 'secret' });
    const http: EllieHttp = {
      request: async ({ body }) => {
        const parsed = JSON.parse(body ?? '{}') as { messages?: { content?: string }[] };
        const system = parsed.messages?.find((m) => typeof m.content === 'string' && m.content.includes('lecture seule'));
        expect(system?.content).toContain('dragon visible');
        expect(system?.content).toContain('verrouillé');
        expect(system?.content ?? '').not.toContain('secret');
        return { ok: true, status: 200, text: '{"message":{"content":"Vu."}}\n' };
      },
    };
    const result = await runEllieTurn({
      settings: DEFAULT_AI_CHAT,
      gateway: enabled,
      history: [],
      userText: 'résume',
      includeNote: false,
      note: null,
      attachments: [
        { relPath: 'Public.md', name: 'Public' },
        { relPath: 'Privé/x.md', name: 'Secret' },
      ],
      http,
      vault: deps,
    });
    expect(result.content).toBe('Vu.');
    expect(result.attached).toEqual([{ relPath: 'Public.md', name: 'Public' }]);
    expect(result.attachmentWarnings.some((w) => /verrouillé/.test(w))).toBe(true);
  });

  it('n’envoie pas deux fois la note ouverte déjà jointe par la case', async () => {
    const { deps } = vault([], { 'Ouverte.md': 'sur disque', 'Autre.md': 'autre' });
    const http: EllieHttp = {
      request: async ({ body }) => {
        const parsed = JSON.parse(body ?? '{}') as { messages?: { role?: string; content?: string }[] };
        const system = parsed.messages?.[0]?.content ?? '';
        expect(system).toContain('dans l’éditeur');
        expect(system).toContain('autre');
        expect(system).not.toContain('sur disque');
        const joints = system.split('Notes jointes')[1] ?? '';
        expect(joints).not.toContain('Ouverte.md');
        expect(joints).toContain('Autre.md');
        return { ok: true, status: 200, text: '{"message":{"content":"ok"}}\n' };
      },
    };
    const result = await runEllieTurn({
      settings: DEFAULT_AI_CHAT,
      gateway: enabled,
      history: [],
      userText: 'salut',
      includeNote: true,
      note: { relPath: 'Ouverte.md', name: 'Ouverte', content: 'dans l’éditeur' },
      attachments: [
        { relPath: 'Ouverte.md', name: 'Ouverte' },
        { relPath: 'Autre.md', name: 'Autre' },
      ],
      http,
      vault: deps,
    });
    expect(result.attached).toEqual([{ relPath: 'Autre.md', name: 'Autre' }]);
  });
});

//////// Boucle d'agent : outils du coffre, web, raisonnement, repli texte ////////

type Sent = { url: string; body: Record<string, unknown> };

// Serveur factice : `script` donne la réponse à chaque requête de CHAT (dans
// l'ordre) ; les requêtes web (DuckDuckGo / SearXNG) sont servies à part.
function fakeServer(script: ((sent: Sent) => { status?: number; text: string })[], web?: (url: string) => string) {
  const sent: Sent[] = [];
  const webSeen: string[] = [];
  let i = 0;
  const http: EllieHttp = {
    request: async ({ url, body }) => {
      if (/duckduckgo\.com|\/search\?q=/.test(url)) {
        webSeen.push(url);
        return { ok: true, status: 200, text: web ? web(url) : '' };
      }
      const entry: Sent = { url, body: JSON.parse(body ?? '{}') as Record<string, unknown> };
      sent.push(entry);
      const reply = script[Math.min(i, script.length - 1)](entry);
      i += 1;
      const status = reply.status ?? 200;
      return { ok: status < 400, status, text: reply.text };
    },
  };
  return { http, sent, webSeen };
}

const toolCall = (name: string, args: Record<string, unknown>) =>
  JSON.stringify({ message: { content: '', tool_calls: [{ function: { name, arguments: args } }] } });
const say = (content: string) => `${JSON.stringify({ message: { content } })}\n`;

const DDG = `<a class="result__a" href="https://exemple.fr/x">Résultat <b>web</b></a><a class="result__snippet" href="https://exemple.fr/x">Un extrait.</a>`;

function runTurn(
  http: EllieHttp,
  deps: McpDeps,
  extra: { settings?: AiChatSettings; onProcess?: (p: EllieLiveProcess) => void; signal?: AbortSignal; allowExtras?: boolean } = {},
) {
  return runEllieTurn({
    settings: extra.settings ?? DEFAULT_AI_CHAT,
    gateway: enabled,
    history: [],
    userText: 'où est l’homme volant ?',
    includeNote: false,
    note: null,
    http,
    vault: deps,
    onProcess: extra.onProcess,
    signal: extra.signal,
    allowExtras: extra.allowExtras,
  });
}

describe('Ellie cherche d’elle-même dans le coffre', () => {
  beforeEach(() => resetEllieCapabilityCache());

  it('cherche (recherche riche), lit la note trouvée, puis répond — et montre chaque étape', async () => {
    const { deps, journal } = vault([], { 'Persos/Aelis.md': 'Aelis est un homme volant.' });
    deps.search = async () => [{ relPath: 'Persos/Aelis.md', snippet: 'Aelis est un homme volant.' }];
    const { http, sent } = fakeServer([
      () => ({ text: toolCall('search', { query: 'homme volant' }) }),
      () => ({ text: toolCall('read_file', { path: 'Persos/Aelis.md' }) }),
      () => ({ text: say('C’est Aelis : [[Aelis]].') }),
    ]);
    const seen: EllieLiveProcess[] = [];
    const result = await runTurn(http, deps, { onProcess: (p) => seen.push(p) });

    expect(result.content).toBe('C’est Aelis : [[Aelis]].');
    expect(result.process?.steps.map((s) => [s.kind, s.status])).toEqual([
      ['vault_search', 'done'],
      ['vault_read', 'done'],
    ]);
    expect(result.process?.steps[0].label).toBe('🔎 Recherche : « homme volant » → 1 résultat');
    expect(result.process?.steps[0].entries).toEqual([{ path: 'Persos/Aelis.md' }]);
    expect(result.process?.steps[1].label).toBe('📄 Lecture : Persos/Aelis.md (26 caractères, complet)');
    expect(result.process?.steps[1].path).toBe('Persos/Aelis.md');
    // En direct : l'étape apparaît « en cours » AVANT son résultat.
    const firstRunning = seen.findIndex((p) => p.steps[0]?.status === 'running');
    const firstDone = seen.findIndex((p) => p.steps[0]?.status === 'done');
    expect(firstRunning).toBeGreaterThanOrEqual(0);
    expect(firstRunning).toBeLessThan(firstDone);
    // Le second tour reçoit le résultat de la recherche.
    expect(JSON.stringify(sent[1].body.messages)).toContain('Aelis est un homme volant');
    expect(journal.filter((e) => e.action === 'search' && e.decision === 'allow')).toHaveLength(1);
    // Les consignes d'outils sont ajoutées au prompt, même personnalisé.
    expect((sent[0].body.messages as { content: string }[])[0].content).toContain('CHERCHE dans le coffre');
  });

  it('ajoute les consignes d’outils à un prompt personnalisé qui n’en parle pas', async () => {
    const { deps } = vault();
    const { http, sent } = fakeServer([() => ({ text: say('Bonjour !') })]);
    await runTurn(http, deps, { settings: { ...DEFAULT_AI_CHAT, systemPrompt: 'Tu es Marnus.' } });
    const system = (sent[0].body.messages as { content: string }[])[0].content;
    expect(system.startsWith('Tu es Marnus.')).toBe(true);
    expect(system).toContain('OUTILS (lecture seule)');
    expect((sent[0].body.tools as { function: { name: string } }[]).map((t) => t.function.name)).toEqual(['list_files', 'read_file', 'search']);
  });

  it('refuse un résultat de recherche verrouillé, même si le moteur le renvoie', async () => {
    const { deps } = vault(['Privé'], { 'Public.md': 'x', 'Privé/secret.md': 'mot de passe' });
    deps.search = async () => [
      { relPath: 'Privé/secret.md', snippet: 'mot de passe' },
      { relPath: 'Public.md', snippet: 'x' },
    ];
    const { http, sent } = fakeServer([() => ({ text: toolCall('search', { query: 'mot' }) }), () => ({ text: say('ok') })]);
    const result = await runTurn(http, deps);
    const toolMessage = JSON.stringify(sent[1].body.messages);
    expect(toolMessage).toContain('Public.md');
    expect(toolMessage).not.toContain('Privé/secret.md');
    expect(toolMessage).not.toContain('mot de passe');
    expect(result.process?.steps[0].entries).toEqual([{ path: 'Public.md' }]);
  });

  it('la recherche riche du coffre ne LIT jamais une note verrouillée ni hors dossiers autorisés', async () => {
    const reads: string[] = [];
    const tree: VaultTreeNode[] = [
      { type: 'note', name: 'Public', relPath: 'Public.md', kind: 'markdown' } as VaultTreeNode,
      { type: 'folder', name: 'Privé', relPath: 'Privé', children: [{ type: 'note', name: 'secret', relPath: 'Privé/secret.md', kind: 'markdown' } as VaultTreeNode] } as VaultTreeNode,
      { type: 'folder', name: '.123ecriture', relPath: '.123ecriture', children: [{ type: 'note', name: 'prefs', relPath: '.123ecriture/preferences.json', kind: 'markdown' } as VaultTreeNode] } as VaultTreeNode,
    ];
    const files: Record<string, string> = { 'Public.md': 'un dragon visible', 'Privé/secret.md': 'dragon secret', '.123ecriture/preferences.json': 'dragon' };
    const search = createEllieVaultSearch(async () => ({ settings: enabled, locked: ['Privé'] }), {
      listTree: async () => tree,
      readNote: async (p) => {
        reads.push(p);
        return files[p];
      },
    });
    const hits = await search('dragon', 10);
    expect(hits.map((h) => h.relPath)).toEqual(['Public.md']);
    expect(reads).toEqual(['Public.md']);
    // Dossiers autorisés : seul « Public.md » est hors de « Autorisé ».
    const restricted = createEllieVaultSearch(async () => ({ settings: { ...enabled, allowedFolders: ['Autorisé'] }, locked: [] }), {
      listTree: async () => tree,
      readNote: async (p) => {
        reads.push(p);
        return files[p];
      },
    });
    expect(await restricted('dragon', 10)).toEqual([]);
  });

  it('respecte la permission « Interdit » sur la recherche', async () => {
    const { deps, journal } = vault();
    deps.load = async () => ({ settings: { ...enabled, permissions: { ...enabled.permissions, search: 'deny' } }, locked: [] });
    deps.search = async () => [{ relPath: 'A.md' }];
    const { http, sent } = fakeServer([() => ({ text: toolCall('search', { query: 'a' }) }), () => ({ text: say('Je ne peux pas chercher.') })]);
    const result = await runTurn(http, deps);
    expect(JSON.stringify(sent[1].body.messages)).toContain('Refusé');
    expect(result.process?.steps[0].status).toBe('denied');
    expect(journal.some((e) => e.action === 'search' && e.decision === 'deny')).toBe(true);
  });

  it(`s’arrête après ${ELLIE_MAX_TOOL_CALLS} appels d’outils puis répond sans outil`, async () => {
    const { deps } = vault([], { 'A.md': 'a' });
    const { http, sent } = fakeServer([
      ...Array.from({ length: 12 }, (_, n) => () => ({ text: toolCall('search', { query: `encore ${n}` }) })),
    ]);
    // Après la limite, le serveur factice « insiste » encore : le dernier tour n'a plus d'outils.
    const finalAnswer = say('Voici ce que j’ai.');
    let calls = 0;
    const capped: EllieHttp = {
      request: async (input) => {
        const res = await http.request(input);
        calls += 1;
        const body = JSON.parse(input.body ?? '{}') as { tools?: unknown };
        return body.tools ? res : { ...res, text: finalAnswer };
      },
    };
    const result = await runTurn(capped, deps);
    expect(result.process?.steps).toHaveLength(ELLIE_MAX_TOOL_CALLS);
    expect(calls).toBe(ELLIE_MAX_TOOL_CALLS + 1);
    expect(sent.at(-1)?.body.tools).toBeUndefined();
    expect(result.content).toBe('Voici ce que j’ai.');
    expect(JSON.stringify(sent.at(-1)?.body.messages)).toContain('limite de');
  });

  it('exécute au plus la limite d’appels même si le modèle en demande beaucoup d’un coup', async () => {
    const { deps } = vault([], { 'A.md': 'a' });
    const many = JSON.stringify({
      message: { content: '', tool_calls: Array.from({ length: 8 }, (_, n) => ({ function: { name: 'search', arguments: { query: `q${n}` } } })) },
    });
    const { http } = fakeServer([() => ({ text: many }), () => ({ text: say('fini') })]);
    const result = await runTurn(http, deps);
    expect(result.process?.steps).toHaveLength(ELLIE_MAX_TOOL_CALLS);
    expect(result.content).toBe('fini');
  });

  it('une interruption (Stop) entre deux outils arrête le tour', async () => {
    const { deps } = vault([], { 'A.md': 'a' });
    const ctrl = new AbortController();
    const two = JSON.stringify({
      message: { content: '', tool_calls: [{ function: { name: 'search', arguments: { query: 'a' } } }, { function: { name: 'search', arguments: { query: 'b' } } }] },
    });
    const { http } = fakeServer([() => ({ text: two })]);
    await expect(
      runTurn(http, deps, {
        signal: ctrl.signal,
        onProcess: (p) => {
          if (p.steps[0]?.status === 'done') ctrl.abort();
        },
      }),
    ).rejects.toThrow(/interrompue|Abort/i);
  });
});

describe('recherche web d’Ellie', () => {
  beforeEach(() => resetEllieCapabilityCache());

  it('n’expose pas web_search tant qu’elle est désactivée (défaut)', async () => {
    const { deps } = vault();
    const { http, sent } = fakeServer([() => ({ text: say('ok') })]);
    await runTurn(http, deps);
    expect((sent[0].body.tools as { function: { name: string } }[]).map((t) => t.function.name)).not.toContain('web_search');
    expect(JSON.stringify(sent[0].body.messages)).not.toContain('web_search : cherche sur le web');
    expect(ellieToolDefs(false).some((t) => t.name === 'web_search')).toBe(false);
  });

  it('la lance quand elle est activée, avec l’étape 🌐 et le résumé des sites', async () => {
    const { deps, journal } = vault();
    const settings: AiChatSettings = { ...DEFAULT_AI_CHAT, webSearch: 'duckduckgo' };
    const { http, sent, webSeen } = fakeServer(
      [() => ({ text: toolCall('web_search', { query: 'chute libre' }) }), () => ({ text: say('Selon exemple.fr…') })],
      () => DDG,
    );
    const result = await runTurn(http, deps, { settings });
    expect(webSeen).toEqual(['https://html.duckduckgo.com/html/']);
    expect((sent[0].body.tools as { function: { name: string } }[]).map((t) => t.function.name)).toContain('web_search');
    expect(result.process?.steps[0]).toMatchObject({ kind: 'web_search', label: '🌐 Recherche web : « chute libre »', detail: '1 résultat : exemple.fr' });
    expect(JSON.stringify(sent[1].body.messages)).toContain('Un extrait.');
    expect(journal.some((e) => e.path === 'web : chute libre' && e.decision === 'allow')).toBe(true);
  });

  it('n’active ni web ni outils pour l’ampoule (allowExtras: false)', async () => {
    const { deps } = vault();
    const settings: AiChatSettings = { ...DEFAULT_AI_CHAT, webSearch: 'duckduckgo', reasoning: true };
    const { http, sent } = fakeServer([() => ({ text: say('ok') })]);
    await runTurn(http, deps, { settings, allowExtras: false });
    expect((sent[0].body.tools as { function: { name: string } }[]).map((t) => t.function.name)).not.toContain('web_search');
    expect(sent[0].body.think).toBe(false);
  });

  it('rend une panne web lisible au modèle sans casser le tour', async () => {
    const { deps } = vault();
    const settings: AiChatSettings = { ...DEFAULT_AI_CHAT, webSearch: 'searxng', searxngUrl: 'http://searx.exemple.org' };
    const { http, sent } = fakeServer([() => ({ text: toolCall('web_search', { query: 'x' }) }), () => ({ text: say('Pas de web.') })]);
    const result = await runTurn(http, deps, { settings });
    // SearXNG en http hors réseau local : le garde réseau refuse la requête (rien n'est envoyé).
    expect(result.content).toBe('Pas de web.');
    expect(result.process?.steps[0].status).toBe('error');
    expect(JSON.stringify(sent[1].body.messages)).toContain('Échec de la recherche web');
  });
});

describe('raisonnement', () => {
  beforeEach(() => resetEllieCapabilityCache());

  it('demande think:true si activé, et garde la réflexion à part de la réponse', async () => {
    const { deps } = vault();
    const { http, sent } = fakeServer([
      () => ({ text: `{"message":{"thinking":"Voyons."}}\n{"message":{"content":"Réponse."}}\n` }),
    ]);
    const seen: EllieLiveProcess[] = [];
    const result = await runTurn(http, deps, { settings: { ...DEFAULT_AI_CHAT, reasoning: true }, onProcess: (p) => seen.push(p) });
    expect(sent[0].body.think).toBe(true);
    expect(result.content).toBe('Réponse.');
    expect(result.process?.reasoning).toBe('Voyons.');
    expect(seen.some((p) => p.reasoningLive)).toBe(true);
    expect(seen.at(-1)?.reasoningLive).toBe(false);
  });

  it('retombe sans réflexion si le modèle ne la gère pas (et s’en souvient)', async () => {
    const { deps } = vault();
    const thinkRefused = (s: Sent) =>
      s.body.think === true
        ? { status: 400, text: '{"error":"\\"qwen2.5:7b\\" does not support thinking"}' }
        : { text: say('Sans réflexion.') };
    const { http, sent } = fakeServer([thinkRefused]);
    const settings: AiChatSettings = { ...DEFAULT_AI_CHAT, reasoning: true };
    const first = await runTurn(http, deps, { settings });
    expect(first.content).toBe('Sans réflexion.');
    expect(first.notices.join(' ')).toMatch(/ne gère pas le raisonnement/);
    expect(sent.map((s) => s.body.think)).toEqual([true, false]);
    await runTurn(http, deps, { settings });
    expect(sent.map((s) => s.body.think)).toEqual([true, false, false]);
  });
});

describe('modèle sans tool calling natif : repli en texte', () => {
  beforeEach(() => resetEllieCapabilityCache());

  it('décode la ligne [OUTIL], exécute l’outil et répond', async () => {
    const { deps } = vault([], { 'Persos/Aelis.md': 'Aelis vole.' });
    deps.search = async () => [{ relPath: 'Persos/Aelis.md', snippet: 'Aelis vole.' }];
    const noTools = (s: Sent) =>
      s.body.tools
        ? { status: 400, text: '{"error":"registry.ollama.ai/library/gemma2 does not support tools"}' }
        : { text: say('Je regarde.\n[OUTIL] search {"query":"homme volant"}') };
    const { http, sent } = fakeServer([
      noTools,
      noTools,
      () => ({ text: say('C’est Aelis.') }),
    ]);
    const seenDeltas: string[] = [];
    const result = await runEllieTurn({
      settings: DEFAULT_AI_CHAT,
      gateway: enabled,
      history: [],
      userText: 'qui vole ?',
      includeNote: false,
      note: null,
      http,
      vault: deps,
      onDelta: (t) => seenDeltas.push(t),
    });
    expect(result.content).toBe('C’est Aelis.');
    expect(result.notices.join(' ')).toMatch(/pas d’outils natifs/);
    expect(result.process?.steps[0]).toMatchObject({ kind: 'vault_search', status: 'done', label: '🔎 Recherche : « homme volant » → 1 résultat' });
    // 1re requête (outils natifs, refusée) puis texte seul, avec le protocole dans le prompt.
    expect(sent[0].body.tools).toBeDefined();
    expect(sent[1].body.tools).toBeUndefined();
    expect((sent[1].body.messages as { content: string }[])[0].content).toContain('[OUTIL] nom_de_l_outil');
    expect(JSON.stringify(sent[2].body.messages)).toContain('Résultat de l’outil search');
    // La ligne d'appel n'est jamais montrée à l'écran.
    expect(seenDeltas.some((t) => t.includes('[OUTIL]'))).toBe(false);
  });

  it('se souvient du refus : le tour suivant part directement en mode texte', async () => {
    const { deps } = vault();
    const reply = (s: Sent) => (s.body.tools ? { status: 400, text: '{"error":"x does not support tools"}' } : { text: say('Bonjour.') });
    const { http, sent } = fakeServer([reply]);
    await runTurn(http, deps);
    const before = sent.length;
    await runTurn(http, deps);
    expect(sent.length - before).toBe(1);
    expect(sent.at(-1)?.body.tools).toBeUndefined();
  });

  it('analyse la ligne d’appel et masque son texte', () => {
    expect(parseTextToolCall('Je cherche.\n[OUTIL] read_file {"path":"A.md"}')).toEqual({
      call: { id: 'text_call', name: 'read_file', arguments: { path: 'A.md' } },
      before: 'Je cherche.',
    });
    expect(parseTextToolCall('[OUTIL] list_files')?.call).toMatchObject({ name: 'list_files', arguments: {} });
    expect(parseTextToolCall('[OUTIL] search {pas du json}')?.call.arguments).toEqual({});
    expect(parseTextToolCall('Pas d’appel ici.')).toBeNull();
    expect(stripTextToolCall('Voyons\n[OUTIL] search {"query":"x"}')).toBe('Voyons');
    expect(buildEllieToolsPrompt({ web: true, mode: 'text' })).toContain('[OUTIL]');
    expect(buildEllieToolsPrompt({ web: false, mode: 'native' })).not.toContain('[OUTIL]');
    expect(buildEllieToolsPrompt({ web: false, mode: 'native' })).not.toContain('web_search');
  });
});
