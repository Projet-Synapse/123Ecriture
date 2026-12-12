import { beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_AI_GATEWAY, type AiGatewaySettings, type AiJournalEntry } from './aiPolicy';
import type { EllieHttp } from './ellieClient';
import { resetEllieCapabilityCache, runEllieTurn } from './ellieChat';
import { ELLIE_LIST_DEFAULT_DEPTH, ELLIE_TOOL_LIST_MAX, ELLIE_TOOL_READ_MAX_CHARS } from './ellieVault';
import { DEFAULT_AI_CHAT, type AiChatSettings } from './ellieSettings';
import type { McpDeps } from './mcpCore';

// Enquête Murphy / Open WebUI : « texte qui finit par « : » puis rien ».
const FILES: Record<string, string> = {
  "0. ⚙️ BASE/Règles.md": 'SECRET-REGLES',
  "2. 🧑 L'HOMME VOLANT/Intrigue.md": 'SECRET-INTRIGUE',
  "2. 🧑 L'HOMME VOLANT/🌍 WORLDBUILDING/Monde.md": 'SECRET-MONDE',
  'Privé/x.md': 'SECRET-PRIVE',
};

function gw(extra: Partial<AiGatewaySettings> = {}): AiGatewaySettings {
  return { ...DEFAULT_AI_GATEWAY, enabled: true, ...extra };
}
function vault(settings: AiGatewaySettings) {
  const journal: AiJournalEntry[] = [];
  const deps: McpDeps = {
    load: async () => ({ settings, locked: [] }),
    listFiles: async () => Object.keys(FILES),
    readFile: async (p) => {
      if (!(p in FILES)) throw new Error('missing');
      return FILES[p];
    },
    log: (e) => journal.push(e),
    maxReadChars: ELLIE_TOOL_READ_MAX_CHARS,
    maxListed: ELLIE_TOOL_LIST_MAX,
    listDepthDefault: ELLIE_LIST_DEFAULT_DEPTH,
  };
  return { deps, journal };
}

const owui: AiChatSettings = { ...DEFAULT_AI_CHAT, provider: 'openai', baseUrl: 'http://192.168.1.45:3000', model: 'murphy' };
const sse = (...chunks: unknown[]) => chunks.map((c) => 'data: ' + JSON.stringify(c)).join('\n\n') + '\n\ndata: [DONE]\n';
const delta = (d: Record<string, unknown>, finish: string | null = null) => ({ choices: [{ index: 0, delta: d, finish_reason: finish }] });

function server(script: string[]) {
  const sent: { url: string; body: any }[] = [];
  const http: EllieHttp = {
    request: async ({ url, body }) => {
      sent.push({ url, body: JSON.parse(body ?? '{}') });
      return { ok: true, status: 200, text: script[Math.min(sent.length - 1, script.length - 1)] };
    },
  };
  return { http, sent };
}

type Out = { shown: string; final: string; steps: string[]; requests: number; executed: number; journal: string[]; notices: string[] };
async function run(script: string[], settings: AiGatewaySettings = gw(), chat: AiChatSettings = owui): Promise<Out> {
  const { deps, journal } = vault(settings);
  const { http, sent } = server(script);
  const shownLog: string[] = [];
  const result = await runEllieTurn({
    settings: chat, gateway: settings, history: [], userText: 'regarde mon dossier', includeNote: false, note: null,
    http, vault: deps, onDelta: (t) => shownLog.push(t),
  });
  const steps = (result.process?.steps ?? []).map((s) => s.status + ' | ' + s.label + ' | ' + (s.detail ?? ''));
  return { shown: shownLog.at(-1) ?? '', final: result.content, steps, requests: sent.length, executed: journal.length, journal: journal.map((j) => j.decision + ':' + j.path + ':' + j.reason), notices: result.notices ?? [] };
}
const FOLLOW = sse(delta({ content: 'Voilà.' }, 'stop'));
const show = (_name: string, _o: Out) => undefined;

