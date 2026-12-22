import { beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_AI_GATEWAY, type AiGatewaySettings, type AiJournalEntry } from './aiPolicy';
import { aiToolDefs, resetAiCapabilityCache, runAiTurn } from './aiChat';
import type { AiHttp } from './aiClient';
import { DEFAULT_AI_CHAT, type AiChatSettings } from './aiSettings';
import { applySetupToChatSettings, AI_TOOL_UNIT_IDS, type AiSetup } from './aiSetup';
import { activeSourceIds } from './aiSources';
import { newConversation, parseAiConversations, serializeAiConversations } from './aiStore';
import type { McpDeps } from './mcpCore';

// Un tour de chat avec un réglage de conversation (bulle « + ») : ce qui est
// coupé n'est ni proposé, ni décrit, ni exécutable ; les skills et consignes
// arrivent dans le prompt système.

const enabled: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY, enabled: true };
type Sent = { url: string; body: Record<string, unknown> };

function vault(files: Record<string, string> = {}, locked: string[] = []) {
  const journal: AiJournalEntry[] = [];
  const searched: string[] = [];
  const deps: McpDeps = {
    load: async () => ({ settings: enabled, locked }),
    listFiles: async () => Object.keys(files),
    readFile: async (p) => {
      if (!(p in files)) throw new Error('missing');
      return files[p];
    },
    log: (e) => journal.push(e),
    search: async (q) => {
      searched.push(q);
      return [];
    },
  };
  return { deps, journal, searched };
}

function server(script: string[]) {
  const sent: Sent[] = [];
  let i = 0;
  const http: AiHttp = {
    request: async ({ url, body }) => {
      sent.push({ url, body: JSON.parse(body ?? '{}') as Record<string, unknown> });
      const text = script[Math.min(i, script.length - 1)];
      i += 1;
      return { ok: true, status: 200, text };
    },
  };
  return { http, sent };
}

const call = (name: string, args: Record<string, unknown>) => JSON.stringify({ message: { content: '', tool_calls: [{ function: { name, arguments: args } }] } });
const say = (content: string) => `${JSON.stringify({ message: { content } })}\n`;
const toolNames = (s: Sent) => ((s.body.tools as { function: { name: string } }[] | undefined) ?? []).map((t) => t.function.name);
const systemOf = (s: Sent) => String((s.body.messages as { role: string; content: string }[])[0].content);

function turn(http: AiHttp, deps: McpDeps, setup?: AiSetup, settings: AiChatSettings = DEFAULT_AI_CHAT) {
  return runAiTurn({ settings, gateway: enabled, history: [], userText: 'où est l’homme volant ?', includeNote: false, note: null, http, vault: deps, setup });
}

describe('outils coupés pour la conversation', () => {
  beforeEach(() => resetAiCapabilityCache());

  it('sans réglage : exactement les outils et le prompt d’avant', async () => {
    const { deps } = vault();
    const a = server([say('ok')]);
    await turn(a.http, deps);
    const b = server([say('ok')]);
    await turn(b.http, deps, {});
    expect(toolNames(a.sent[0]).sort()).toEqual(['list_files', 'read_file', 'read_files', 'search']);
    expect(toolNames(b.sent[0])).toEqual(toolNames(a.sent[0]));
    expect(systemOf(b.sent[0])).toBe(systemOf(a.sent[0]));
    expect(systemOf(a.sent[0])).toContain('- search : cherche dans les noms et le contenu des notes ; list_files : montre un dossier (depth 2 = ses sous-dossiers aussi) ; read_files : lit plusieurs notes (paths) ou tout un dossier (folder, depth 1–2) en UN SEUL appel ; read_file : lit une note précise (ou la suite avec offset).');
    expect(systemOf(a.sent[0])).not.toContain('Outils désactivés');
  });

  it('un outil coupé n’est ni proposé, ni décrit, mais annoncé comme coupé', async () => {
    const { deps } = vault();
    const s = server([say('ok')]);
    await turn(s.http, deps, { disabledTools: ['search'] });
    expect(toolNames(s.sent[0]).sort()).toEqual(['list_files', 'read_file', 'read_files']);
    const system = systemOf(s.sent[0]);
    expect(system).toContain('- list_files : montre un dossier (depth 2 = ses sous-dossiers aussi) ; read_files : lit plusieurs notes (paths) ou tout un dossier (folder, depth 1–2) en UN SEUL appel ; read_file : lit une note précise (ou la suite avec offset).');
    expect(system).not.toContain('search : cherche');
    expect(system).toMatch(/Outils désactivés par l’utilisatrice pour cette conversation .*: search\./);
  });

  it('si le modèle appelle quand même un outil coupé : refusé, jamais exécuté', async () => {
    const { deps, searched, journal } = vault();
    const s = server([call('search', { query: 'aelis' }), say('Je réponds sans chercher.')]);
    const result = await turn(s.http, deps, { disabledTools: ['search'] });
    expect(result.content).toBe('Je réponds sans chercher.');
    expect(searched).toEqual([]);
    expect(journal).toEqual([]);
    expect(JSON.stringify(s.sent[1].body.messages)).toContain('désactivé pour cette conversation');
    expect(result.process?.steps[0].status).toBe('denied');
  });

  it('même refus avec le repli texte [OUTIL]', async () => {
    const { deps, searched } = vault();
    const s = server([
      JSON.stringify({ error: 'registry.ollama.ai/qwen does not support tools' }),
      say('[OUTIL] search {"query":"aelis"}'),
      say('Sans recherche.'),
    ]);
    // 1re réponse : le serveur dit « ne gère pas les outils » → bascule en texte
    const http: AiHttp = {
      request: async (input) => {
        const r = await s.http.request(input);
        return s.sent.length === 1 ? { ok: false, status: 400, text: r.text } : r;
      },
    };
    const result = await turn(http, deps, { disabledTools: ['search'] });
    expect(searched).toEqual([]);
    expect(result.content).toBe('Sans recherche.');
  });

  it('tous les outils coupés : tour sans outils ni consignes d’outils', async () => {
    const { deps } = vault();
    const s = server([say('Bonjour.')]);
    const result = await turn(s.http, deps, { disabledTools: [...AI_TOOL_UNIT_IDS] });
    expect(result.content).toBe('Bonjour.');
    expect(s.sent[0].body.tools).toBeUndefined();
    expect(systemOf(s.sent[0])).not.toContain('OUTILS (lecture seule)');
  });

  it('la recherche web, activée dans les réglages, peut être coupée pour la conversation', async () => {
    const { deps } = vault();
    const settings: AiChatSettings = { ...DEFAULT_AI_CHAT, webSearch: 'duckduckgo' };
    const on = server([say('ok')]);
    await turn(on.http, deps, {}, settings);
    expect(toolNames(on.sent[0])).toContain('web_search');
    const off = server([say('ok')]);
    await turn(off.http, deps, { disabledTools: ['web_search'] }, settings);
    expect(toolNames(off.sent[0])).not.toContain('web_search');
    expect(systemOf(off.sent[0])).not.toContain('web_search : cherche sur le web');
  });

  it('les sources (tâches, calendrier, graphe) se coupent aussi, sans réactiver ce que les réglages coupent', () => {
    const vaultWithSources = { sources: {} } as unknown as McpDeps;
    const settings: AiChatSettings = { ...DEFAULT_AI_CHAT, disabledSources: ['calendar'] };
    expect(activeSourceIds({ settings, vault: vaultWithSources })).toEqual(['tasks', 'graph']);
    expect(activeSourceIds({ settings: applySetupToChatSettings(settings, { disabledTools: ['graph'] }), vault: vaultWithSources })).toEqual(['tasks']);
    expect(activeSourceIds({ settings: applySetupToChatSettings(settings, {}), vault: vaultWithSources })).toEqual(['tasks', 'graph']);
    const names = aiToolDefs(false, { settings: applySetupToChatSettings(settings, { disabledTools: ['graph'] }), vault: vaultWithSources }).map((t) => t.name);
    expect(names).toContain('list_tasks');
    expect(names).not.toContain('list_events');
    expect(names.some((n) => n.startsWith('graph_'))).toBe(false);
  });
});

