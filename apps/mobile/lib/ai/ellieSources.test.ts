import { beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_AI_GATEWAY, type AiGatewaySettings, type AiJournalEntry } from './aiPolicy';
import { buildEllieToolsPrompt, ellieToolDefs, resetEllieCapabilityCache, runEllieTurn } from './ellieChat';
import type { EllieHttp } from './ellieClient';
import { resetEllieGraphCache } from './ellieGraphIndex';
import { finishStep, stepForCall, toStoredProcess, parseStoredProcess, type EllieLiveProcess } from './ellieProcess';
import { DEFAULT_AI_CHAT, normalizeAiChat } from './ellieSettings';
import { buildSourcesPrompt, enabledSources, normalizeDisabledSources, runSourceTool, sourceDenied, sourceToolDefs, ELLIE_SOURCES, type EllieSource } from './ellieSources';
import type { EllieSourceDeps } from './ellieSourceTypes';
import { createRendererEllieVault } from './ellieVault';
import type { McpDeps } from './mcpCore';

const NOW = new Date(2026, 11, 3, 10, 0, 0);
const enabledGateway: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY, enabled: true };

const FILES: Record<string, string> = {
  'Roman/Aelis.md': 'Aelis vole. [[Tour]] [[Secret]]',
  'Roman/Tour.md': 'La tour. [[Aelis]]',
  'Privé/Secret.md': 'secret absolu [[Aelis]]',
  '.123ecriture/tasks.json': JSON.stringify([
    { id: 't1', text: 'Écrire [[Tour]]', done: false, listId: 'l1', dueDate: '2026-12-01' },
    { id: 't2', text: 'Relire [[Secret]]', done: false, listId: 'l1', dueDate: '2026-12-03' },
  ]),
  '.123ecriture/tasklists.json': JSON.stringify({ lists: [{ id: 'l1', name: 'Roman' }], activeListId: 'l1' }),
  '.123ecriture/events.json': JSON.stringify([{ id: 'e1', title: 'Éditeur', date: '2026-12-03', time: '14:00', allDay: false, notes: 'voir [[Secret]]' }]),
};

function note(relPath: string): VaultNoteNode {
  return { type: 'note', relPath, name: relPath.split('/').pop()?.replace(/\.md$/, '') ?? relPath, modifiedAt: 10, kind: 'markdown' };
}

function setup(options: { settings?: Partial<AiGatewaySettings>; locked?: string[]; enabled?: EllieSource[] } = {}) {
  const journal: AiJournalEntry[] = [];
  const reads: string[] = [];
  const sources: EllieSourceDeps = {
    readConfig: async (p) => {
      if (!(p in FILES)) throw new Error('absent');
      return FILES[p];
    },
    listTree: async () => Object.keys(FILES).filter((p) => !p.startsWith('.')).map(note),
    readNote: async (p) => {
      reads.push(p);
      return FILES[p];
    },
    vaultKey: async () => 'v',
    now: () => NOW,
  };
  const settings = { ...enabledGateway, ...options.settings };
  const ctx = {
    load: async () => ({ settings, locked: options.locked ?? [] }),
    log: (e: AiJournalEntry) => journal.push(e),
    sources,
    enabled: options.enabled ?? (['tasks', 'calendar', 'graph'] as EllieSource[]),
  };
  return { ctx, journal, reads };
}

beforeEach(() => {
  resetEllieGraphCache();
  resetEllieCapabilityCache();
});

