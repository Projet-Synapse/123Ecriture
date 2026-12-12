import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_AI_GATEWAY, type AiGatewaySettings } from './aiPolicy';
import { resetEllieCapabilityCache, runEllieTurn } from './ellieChat';
import { parseOpenAiSseLine, parseServerEvents, streamEllieChat, type EllieHttp } from './ellieClient';
import {
  applyServerEvent,
  ELLIE_SERVER_STEPS_MAX,
  emptyLiveProcess,
  liveHeadline,
  processSummary,
  statusIcon,
  stepForCall,
  finishStep,
  toStoredProcess,
  withErrorStep,
  type EllieLiveProcess,
  type EllieStep,
} from './ellieProcess';
import { getEllieRuntimeSnapshot, resetEllieRuntime, startEllieTurn, type EllieConversationPersistence } from './ellieRuntime';
import { DEFAULT_AI_CHAT, type AiChatSettings } from './ellieSettings';
import { newConversation, parseEllieConversations, type EllieConversation } from './ellieStore';
import type { McpDeps } from './mcpCore';

// Démarche EN DIRECT : l'ordre et l'état des étapes pendant le flux (raisonnement,
// appel d'outil en cours de rédaction, outil exécuté, réponse), les événements du
// serveur (Open WebUI) et les erreurs visibles.

const enabled: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY, enabled: true };
const owui: AiChatSettings = { ...DEFAULT_AI_CHAT, provider: 'openai', baseUrl: 'http://owui.local:3000', model: 'murphy' };

const FILES: Record<string, string> = { 'Persos/Aelis.md': 'Aelis vole.', 'Privé/journal.md': 'SECRET-PRIVE' };

function vault(locked: string[] = []): McpDeps {
  return {
    load: async () => ({ settings: enabled, locked }),
    listFiles: async () => Object.keys(FILES),
    readFile: async (p) => {
      if (!(p in FILES)) throw new Error('missing');
      return FILES[p];
    },
    log: () => undefined,
  };
}

const sse = (obj: unknown) => 'data: ' + JSON.stringify(obj);
const chunk = (delta: Record<string, unknown>, finish: string | null = null) => sse({ choices: [{ delta, finish_reason: finish }] });
const DONE = 'data: [DONE]';

// Un serveur qui streame les lignes de chaque requête, une par une.
function sseServer(rounds: string[][], trace: string[] = []) {
  let n = 0;
  const http: EllieHttp = {
    request: async () => ({ ok: false, status: 500, text: 'streamLines attendu' }),
    streamLines: async (_input, onLine) => {
      const lines = rounds[Math.min(n, rounds.length - 1)];
      n += 1;
      trace.push('requête ' + n);
      for (const [i, line] of lines.entries()) {
        trace.push('ligne ' + n + '.' + (i + 1));
        onLine(line);
        await Promise.resolve();
      }
      return { ok: true, status: 200, text: '' };
    },
  };
  return http;
}

function run(http: EllieHttp, locked: string[] = []) {
  const snapshots: EllieLiveProcess[] = [];
  const result = runEllieTurn({
    settings: owui,
    gateway: enabled,
    history: [],
    userText: 'Parle-moi d’Aelis',
    includeNote: false,
    note: null,
    http,
    vault: vault(locked),
    onProcess: (p) => snapshots.push(p),
  });
  return { result, snapshots };
}

const firstIndex = (snaps: EllieLiveProcess[], test: (s: EllieLiveProcess) => boolean) => snaps.findIndex(test);

beforeEach(() => resetEllieCapabilityCache());

//////// Fil du temps : ce que voit l'utilisatrice pendant le chargement ////////