describe('skills et consignes dans le prompt', () => {
  beforeEach(() => resetAiCapabilityCache());

  it('ajoute le texte des skills actives et les consignes au prompt système', async () => {
    const { deps } = vault({ 'Skills/Relecture.md': '---\ndescription: d\n---\nRelis sans réécrire.' });
    const s = server([say('ok')]);
    const result = await turn(s.http, deps, { skills: ['Skills/Relecture.md'], instructions: 'Réponds en trois phrases.' });
    const system = systemOf(s.sent[0]);
    expect(system).toContain('Relis sans réécrire.');
    expect(system).toContain('Skill « Relecture »');
    expect(system).toContain('Réponds en trois phrases.');
    expect(system).not.toContain('description: d');
    expect(result.notices).toEqual([]);
  });

  it('une skill verrouillée n’est pas lue : avis visible, texte absent du prompt', async () => {
    const { deps } = vault({ 'Privé/Secret.md': 'TRÈS SECRET' }, ['Privé']);
    const s = server([say('ok')]);
    const result = await turn(s.http, deps, { skills: ['Privé/Secret.md'] });
    expect(JSON.stringify(s.sent[0].body)).not.toContain('TRÈS SECRET');
    expect(result.notices[0]).toMatch(/Secret.*n’a pas été appliquée/);
  });

  it('une skill relue à chaque tour : la note modifiée change le prompt', async () => {
    const files: Record<string, string> = { 'Skills/Ton.md': 'Version 1.' };
    const { deps } = vault(files);
    const s1 = server([say('ok')]);
    await turn(s1.http, deps, { skills: ['Skills/Ton.md'] });
    files['Skills/Ton.md'] = 'Version 2.';
    const s2 = server([say('ok')]);
    await turn(s2.http, deps, { skills: ['Skills/Ton.md'] });
    expect(systemOf(s1.sent[0])).toContain('Version 1.');
    expect(systemOf(s2.sent[0])).toContain('Version 2.');
    expect(systemOf(s2.sent[0])).not.toContain('Version 1.');
  });
});

describe('réglage enregistré dans la conversation', () => {
  it('survit à l’écriture / relecture de ai-conversations.json (même vide = « tout permis »)', () => {
    const own = { ...newConversation(), setup: { disabledTools: ['graph' as const], skills: ['Skills/A.md'], instructions: 'x', harnessId: 'builtin:coffre' } };
    const allOn = { ...newConversation(), id: 'c2', setup: {} };
    const inherit = { ...newConversation(), id: 'c3' };
    const back = parseAiConversations(serializeAiConversations([own, allOn, inherit]));
    expect(back[0].setup).toEqual(own.setup);
    expect(back[1].setup).toEqual({});
    expect('setup' in back[2]).toBe(false);
  });
  it('un fichier abîmé ou d’une version future ne casse pas la lecture', () => {
    const text = JSON.stringify([{ id: 'c', messages: [], setup: { disabledTools: ['nouvel-outil', 'graph'], skills: 'oups' } }, { id: 'd', messages: [], setup: 'x' }]);
    const [c, d] = parseAiConversations(text);
    expect(c.setup).toEqual({ disabledTools: ['graph'] });
    expect(d.setup).toBeUndefined();
  });
});