describe('registre et réglage', () => {
  it('trois sources, sept outils', () => {
    expect(ELLIE_SOURCES.map((s) => s.id)).toEqual(['tasks', 'calendar', 'graph']);
    expect(sourceToolDefs(['tasks', 'calendar', 'graph']).map((d) => d.name)).toEqual([
      'list_tasks', 'list_events', 'graph_links', 'graph_neighbors', 'graph_top', 'graph_orphans', 'graph_group',
    ]);
    expect(sourceToolDefs(['graph'])).toHaveLength(5);
    expect(sourceToolDefs([])).toEqual([]);
  });

  it('disabledSources : absent = tout activé ; seul ce qui est coupé est enregistré', () => {
    expect(enabledSources(DEFAULT_AI_CHAT)).toEqual(['tasks', 'calendar', 'graph']);
    expect(enabledSources({ disabledSources: ['calendar'] })).toEqual(['tasks', 'graph']);
    expect(normalizeDisabledSources(['calendar', 'inconnu', 'calendar'])).toEqual(['calendar']);
    expect(normalizeDisabledSources([])).toBeUndefined();
    expect(normalizeDisabledSources('x')).toBeUndefined();
    expect(normalizeAiChat({ disabledSources: ['graph', 'zzz'] }).disabledSources).toEqual(['graph']);
    expect(normalizeAiChat({}).disabledSources).toBeUndefined();
  });

  it('ellieToolDefs ajoute les sources sans toucher aux outils existants', () => {
    const base = ellieToolDefs(false).map((d) => d.name);
    expect(base).toEqual(['list_files', 'read_file', 'search']);
    const env = (disabledSources: EllieSource[], withSources = true) => ({
      settings: { ...DEFAULT_AI_CHAT, disabledSources },
      vault: (withSources ? { sources: setup().ctx.sources } : {}) as McpDeps,
    });
    expect(ellieToolDefs(true, env(['calendar', 'graph'])).map((d) => d.name)).toEqual([...base, 'web_search', 'list_tasks']);
    expect(ellieToolDefs(false, env([])).map((d) => d.name)).toHaveLength(base.length + 7);
    // Hôte sans dépendances (passerelle, tests) : aucune source proposée.
    expect(ellieToolDefs(false, env([], false)).map((d) => d.name)).toEqual(base);
  });

  it('les consignes disent quand utiliser chaque source, citer en [[Nom]] et donnent la date', () => {
    const text = buildSourcesPrompt(['tasks', 'calendar', 'graph'], NOW);
    expect(text).toMatch(/list_tasks/);
    expect(text).toMatch(/list_events/);
    expect(text).toMatch(/graph_neighbors/);
    expect(text).toMatch(/\[\[Nom\]\]/);
    expect(text).toMatch(/N’invente jamais/);
    expect(text).toContain('jeu. 3 déc. 2026');
    expect(buildSourcesPrompt(['tasks'], NOW)).not.toMatch(/graph_/);
    expect(buildSourcesPrompt([], NOW)).toBe('');
    expect(buildSourcesPrompt(['graph'], NOW)).toContain('STRUCTURE');
    expect(buildEllieToolsPrompt({ web: false, mode: 'native' })).not.toContain('AUTRES SOURCES');
  });
});

describe('droits', () => {
  it('lecture interdite ou « demander » : refusé', () => {
    expect(sourceDenied('graph', { ...enabledGateway, permissions: { ...enabledGateway.permissions, read: 'deny' } }, [])).toMatch(/interdite/);
    expect(sourceDenied('tasks', { ...enabledGateway, permissions: { ...enabledGateway.permissions, read: 'ask' } }, [])).toMatch(/Confirmation/);
    expect(sourceDenied('graph', DEFAULT_AI_GATEWAY, [])).toMatch(/désactivée/);
    expect(sourceDenied('tasks', enabledGateway, [])).toBeNull();
  });

  it('dossiers autorisés : tâches et calendrier fermés, graphe ouvert (limité à ces dossiers)', () => {
    const limited = { ...enabledGateway, allowedFolders: ['Roman'] };
    expect(sourceDenied('tasks', limited, [])).toMatch(/aucun dossier/);
    expect(sourceDenied('calendar', limited, [])).toMatch(/aucun dossier/);
    expect(sourceDenied('graph', limited, [])).toBeNull();
  });

  it('une source décochée est refusée et journalisée', async () => {
    const { ctx, journal } = setup({ enabled: ['tasks', 'graph'] });
    const r = await runSourceTool('list_events', {}, ctx);
    expect(r).toMatchObject({ isError: true });
    expect(r.text).toMatch(/^Refusé : la source « Calendrier » est désactivée/);
    expect(journal[0]).toMatchObject({ decision: 'deny', action: 'read' });
  });

  it('passerelle éteinte : tout refusé', async () => {
    const { ctx } = setup({ settings: { enabled: false } });
    expect((await runSourceTool('graph_orphans', {}, ctx)).text).toMatch(/^Refusé/);
  });

  it('dossiers autorisés : list_tasks refusé avec la raison', async () => {
    const { ctx } = setup({ settings: { allowedFolders: ['Roman'] } });
    const r = await runSourceTool('list_tasks', {}, ctx);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/aucun dossier/);
  });
});