describe('démarche en direct — ordre et état des étapes', () => {
  const round1 = [
    chunk({ reasoning_content: 'Je dois regarder la note d’Aelis.' }),
    chunk({ tool_calls: [{ index: 0, id: 'c1', function: { name: 'read_file', arguments: '' } }] }),
    chunk({ tool_calls: [{ index: 0, function: { arguments: '{"path":"Persos/Aelis.md"}' } }] }, 'tool_calls'),
    DONE,
  ];
  const round2 = [chunk({ content: 'Aelis ' }), chunk({ content: 'vole.' }, 'stop'), DONE];

  it('attend → réfléchit → prépare l’appel → consulte → analyse → écrit', async () => {
    const { result, snapshots } = run(sseServer([round1, round2]));
    const out = await result;
    expect(out.content).toBe('Aelis vole.');
    const phases = snapshots.map((s) => s.phase).filter((p, i, all) => p !== all[i - 1]);
    const order = ['waiting', 'thinking', 'calling', 'tool', 'analyzing', 'writing'];
    let from = 0;
    for (const phase of order) {
      const at = phases.indexOf(phase as EllieLiveProcess['phase'], from);
      expect(at, 'phase ' + phase + ' dans ' + phases.join(' > ')).toBeGreaterThanOrEqual(from);
      from = at;
    }
  });

  it('l’appel d’outil apparaît AVANT son exécution, nom puis arguments, puis devient « terminé »', async () => {
    const trace: string[] = [];
    const { result, snapshots } = run(sseServer([round1, round2], trace));
    const out = await result;
    const preName = firstIndex(snapshots, (s) => s.phase === 'calling' && s.steps[0]?.liveLabel === '📄 Lit une note…');
    expect(firstIndex(snapshots, (s) => s.phase === 'calling' && s.steps[0]?.liveLabel === '📂 Liste la racine du coffre')).toBe(-1);
    const preArgs = firstIndex(snapshots, (s) => s.phase === 'calling' && s.steps[0]?.liveLabel === '📄 Lit la note Persos/Aelis.md');
    const running = firstIndex(snapshots, (s) => s.phase === 'tool' && s.steps[0]?.status === 'running');
    const done = firstIndex(snapshots, (s) => s.steps[0]?.status === 'done');
    expect([preName, preArgs, running, done].every((i) => i >= 0)).toBe(true);
    expect(preName).toBeLessThan(preArgs);
    expect(preArgs).toBeLessThan(running);
    expect(running).toBeLessThan(done);
    expect(snapshots[preName].steps[0]).toMatchObject({ id: 's1', status: 'running', kind: 'vault_read' });
    expect(snapshots[done].steps[0].label).toBe('📄 Lecture : Persos/Aelis.md (11 caractères, complet)');
    expect(snapshots[done].steps[0].liveLabel).toBeUndefined();
    // Jamais réordonnée ni dupliquée : une seule étape, même id, du début à la fin.
    for (const s of snapshots.filter((x) => x.steps.length > 0)) expect(s.steps.map((x) => x.id)).toEqual(['s1']);
    expect(trace.indexOf('requête 2')).toBeGreaterThan(trace.indexOf('ligne 1.3'));
    expect(out.process?.steps[0].liveLabel).toBeUndefined();
    expect(out.process?.reasoning).toContain('note d’Aelis');
  });

  it('list_files annoncé sans arguments : étiquette neutre, pas « racine du coffre »', async () => {
    const lines = [
      chunk({ tool_calls: [{ index: 0, id: 'c1', function: { name: 'list_files', arguments: '' } }] }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: '{"folder":"Persos"}' } }] }, 'tool_calls'),
      DONE,
    ];
    const { result, snapshots } = run(sseServer([lines, round2]));
    await result;
    const calling = snapshots.filter((s) => s.phase === 'calling').map((s) => s.steps[0]?.liveLabel);
    expect(calling).toEqual(['📂 Liste un dossier…', '📂 Liste le dossier Persos']);
  });

  it('le raisonnement est visible pendant qu’il arrive, puis conservé', async () => {
    const { result, snapshots } = run(sseServer([round1, round2]));
    await result;
    const live = snapshots.find((s) => s.reasoningLive);
    expect(live).toMatchObject({ phase: 'thinking', reasoning: 'Je dois regarder la note d’Aelis.' });
    expect(snapshots.at(-1)?.reasoningLive).toBe(false);
    expect(snapshots.at(-1)?.reasoning).toContain('Aelis');
  });

  it('un refus 🔒 apparaît comme étape refusée, avec la raison, sans le contenu', async () => {
    const denied = [
      chunk({ tool_calls: [{ index: 0, id: 'c1', function: { name: 'read_file', arguments: '{"path":"Privé/journal.md"}' } }] }, 'tool_calls'),
      DONE,
    ];
    const { result, snapshots } = run(sseServer([denied, round2]), ['Privé']);
    const out = await result;
    const last = snapshots.at(-1)!;
    expect(last.steps[0]).toMatchObject({ status: 'denied', denial: 'locked' });
    expect(statusIcon(last.steps[0].status, last.steps[0].denial)).toBe('🔒');
    expect(JSON.stringify(snapshots) + JSON.stringify(out.process)).not.toContain('SECRET-PRIVE');
    expect(processSummary(out.process!)).toBe('1 étape (1 refus)');
  });

  it('un appel écrit en texte (<tool_call>) passe par « prépare un appel », sans le montrer comme réponse', async () => {
    const text = [chunk({ content: 'Je regarde : ' }), chunk({ content: '<tool_call>{"name":"read_file","arguments":{"path":"Persos/Aelis.md"}}</tool_call>' }, 'stop'), DONE];
    const { result, snapshots } = run(sseServer([text, round2]));
    const out = await result;
    expect(out.content).toBe('Aelis vole.');
    expect(snapshots.some((s) => s.phase === 'calling')).toBe(true);
    expect(out.process?.steps[0]).toMatchObject({ kind: 'vault_read', status: 'done' });
  });
});