describe('Murphy : tours', () => {
  beforeEach(() => resetEllieCapabilityCache());

  it('A1 tool_calls natifs OpenAI : id seulement au 1er fragment (norme OpenAI / Open WebUI)', async () => {
    const o = await run([
      sse(delta({ content: 'Aller regarder :' }), delta({ tool_calls: [{ index: 0, id: 'call_abc', type: 'function', function: { name: 'list_files', arguments: '' } }] }),
        delta({ tool_calls: [{ index: 0, function: { arguments: '{"folder":' } }] }), delta({ tool_calls: [{ index: 0, function: { arguments: '"0. ⚙️ BASE"}' } }] }), delta({}, 'tool_calls')),
      FOLLOW]);
    show('A1', o);
    expect(o.steps[0]).toContain('0. ⚙️ BASE'); expect(o.journal[0]).toContain('allow:0. ⚙️ BASE');
  });
  it('A2 même chose, id répété à chaque fragment', async () => {
    const o = await run([
      sse(delta({ content: 'Aller regarder :' }), delta({ tool_calls: [{ index: 0, id: 'call_abc', function: { name: 'list_files', arguments: '' } }] }),
        delta({ tool_calls: [{ index: 0, id: 'call_abc', function: { arguments: '{"folder":' } }] }), delta({ tool_calls: [{ index: 0, id: 'call_abc', function: { arguments: '"0. ⚙️ BASE"}' } }] }), delta({}, 'tool_calls')),
      FOLLOW]);
    show('A2', o);
    expect(o.steps[0]).toContain('0. ⚙️ BASE');
  });
  it('A3 id vide ("") sur les fragments suivants', async () => {
    const o = await run([
      sse(delta({ tool_calls: [{ index: 0, id: 'call_abc', function: { name: 'read_file', arguments: '' } }] }),
        delta({ tool_calls: [{ index: 0, id: '', function: { arguments: '{"path":"0. ⚙️ BASE/Règles.md"}' } }] }), delta({}, 'tool_calls')),
      FOLLOW]);
    show('A3', o);
    expect(o.steps[0]).toContain('Règles.md'); expect(o.steps[0]).not.toMatch(/manquant/);
  });
  it('A4 aucun id, aucun index, nom puis arguments', async () => {
    const o = await run([
      sse(delta({ tool_calls: [{ function: { name: 'read_file', arguments: '' } }] }),
        delta({ tool_calls: [{ function: { arguments: '{"path":"0. ⚙️ BASE/Règles.md"}' } }] }), delta({}, 'tool_calls')),
      FOLLOW]);
    show('A4', o);
    expect(o.steps[0]).toContain('Règles.md');
  });
  it('A5 appel complet en un seul fragment, sans id', async () => {
    const o = await run([sse(delta({ tool_calls: [{ index: 0, function: { name: 'read_file', arguments: '{"path":"0. ⚙️ BASE/Règles.md"}' } }] }), delta({}, 'tool_calls')), FOLLOW]);
    show('A5', o);
    expect(o.steps[0]).toContain('Règles.md');
  });
  it('A6 deux appels parallèles, id au 1er fragment seulement', async () => {
    const o = await run([
      sse(delta({ tool_calls: [{ index: 0, id: 'c0', function: { name: 'read_file', arguments: '' } }] }),
        delta({ tool_calls: [{ index: 0, function: { arguments: '{"path":"0. ⚙️ BASE/Règles.md"}' } }] }),
        delta({ tool_calls: [{ index: 1, id: 'c1', function: { name: 'list_files', arguments: '' } }] }),
        delta({ tool_calls: [{ index: 1, function: { arguments: '{}' } }] }), delta({}, 'tool_calls')),
      FOLLOW]);
    show('A6', o);
    expect(o.steps).toHaveLength(2); expect(o.steps[0]).toContain('Règles.md'); expect(o.steps[0]).not.toMatch(/manquant/);
  });
  it('A7 finish_reason tool_calls, arguments jamais complétés (JSON tronqué)', async () => {
    const o = await run([
      sse(delta({ content: 'Tester l’accès direct :' }), delta({ tool_calls: [{ index: 0, id: 'c0', function: { name: 'read_file', arguments: '{"path":"0. ⚙' } }] }), delta({}, 'tool_calls')),
      FOLLOW]);
    show('A7', o);
    expect(o.steps[0]).toMatch(/illisibles/);
  });
  it('A8 appel dans choices[0].message.tool_calls (pas dans delta)', async () => {
    const o = await run([
      sse(delta({ content: 'Aller regarder :' }), { choices: [{ index: 0, message: { role: 'assistant', content: '', tool_calls: [{ id: 'c0', function: { name: 'list_files', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] }),
      FOLLOW]);
    show('A8', o);
    expect(o.steps).toHaveLength(1); expect(o.final).toBe('Voilà.');
  });
  it('A9 réponse JSON non streamée (stream ignoré par le serveur)', async () => {
    const o = await run([JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Aller regarder :', tool_calls: [{ id: 'c0', function: { name: 'list_files', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] }), FOLLOW]);
    show('A9', o);
    expect(o.steps).toHaveLength(1); expect(o.final).toBe('Voilà.');
  });
  it('B1 <tool_call> Hermes/Qwen après le texte (mode natif)', async () => {
    const o = await run([sse(delta({ content: 'Aller regarder :\n<tool_call>\n{"name":"list_files","arguments":{}}\n</tool_call>' }, 'stop')), FOLLOW]);
    show('B1', o);
    expect(o.steps).toHaveLength(1); expect(o.notices.join()).toMatch(/en texte/);
  });
  it('B2 <tool_call> seul (sans texte)', async () => {
    const o = await run([sse(delta({ content: '<tool_call>{"name":"list_files","arguments":{}}</tool_call>' }, 'stop')), FOLLOW]);
    show('B2', o);
    expect(o.steps).toHaveLength(1);
  });
  it('B3 <tool_call> fragmenté token par token', async () => {
    const parts = ['Aller regarder :\n', '<tool', '_call>', '{"name":"list_files",', '"arguments":{}}', '</tool_call>'];
    const o = await run([sse(...parts.map((p) => delta({ content: p })), delta({}, 'stop')), FOLLOW]);
    show('B3', o);
    expect(o.steps).toHaveLength(1);
  });
  it('C1 bloc json après le texte', async () => {
    const o = await run([sse(delta({ content: 'Aller regarder :\n```json\n{\"name\":\"list_files\",\"arguments\":{}}\n```' }, 'stop')), FOLLOW]);
    show('C1', o);
    expect(o.steps).toHaveLength(1);
  });
  it('C2 bloc json seul', async () => {
    const o = await run([sse(delta({ content: '```json\n{\"name\":\"list_files\",\"arguments\":{}}\n```' }, 'stop')), FOLLOW]);
    show('C2', o);
    expect(o.steps).toHaveLength(1);
  });
  it('D1 ligne [OUTIL] en mode natif', async () => {
    const o = await run([sse(delta({ content: 'Aller regarder :\n[OUTIL] list_files {}' }, 'stop')), FOLLOW]);
    show('D1', o);
    expect(o.steps).toHaveLength(1);
  });
  it('E1 nom d’outil inconnu en natif', async () => {
    const o = await run([sse(delta({ content: 'Aller regarder :' }), delta({ tool_calls: [{ index: 0, id: 'c0', function: { name: 'consulter', arguments: '{"cible":"x"}' } }] }, 'tool_calls')), FOLLOW]);
    show('E1', o);
    expect(o.steps[0]).toMatch(/^error .*inconnu/);
  });
  it('F1 chemin sans variation selector (⚙ au lieu de ⚙️) avec dossiers autorisés : accepté', async () => {
    const o = await run([sse(delta({ tool_calls: [{ index: 0, id: 'c0', function: { name: 'list_files', arguments: JSON.stringify({ folder: '0. ⚙ BASE' }) } }] }, 'tool_calls')), FOLLOW],
      gw({ allowedFolders: ['0. ⚙️ BASE', "2. 🧑 L'HOMME VOLANT"] }));
    show('F1', o);
    // Graphie approchée acceptée (normalisation des chemins) : le dossier réel est listé.
    expect(o.steps[0]).toMatch(/^done.*0\. ⚙️ BASE/);
  });
  it('F2 apostrophe typographique ’ vs droite, dossiers autorisés : accepté', async () => {
    const o = await run([sse(delta({ tool_calls: [{ index: 0, id: 'c0', function: { name: 'read_file', arguments: JSON.stringify({ path: '2. 🧑 L’HOMME VOLANT/Intrigue.md' }) } }] }, 'tool_calls')), FOLLOW],
      gw({ allowedFolders: ['0. ⚙️ BASE', "2. 🧑 L'HOMME VOLANT"] }));
    show('F2', o);
    expect(o.steps[0]).toMatch(/^done.*L'HOMME VOLANT\/Intrigue\.md/);
  });
  it('F3 chemin exact, dossiers autorisés', async () => {
    const o = await run([sse(delta({ tool_calls: [{ index: 0, id: 'c0', function: { name: 'read_file', arguments: JSON.stringify({ path: "2. 🧑 L'HOMME VOLANT/🌍 WORLDBUILDING/Monde.md" }) } }] }, 'tool_calls')), FOLLOW],
      gw({ allowedFolders: ['0. ⚙️ BASE', "2. 🧑 L'HOMME VOLANT"] }));
    show('F3', o);
    expect(o.steps[0]).toMatch(/^done/);
  });
  it('F4 list_files racine avec dossiers autorisés', async () => {
    const o = await run([sse(delta({ tool_calls: [{ index: 0, id: 'c0', function: { name: 'list_files', arguments: '{}' } }] }, 'tool_calls')), FOLLOW],
      gw({ allowedFolders: ['0. ⚙️ BASE', "2. 🧑 L'HOMME VOLANT"] }));
    show('F4', o);
    expect(o.steps[0]).toMatch(/^done/);
  });
  it('G1 Open WebUI avale l’appel : texte puis finish_reason stop', async () => {
    const o = await run([sse(delta({ content: 'Je teste.\nTester l’accès direct :' }), delta({}, 'stop'))]);
    show('G1', o);
    expect(o.steps).toHaveLength(0); expect(o.notices.join()).toMatch(/semblait annoncer une action/);
  });
  it('G2 flux sans contenu : événements non standard Open WebUI', async () => {
    const o = await run([sse({ event: 'status', data: { description: 'Using tool' } }, { sources: [] }, { selected_model_id: 'x' }, delta({}, 'stop'))]);
    show('G2', o);
    expect(o.notices.join()).toMatch(/réponse vide/);
  });
  it('G3 sans outil envoyé (outils tous coupés / tour sans outils) : pas d’avertissement « annonce »', async () => {
    const { deps } = vault(gw());
    const { http, sent } = server([sse(delta({ content: 'Voici :' }, 'stop'))]);
    const result = await runEllieTurn({
      settings: owui, gateway: gw(), history: [], userText: 'x', includeNote: false, note: null, http, vault: deps, useTools: false,
    });
    expect(sent[0].body.tools).toBeUndefined();
    expect(result.content).toBe('Voici :');
    expect(result.notices.join()).not.toMatch(/annoncer une action/);
  });
  it('G4 outils envoyés, réponse normale qui ne finit pas par « : » : aucun avertissement', async () => {
    const o = await run([sse(delta({ content: 'Rien à lire ici.' }, 'stop'))]);
    expect(o.notices).toEqual([]);
  });
  it('G5 outils envoyés, aucun appel, réponse qui finit par « : » : avertissement doux', async () => {
    const { deps } = vault(gw());
    const { http, sent } = server([sse(delta({ content: 'Je regarde :' }, 'stop'))]);
    const result = await runEllieTurn({ settings: owui, gateway: gw(), history: [], userText: 'x', includeNote: false, note: null, http, vault: deps });
    expect(sent[0].body.tools?.length).toBeGreaterThan(0);
    expect(result.notices).toContain('L’assistant semblait annoncer une action, mais aucun appel d’outil n’a été reçu. Le serveur n’a peut-être pas transmis l’appel : voir docs/ellie.md (Open WebUI).');
  });
  it('H1 permission read=deny : visible ?', async () => {
    const o = await run([sse(delta({ tool_calls: [{ index: 0, id: 'c0', function: { name: 'read_file', arguments: JSON.stringify({ path: "0. ⚙️ BASE/Règles.md" }) } }] }, 'tool_calls')), FOLLOW],
      gw({ permissions: { ...DEFAULT_AI_GATEWAY.permissions, read: 'deny' } }));
    show('H1', o);
    expect(o.steps[0]).toMatch(/^denied.*permission/);
  });
  it('H2 outil refusé puis le modèle ne répond que par une annonce', async () => {
    const o = await run([
      sse(delta({ tool_calls: [{ index: 0, id: 'c0', function: { name: 'read_file', arguments: JSON.stringify({ path: "0. ⚙️ BASE/Règles.md" }) } }] }, 'tool_calls')),
      sse(delta({ content: 'Refus de l’app. Tester l’accès direct :' }, 'stop'))],
      gw({ permissions: { ...DEFAULT_AI_GATEWAY.permissions, read: 'deny' } }));
    show('H2', o);
    expect(o.notices.join()).toMatch(/semblait annoncer une action/);
  });
});