describe('verrous 🔒 et dossiers autorisés', () => {
  it('tâches et calendrier : un lien vers une note verrouillée est masqué', async () => {
    const { ctx } = setup({ locked: ['Privé'] });
    const tasks = await runSourceTool('list_tasks', {}, ctx);
    expect(tasks.text).toContain('[[Tour]]');
    expect(tasks.text).toContain('[note privée]');
    expect(tasks.text).not.toContain('Secret');
    const events = await runSourceTool('list_events', { period: 'today' }, ctx);
    expect(events.text).toContain('[note privée]');
    expect(events.text).not.toContain('Secret');
  });

  it('graphe : la note verrouillée n’est ni lue, ni comptée, ni extrémité de lien', async () => {
    const { ctx, reads } = setup({ locked: ['Privé'] });
    const links = await runSourceTool('graph_links', { path: 'Aelis' }, ctx);
    expect(links.text).toContain('1 lien(s) sortant(s), 1 rétrolien(s)');
    expect(links.text).not.toMatch(/Secret|Privé/);
    expect(reads).not.toContain('Privé/Secret.md');
    expect((await runSourceTool('graph_links', { path: 'Secret' }, ctx)).text).toMatch(/introuvable ou inaccessible/);
    expect((await runSourceTool('graph_top', {}, ctx)).text).toContain('sur 2 note(s)');
  });

  it('graphe : dossiers autorisés = seulement ces notes', async () => {
    const { ctx, reads } = setup({ settings: { allowedFolders: ['Privé'] } });
    const r = await runSourceTool('graph_orphans', {}, ctx);
    expect(r.text).toContain('sur 1 note(s)');
    expect(reads).toEqual(['Privé/Secret.md']);
  });

  it('sans verrou, tout est visible', async () => {
    const { ctx } = setup();
    const r = await runSourceTool('graph_links', { path: 'Aelis' }, ctx);
    expect(r.text).toContain('2 lien(s) sortant(s), 2 rétrolien(s)');
    expect(r.text).toContain('[[Secret]] (Privé/Secret.md)');
  });

  it('journalise chaque appel avec un résumé', async () => {
    const { ctx, journal } = setup();
    await runSourceTool('list_tasks', { due: 'overdue' }, ctx);
    expect(journal).toHaveLength(1);
    expect(journal[0]).toMatchObject({ action: 'read', decision: 'allow', path: 'list_tasks' });
    expect(journal[0].reason).toMatch(/^Tâches : 1 à faire/);
  });

  it('fichiers de tâches absents : réponse vide, pas d’erreur', async () => {
    const { ctx } = setup();
    ctx.sources.readConfig = async () => {
      throw new Error('ENOENT');
    };
    expect((await runSourceTool('list_tasks', {}, ctx)).text).toContain('Aucune tâche dans le coffre.');
    expect((await runSourceTool('list_events', { period: 'week' }, ctx)).text).toMatch(/0 évènement/);
  });
});