//////// Outil SERVEUR (Open WebUI) //////////////////////////////////////////

describe('événements du serveur (Open WebUI) affichés comme étapes', () => {
  const source = {
    source: { name: 'murphy_outil' },
    document: ['SECRET-CONTENU-DE-L-OUTIL'],
    metadata: [{ source: 'murphy_outil', parameters: { query: 'aube', limit: 3 } }],
    tool_result: true,
  };

  it('parseServerEvents : sources d’outil, statut, enveloppes d’événement, cadre de socket', () => {
    expect(parseServerEvents({ sources: [source] })).toEqual([
      { kind: 'source', key: 'src-murphy_outil', label: 'murphy_outil', detail: 'query : aube, limit : 3', tool: true },
    ]);
    const status = { type: 'status', data: { action: 'web_search', description: 'Recherche de {{searchQuery}}', searchQuery: 'aube', done: false } };
    const expected = [{ kind: 'status', key: 'web_search', label: 'Recherche de aube', done: false, error: false }];
    expect(parseServerEvents(status)).toEqual(expected);
    expect(parseServerEvents({ event: status })).toEqual(expected);
    expect(parseServerEvents({ chat_id: 'c', session_id: 's', data: status })).toEqual(expected);
    expect(parseServerEvents({ status: { action: 'knowledge_search', done: true } })).toEqual([
      { kind: 'status', key: 'knowledge_search', label: 'Recherche dans les connaissances', done: true, error: false },
    ]);
    expect(parseServerEvents({ type: 'status', data: { description: 'x', hidden: true } })).toEqual([]);
    expect(parseServerEvents({ type: 'status', data: { action: 'tool_connection', description: 'Échec', error: true, done: true } })[0]).toMatchObject({ error: true, done: true });
    expect(parseServerEvents({ type: 'source', data: { source: { name: 'doc.pdf' }, document: ['a', 'b'], metadata: [{}] } })).toEqual([
      { kind: 'source', key: 'src-doc.pdf', label: 'doc.pdf', detail: '2 extraits', tool: false },
    ]);
  });

  it('un fragment ordinaire (choices) ne produit aucun événement serveur', () => {
    expect(parseServerEvents({ choices: [{ delta: { content: 'x' } }], id: 'c', model: 'm' })).toEqual([]);
    expect(parseOpenAiSseLine(chunk({ content: 'x' }))).toEqual({ content: 'x', thinking: '', toolCalls: [] });
    const parsed = parseOpenAiSseLine(sse({ sources: [source] }));
    expect(parsed).toMatchObject({ content: '', serverEvents: [{ kind: 'source', tool: true }] });
  });

  it('étapes « Outil serveur » en direct, puis conservées ; jamais le contenu de l’outil', async () => {
    const lines = [
      sse({ sources: [source] }),
      sse({ type: 'status', data: { action: 'web_search', description: 'Recherche web', done: false } }),
      chunk({ content: 'Réponse ' }),
      sse({ type: 'status', data: { action: 'web_search', description: 'Recherche web', done: true } }),
      chunk({ content: 'finale.' }, 'stop'),
      DONE,
    ];
    const { result, snapshots } = run(sseServer([lines]));
    const out = await result;
    const first = snapshots.find((s) => s.steps.some((x) => x.id === 'srv-src-murphy_outil'));
    expect(first?.steps[0]).toMatchObject({ kind: 'server', status: 'done', label: '🛰 Outil serveur : murphy_outil', detail: 'query : aube, limit : 3' });
    const web = snapshots.filter((s) => s.steps.some((x) => x.id === 'srv-web_search'));
    expect(web[0].steps.find((x) => x.id === 'srv-web_search')?.status).toBe('running');
    expect(web.at(-1)?.steps.find((x) => x.id === 'srv-web_search')?.status).toBe('done');
    expect(out.process?.steps.filter((s) => s.id === 'srv-web_search')).toHaveLength(1);
    expect(out.process?.steps.map((s) => s.kind)).toEqual(['server', 'server']);
    expect(JSON.stringify(out.process)).not.toContain('SECRET-CONTENU');
    expect(out.content).toBe('Réponse finale.');
  });

  it('un statut serveur jamais clos n’est pas enregistré comme « interrompu »', async () => {
    const lines = [sse({ type: 'status', data: { action: 'web_search', description: 'Recherche web', done: false } }), chunk({ content: 'ok' }, 'stop'), DONE];
    const out = await run(sseServer([lines])).result;
    expect(out.process?.steps[0]).toMatchObject({ kind: 'server', status: 'done' });
  });

  it('plafonne le nombre d’étapes serveur', () => {
    let steps: EllieStep[] = [];
    for (let i = 0; i < ELLIE_SERVER_STEPS_MAX + 5; i += 1) steps = applyServerEvent(steps, { kind: 'status', key: 'k' + i, label: 'étape ' + i, done: true, error: false });
    expect(steps).toHaveLength(ELLIE_SERVER_STEPS_MAX);
    steps = applyServerEvent(steps, { kind: 'status', key: 'k0', label: 'étape 0', done: false, error: true });
    expect(steps[0].status).toBe('error');
  });
});