describe('démarche : icône et résumé', () => {
  it('✅ tâches, 📅 calendrier, 🕸 graphe', () => {
    expect(stepForCall('s1', 'list_tasks', { list: 'Roman', due: 'overdue' })).toMatchObject({ kind: 'tasks', label: '✅ Tâches : liste « Roman », en retard', status: 'running' });
    expect(stepForCall('s1', 'list_tasks', {}).label).toBe('✅ Tâches');
    expect(stepForCall('s2', 'list_events', { period: 'week' })).toMatchObject({ kind: 'calendar', label: '📅 Calendrier : cette semaine' });
    expect(stepForCall('s2', 'list_events', { from: '2026-12-01', to: '2026-12-05' }).label).toBe('📅 Calendrier : du 2026-12-01 au 2026-12-05');
    expect(stepForCall('s3', 'graph_links', { path: 'Roman/Aelis.md' })).toMatchObject({ kind: 'graph', label: '🕸 Liens de « Roman/Aelis.md »' });
    expect(stepForCall('s3', 'graph_neighbors', { path: 'A', depth: 2 }).label).toBe('🕸 Voisins de « A » (profondeur 2)');
    expect(stepForCall('s3', 'graph_top', { folder: 'Roman' }).label).toBe('🕸 Notes les plus connectées de « Roman »');
    expect(stepForCall('s3', 'graph_orphans', {}).label).toBe('🕸 Notes orphelines du coffre');
    expect(stepForCall('s3', 'graph_group', {}).label).toBe('🕸 Groupes de couleur du graphe');
  });

  it('le résumé est la 1re ligne chiffrée, sans le détail ni la date du jour', () => {
    const text = 'Tâches : 2 à faire, sur 5 (dont 4 à faire). Aujourd’hui : jeu. 3 déc.\n- ⚠ en retard · Écrire un secret';
    const step = stepForCall('s1', 'list_tasks', {});
    const r = finishStep(step, 'list_tasks', {}, { text, isError: false });
    expect(r).toMatchObject({ kind: 'tasks', status: 'done', label: '✅ Tâches', detail: 'Tâches : 2 à faire, sur 5 (dont 4 à faire).' });
    expect(r.detail).not.toContain('secret');
    expect(finishStep(stepForCall('s2', 'list_events', {}), 'list_events', {}, { text: 'Refusé : source désactivée', isError: true })).toMatchObject({ status: 'denied' });
  });

  it('les nouvelles étapes sont enregistrées et relues', () => {
    const stored = toStoredProcess({ steps: [{ ...stepForCall('s1', 'graph_top', {}), status: 'done', detail: 'ok' }] });
    expect(parseStoredProcess(JSON.parse(JSON.stringify(stored)))?.steps[0].kind).toBe('graph');
  });
});

describe('Ellie raisonne sur plusieurs sources', () => {
  type Sent = { messages: { role: string; content?: string }[]; tools?: { function: { name: string } }[] };
  const say = (content: string) => `${JSON.stringify({ message: { content } })}\n`;
  const toolCall = (name: string, args: Record<string, unknown>) => JSON.stringify({ message: { content: '', tool_calls: [{ function: { name, arguments: args } }] } });

  function server(script: string[]) {
    const sent: Sent[] = [];
    let i = 0;
    const http: EllieHttp = {
      request: async ({ body }) => {
        sent.push(JSON.parse(body ?? '{}') as Sent);
        const text = script[Math.min(i, script.length - 1)];
        i += 1;
        return { ok: true, status: 200, text };
      },
    };
    return { http, sent };
  }

  function mcpDeps(locked: string[] = []): { deps: McpDeps; journal: AiJournalEntry[] } {
    const { ctx, journal } = setup({ locked });
    return {
      journal,
      deps: {
        load: ctx.load,
        listFiles: async () => Object.keys(FILES).filter((p) => !p.startsWith('.')),
        readFile: async (p) => FILES[p],
        log: ctx.log,
        sources: ctx.sources,
      },
    };
  }

  it('enchaîne tâches → calendrier → graphe, envoie les 7 outils et affiche chaque étape', async () => {
    const { deps, journal } = mcpDeps();
    const { http, sent } = server([
      toolCall('list_tasks', { due: 'overdue' }),
      toolCall('list_events', { period: 'today' }),
      toolCall('graph_neighbors', { path: 'Aelis', depth: 2 }),
      say('Tu as une tâche en retard sur [[Tour]] et un rendez-vous à 14:00 ; [[Aelis]] est reliée à [[Tour]].'),
    ]);
    const seen: EllieLiveProcess[] = [];
    const result = await runEllieTurn({
      settings: DEFAULT_AI_CHAT,
      gateway: enabledGateway,
      history: [],
      userText: 'Que dois-je faire aujourd’hui ?',
      includeNote: false,
      note: null,
      http,
      vault: deps,
      onProcess: (p) => seen.push(p),
    });
    expect(result.content).toContain('[[Tour]]');
    const toolNames = (sent[0].tools ?? []).map((t) => t.function.name);
    expect(toolNames).toEqual(expect.arrayContaining(['list_tasks', 'list_events', 'graph_links', 'graph_neighbors', 'graph_top', 'graph_orphans', 'graph_group', 'search']));
    expect(sent[0].messages[0].content).toContain('AUTRES SOURCES');
    expect(sent[0].messages[0].content).toContain('[[Nom]]');
    const steps = result.process?.steps ?? [];
    expect(steps.map((s) => s.kind)).toEqual(['tasks', 'calendar', 'graph']);
    expect(steps.map((s) => ['✅', '📅', '🕸'].some((icon) => s.label.startsWith(icon)))).toEqual([true, true, true]);
    expect(steps.every((s) => s.status === 'done')).toBe(true);
    expect(steps[0].detail).toMatch(/^Tâches : 1 à faire/);
    expect(steps[2].detail).toMatch(/^Voisinage de « Aelis »/);
    // Le résultat de l'outil revient au modèle, pas seulement à l'écran.
    const toolMsg = sent[1].messages.find((m) => m.role === 'tool');
    expect(toolMsg?.content).toContain('Écrire [[Tour]]');
    expect(journal.filter((e) => e.action === 'read' && e.decision === 'allow')).toHaveLength(3);
    expect(seen.length).toBeGreaterThan(3);
  });

  it('source décochée : l’outil n’est pas proposé et un appel forcé est refusé', async () => {
    const { deps } = mcpDeps();
    const { http, sent } = server([toolCall('list_events', {}), say('ok')]);
    const result = await runEllieTurn({
      settings: { ...DEFAULT_AI_CHAT, disabledSources: ['calendar'] },
      gateway: enabledGateway,
      history: [],
      userText: 'agenda ?',
      includeNote: false,
      note: null,
      http,
      vault: deps,
    });
    expect((sent[0].tools ?? []).map((t) => t.function.name)).not.toContain('list_events');
    expect(sent[0].messages[0].content).not.toContain('list_events');
    expect(result.process?.steps[0]).toMatchObject({ kind: 'calendar', status: 'denied' });
  });

  it('l’ampoule (sans outils) n’envoie aucune source', async () => {
    const { deps } = mcpDeps();
    const { http, sent } = server([say('Voici.')]);
    await runEllieTurn({ settings: DEFAULT_AI_CHAT, gateway: enabledGateway, history: [], userText: 'x', includeNote: false, note: null, http, vault: deps, useTools: false, allowExtras: false });
    expect(sent[0].tools).toBeUndefined();
    expect(sent[0].messages[0].content).not.toContain('AUTRES SOURCES');
  });

  it('sans pont de sources (autre hôte), Ellie garde exactement ses outils d’avant', async () => {
    const { deps } = mcpDeps();
    delete deps.sources;
    const { http, sent } = server([say('ok')]);
    await runEllieTurn({ settings: DEFAULT_AI_CHAT, gateway: enabledGateway, history: [], userText: 'x', includeNote: false, note: null, http, vault: deps });
    expect((sent[0].tools ?? []).map((t) => t.function.name)).toEqual(['list_files', 'read_file', 'search']);
  });

  it('createRendererEllieVault fournit le pont de sources', () => {
    const deps = createRendererEllieVault(async () => ({ settings: enabledGateway, locked: [] }), 'Ellie', () => []);
    expect(deps.sources?.readConfig).toBeTypeOf('function');
    expect(deps.sources?.graphGroups?.()).toEqual([]);
  });
});