//////// Client : l'appel d'outil est annoncé pendant le flux //////////////////

describe('streamEllieChat — appels d’outils annoncés en cours de flux', () => {
  it('onToolCalls dès que le nom est connu, puis quand les arguments sont complets', async () => {
    const lines = [
      chunk({ tool_calls: [{ index: 0, id: 'a', function: { name: 'search', arguments: '' } }] }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: '{"query":"au' } }] }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: 'be"}' } }] }),
      DONE,
    ];
    const seen: string[] = [];
    const events: string[] = [];
    const http = sseServer([lines], events);
    const result = await streamEllieChat(owui, [{ role: 'user', content: 'x' }], {
      http,
      onToolCalls: (calls) =>
        seen.push(events.at(-1) + ' ' + calls.map((c) => c.name + '(' + (typeof c.arguments.__raw === 'string' ? '…' : JSON.stringify(c.arguments)) + ')').join()),
    });
    expect(seen).toEqual(['ligne 1.1 search({})', 'ligne 1.2 search(…)', 'ligne 1.3 search({"query":"aube"})']);
    expect(result.toolCalls[0].arguments).toEqual({ query: 'aube' });
  });
});

//////// Pures : en-tête, icônes, résumé, erreur ////////////////////////////

describe('ellieProcess — état affiché', () => {
  it('liveHeadline dit ce que fait l’assistant', () => {
    const steps = (kind: EllieStep['kind']): EllieStep[] => [{ id: 's1', kind, label: 'x', status: 'running' }];
    expect(liveHeadline('Murphy', { phase: 'waiting', steps: [] })).toBe('Murphy attend la réponse du serveur…');
    expect(liveHeadline('Murphy', { phase: 'thinking', steps: [] })).toBe('Murphy réfléchit…');
    expect(liveHeadline('Murphy', { phase: 'calling', steps: [] })).toBe('Murphy prépare un appel d’outil…');
    expect(liveHeadline('Murphy', { phase: 'tool', steps: steps('vault_read') })).toBe('Murphy consulte le coffre…');
    expect(liveHeadline('L’Assistant', { phase: 'tool', steps: steps('web_search') })).toBe('L’Assistant cherche sur le web…');
    expect(liveHeadline('Murphy', { phase: 'tool', steps: steps('server') })).toBe('Murphy attend un outil du serveur…');
    expect(liveHeadline('Murphy', { phase: 'analyzing', steps: [] })).toBe('Murphy analyse les résultats…');
    expect(liveHeadline('Murphy', { phase: 'writing', steps: [] })).toBe('Murphy écrit…');
    expect(emptyLiveProcess().phase).toBe('waiting');
  });

  it('libellés à l’actif en cours, libellé de résultat à la fin', () => {
    expect(stepForCall('s1', 'read_file', { path: 'A/B.md' }).liveLabel).toBe('📄 Lit la note A/B.md');
    expect(stepForCall('s2', 'list_files', { folder: 'A' }).liveLabel).toBe('📂 Liste le dossier A');
    expect(stepForCall('s3', 'list_files', {}).liveLabel).toBe('📂 Liste la racine du coffre');
    expect(stepForCall('s4', 'search', { query: 'homme volant' }).liveLabel).toBe('🔎 Cherche « homme volant » dans le coffre');
    expect(stepForCall('s5', 'web_search', { query: 'dragon' }).liveLabel).toBe('🌐 Cherche « dragon » sur le web');
    const done = finishStep(stepForCall('s1', 'read_file', { path: 'A/B.md' }), 'read_file', { path: 'A/B.md' }, { text: 'abc', isError: true });
    expect(done.liveLabel).toBeUndefined();
    const stored = toStoredProcess({ steps: [stepForCall('s1', 'read_file', { path: 'A/B.md' })] });
    expect(stored?.steps[0].liveLabel).toBeUndefined();
    expect(stored?.steps[0]).toMatchObject({ status: 'error', detail: 'interrompu' });
  });

  it('icônes : 🔒 verrouillé, ⛔ refusé par la passerelle, ⚠️ erreur', () => {
    expect(statusIcon('denied')).toBe('🔒');
    expect(statusIcon('denied', 'locked')).toBe('🔒');
    expect(statusIcon('denied', 'outside')).toBe('⛔');
    expect(statusIcon('denied', 'permission')).toBe('⛔');
    expect(statusIcon('error')).toBe('⚠️');
    expect(statusIcon('running')).toBe('⏳');
  });

  it('résumé : refus et erreurs comptés', () => {
    const base = { id: 'x', kind: 'other' as const, label: 'l' };
    expect(processSummary({ steps: [{ ...base, status: 'done' }, { ...base, status: 'denied' }, { ...base, status: 'error' }, { ...base, status: 'error' }], reasoning: 'r' })).toBe(
      '4 étapes (1 refus, 2 erreurs) + réflexion',
    );
    expect(processSummary({ steps: [{ ...base, status: 'done' }] })).toBe('1 étape');
  });

  it('withErrorStep ajoute une étape d’erreur visible et enregistrable', () => {
    const next = withErrorStep({ steps: [{ id: 's1', kind: 'vault_read', label: 'x', status: 'done' }], reasoning: 'hmm' }, 'Serveur IA HTTP 502 : bad gateway');
    expect(next.steps.at(-1)).toMatchObject({ status: 'error', label: '🛑 Erreur : la réponse s’est arrêtée', detail: 'Serveur IA HTTP 502 : bad gateway' });
    expect(toStoredProcess(next)?.steps.at(-1)?.detail).toBe('Serveur IA HTTP 502 : bad gateway');
  });
});

//////// Runtime : une erreur reste visible dans la démarche ////////////////////

describe('runtime — erreur visible', () => {
  afterEach(() => resetEllieRuntime());

  it('une réponse en échec garde une étape d’erreur, et expose le moment de départ', async () => {
    const base = newConversation(new Date('2026-01-01T00:00:00.000Z'));
    const conversation: EllieConversation = {
      ...base,
      id: 'conv-err',
      title: 't',
      updatedAt: '2026-01-01T00:00:00.000Z',
      messages: [{ id: 'u1', role: 'user', content: 'Bonjour', at: '2026-01-01T00:00:00.000Z' }],
    };
    const writes: string[] = [];
    const persist: EllieConversationPersistence = { read: async () => writes.at(-1) ?? '[]', write: async (t) => void writes.push(t) };
    const started = Date.now();
    const ok = startEllieTurn({
      conversation,
      settings: owui,
      gateway: enabled,
      history: [],
      userText: 'Bonjour',
      includeNote: false,
      note: null,
      http: { request: async () => ({ ok: false, status: 502, text: 'bad gateway' }) },
      vault: vault(),
      persist,
    });
    expect(ok).toBe(true);
    expect(getEllieRuntimeSnapshot().startedAt).toBeGreaterThanOrEqual(started);
    expect(getEllieRuntimeSnapshot().process.phase).toBe('waiting');
    for (let i = 0; i < 100 && getEllieRuntimeSnapshot().busy; i += 1) await new Promise((r) => setTimeout(r, 10));
    expect(getEllieRuntimeSnapshot().busy).toBe(false);
    expect(getEllieRuntimeSnapshot().startedAt).toBeNull();
    expect(getEllieRuntimeSnapshot().error).toContain('502');
    const saved = parseEllieConversations(writes.at(-1));
    const reply = saved[0].messages.at(-1);
    expect(reply?.status).toBe('interrupted');
    expect(reply?.process?.steps.at(-1)).toMatchObject({ status: 'error', detail: expect.stringContaining('502') });
  });
});
