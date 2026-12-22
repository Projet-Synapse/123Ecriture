import { beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_AI_GATEWAY, type AiGatewaySettings, type AiJournalEntry } from './aiPolicy';
import type { AiHttp } from './aiClient';
import { callKey, AI_MAX_REPEATS, AI_MAX_TOOL_CALLS, registerAiTool, resetAiCapabilityCache, runAiTurn, stripStrayToolCalls } from './aiChat';
import {
  consultedPaths,
  consultedPrompt,
  fallbackSummary,
  finishStep,
  parseStoredProcess,
  registerStepPresenter,
  stepForCall,
  toStoredProcess,
  type AiLiveProcess,
} from './aiProcess';
import { AI_LIST_DEFAULT_DEPTH, AI_TOOL_LIST_MAX, AI_TOOL_READ_MAX_CHARS } from './aiVault';
import { DEFAULT_AI_CHAT } from './aiSettings';
import { runVaultAiToolDetailed, type McpDeps } from './mcpCore';
import { resolveLoosePath, treeOf } from './vaultQuery';

//////// Coffre factice //////////////////////////////////////////////////////

const enabled: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY, enabled: true };

const FILES: Record<string, string> = {
  'L’homme volant/Worldbuilding/Personnages.md': 'SECRET-PERSOS Aelis vole. '.repeat(10),
  'L’homme volant/Worldbuilding/Lieux/Tour.md': 'SECRET-TOUR haute.',
  'L’homme volant/Worldbuilding/Lieux/Villes/Aube.md': 'SECRET-AUBE port.',
  'L’homme volant/Worldbuilding/Magie.md': 'SECRET-MAGIE vent.',
  'L’homme volant/Intrigue.md': 'SECRET-INTRIGUE acte 1.',
  'Privé/journal.md': 'SECRET-PRIVE',
  'Autre/Note.md': 'SECRET-AUTRE',
};

function vault(options: { locked?: string[]; settings?: AiGatewaySettings; files?: Record<string, string>; assistant?: boolean } = {}) {
  const files = options.files ?? FILES;
  const journal: AiJournalEntry[] = [];
  const deps: McpDeps = {
    load: async () => ({ settings: options.settings ?? enabled, locked: options.locked ?? [] }),
    listFiles: async () => Object.keys(files),
    readFile: async (p) => {
      if (!(p in files)) throw new Error('missing');
      return files[p];
    },
    log: (e) => journal.push(e),
    ...(options.assistant
      ? { maxReadChars: AI_TOOL_READ_MAX_CHARS, maxListed: AI_TOOL_LIST_MAX, listDepthDefault: AI_LIST_DEFAULT_DEPTH }
      : {}),
  };
  return { deps, journal };
}

const text = (run: Awaited<ReturnType<typeof runVaultAiToolDetailed>>) => run.result.content.map((c) => c.text).join('\n');

//////// Outils : arborescence, chemins, traces //////////////////////////////

describe('list_files en arborescence (depth)', () => {
  it('liste les enfants directs avec leurs chemins complets (depth 1)', async () => {
    const { deps } = vault({ assistant: true });
    const run = await runVaultAiToolDetailed('list_files', { folder: 'L’homme volant/Worldbuilding', depth: 1 }, deps);
    const t = text(run);
    expect(t).toContain('📂 L’homme volant/Worldbuilding — 3 éléments (1 dossier, 2 notes)');
    expect(t).toContain('📁 L’homme volant/Worldbuilding/Lieux/ (2 fichiers)');
    expect(t).toContain('📄 L’homme volant/Worldbuilding/Personnages.md');
    expect(t).not.toContain('Tour.md');
    expect(run.trace).toMatchObject({ tool: 'list_files', path: 'L’homme volant/Worldbuilding', depth: 1, total: 3, folders: 1, notes: 2, hidden: 0 });
  });

  it('descend dans les sous-dossiers avec depth 2, indenté, chemins complets', async () => {
    const { deps } = vault({ assistant: true });
    const run = await runVaultAiToolDetailed('list_files', { folder: 'L’homme volant/Worldbuilding', depth: 2 }, deps);
    const t = text(run);
    expect(t).toContain('  📄 L’homme volant/Worldbuilding/Lieux/Tour.md');
    expect(t).toContain('  📁 L’homme volant/Worldbuilding/Lieux/Villes/ (1 fichier)');
    expect(t).not.toContain('Aube.md'); // niveau 3 : pas demandé
    const deep = await runVaultAiToolDetailed('list_files', { folder: 'L’homme volant/Worldbuilding', depth: 9 }, deps);
    expect(text(deep)).toContain('Aube.md'); // depth plafonné à 3
    expect(deep.trace.depth).toBe(3);
  });

  it('plafonne l’arborescence et le dit', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < AI_TOOL_LIST_MAX + 20; i += 1) files[`Gros/n${String(i).padStart(3, '0')}.md`] = 'x';
    const { deps } = vault({ files, assistant: true });
    const run = await runVaultAiToolDetailed('list_files', { folder: 'Gros' }, deps);
    expect(text(run)).toContain('… (+20 éléments non listés');
    expect(text(run).split('\n').length).toBeLessThanOrEqual(AI_TOOL_LIST_MAX + 2);
    expect(run.trace.truncated).toBe(true);
    expect(run.trace.entries?.length).toBeLessThanOrEqual(60);
    expect(run.trace.total).toBe(AI_TOOL_LIST_MAX + 20);
  });

  it('compte ce qui est masqué (verrous, hors dossiers autorisés) sans le montrer', async () => {
    const { deps } = vault({ locked: ['L’homme volant/Worldbuilding/Lieux'], assistant: true });
    const run = await runVaultAiToolDetailed('list_files', { folder: 'L’homme volant/Worldbuilding', depth: 2 }, deps);
    expect(text(run)).not.toContain('Lieux');
    expect(text(run)).not.toContain('Tour.md');
    expect(run.trace.hidden).toBe(2);
  });

  it('refuse un dossier verrouillé avec la raison', async () => {
    const { deps, journal } = vault({ locked: ['Privé'], assistant: true });
    const run = await runVaultAiToolDetailed('list_files', { folder: 'Privé' }, deps);
    expect(run.result.isError).toBe(true);
    expect(run.trace.denied?.kind).toBe('locked');
    expect(journal.at(-1)).toMatchObject({ decision: 'deny' });
  });

  it('un dossier verrouillé dans la passerelle est refusé comme verrouillé', async () => {
    const { deps } = vault({ settings: { ...enabled, lockedFolders: ['Autre'] }, assistant: true });
    const run = await runVaultAiToolDetailed('list_files', { folder: 'Autre' }, deps);
    expect(run.trace.denied?.kind).toBe('locked');
  });

  it('dit qu’un chemin de NOTE n’est pas un dossier (au lieu de « introuvable » en boucle)', async () => {
    const { deps } = vault({ assistant: true });
    const run = await runVaultAiToolDetailed('list_files', { folder: 'L’homme volant/Intrigue.md' }, deps);
    expect(text(run)).toMatch(/NOTE, pas un dossier.*read_file/);
    expect(run.trace.notFound).toBe(true);
  });

  it('garde la liste à plat pour la passerelle MCP (pas de profondeur par défaut)', async () => {
    const { deps } = vault();
    const run = await runVaultAiToolDetailed('list_files', { folder: 'L’homme volant/Worldbuilding/Lieux' }, deps);
    expect(text(run)).toBe('L’homme volant/Worldbuilding/Lieux/Tour.md\nL’homme volant/Worldbuilding/Lieux/Villes/Aube.md');
  });
});

describe('read_file : chemin approximatif, suite, refus', () => {
  it('retrouve la vraie note malgré une apostrophe droite, la casse et le « .md » oublié', async () => {
    const { deps } = vault({ assistant: true });
    const run = await runVaultAiToolDetailed('read_file', { path: "l'homme volant/worldbuilding/magie" }, deps);
    expect(run.result.isError).toBeUndefined();
    expect(text(run)).toContain('SECRET-MAGIE');
    expect(run.trace).toMatchObject({ path: 'L’homme volant/Worldbuilding/Magie.md', correctedFrom: "l'homme volant/worldbuilding/magie" });
  });

  it('ne lit pas une note verrouillée même par un chemin approximatif', async () => {
    const { deps } = vault({ locked: ['Privé'], assistant: true });
    const run = await runVaultAiToolDetailed('read_file', { path: 'privé/JOURNAL.md' }, deps);
    expect(text(run)).not.toContain('SECRET-PRIVE');
    expect(run.result.isError).toBe(true);
  });

  it('propose les chemins proches quand la note est introuvable', async () => {
    const { deps } = vault({ assistant: true });
    const run = await runVaultAiToolDetailed('read_file', { path: 'Personnages/Aelis Personnages.md' }, deps);
    expect(run.result.isError).toBe(true);
    const run2 = await runVaultAiToolDetailed('read_file', { path: 'Mauvais/Dossier/Personnages' }, deps);
    expect(text(run2)).toContain('📄 L’homme volant/Worldbuilding/Personnages.md');
    expect(run2.trace.notFound).toBe(true);
  });

  it('tronque une longue note, annonce la suite (offset) et la trace ne garde que des chiffres', async () => {
    const { deps } = vault({ assistant: true, files: { 'Long.md': 'a'.repeat(AI_TOOL_READ_MAX_CHARS + 500) } });
    const first = await runVaultAiToolDetailed('read_file', { path: 'Long.md' }, deps);
    expect(text(first)).toContain(`suite avec offset: ${AI_TOOL_READ_MAX_CHARS}`);
    expect(first.trace).toMatchObject({ chars: AI_TOOL_READ_MAX_CHARS, truncated: true });
    const next = await runVaultAiToolDetailed('read_file', { path: 'Long.md', offset: AI_TOOL_READ_MAX_CHARS }, deps);
    expect(text(next)).toContain('a'.repeat(500));
    expect(next.trace.truncated).toBe(false);
    expect(JSON.stringify(first.trace)).not.toContain('aaaa');
  });
});

describe('search : trace', () => {
  it('liste les chemins trouvés, dossiers à part, et indique le repli mot par mot', async () => {
    const { deps } = vault({ assistant: true });
    deps.search = async () => [
      { relPath: 'L’homme volant', snippet: '(dossier : list_files avec ce dossier pour voir son contenu)', relaxed: true },
      { relPath: 'L’homme volant/Intrigue.md', snippet: 'acte 1', relaxed: true },
    ];
    const run = await runVaultAiToolDetailed('search', { query: 'homme volant templates' }, deps);
    expect(run.trace).toMatchObject({
      total: 2,
      relaxed: true,
      entries: [{ path: 'L’homme volant', folder: true }, { path: 'L’homme volant/Intrigue.md' }],
    });
  });
});

describe('vaultQuery : arbre et chemins', () => {
  it('treeOf : dossiers d’abord (avec leur contenu), puis fichiers', () => {
    const items = treeOf('A', ['A/z.md', 'A/B/y.md', 'A/B/C/x.md'], 2);
    expect(items.map((i) => `${i.level}:${i.path}`)).toEqual(['1:A/B', '2:A/B/C', '2:A/B/y.md', '1:A/z.md']);
  });

  it('resolveLoosePath : un seul candidat exact, sinon des chemins proches', () => {
    const files = ['X/L’île.md', 'X/Autre.md', 'Y/Autre.md'];
    expect(resolveLoosePath("x/l'ile", files).match).toBe('X/L’île.md');
    expect(resolveLoosePath('Z/autre', files)).toEqual({ near: ['X/Autre.md', 'Y/Autre.md'] });
  });
});

//////// La boucle de l’Assistant : reproduction et correction ////////////////////////

type Sent = { url: string; body: { messages: { role: string; content: string; tool_calls?: unknown }[]; tools?: unknown } };

function fakeServer(script: ((sent: Sent) => string)[]) {
  const sent: Sent[] = [];
  const http: AiHttp = {
    request: async ({ url, body }) => {
      const entry = { url, body: JSON.parse(body ?? '{}') } as Sent;
      sent.push(entry);
      return { ok: true, status: 200, text: script[Math.min(sent.length - 1, script.length - 1)](entry) };
    },
  };
  return { http, sent };
}
const toolCall = (name: string, args: Record<string, unknown>) => JSON.stringify({ message: { content: '', tool_calls: [{ function: { name, arguments: args } }] } });
const say = (content: string) => `${JSON.stringify({ message: { content } })}\n`;

function runTurn(http: AiHttp, deps: McpDeps, extra: { consulted?: string; settings?: typeof DEFAULT_AI_CHAT; onProcess?: (p: AiLiveProcess) => void; onDelta?: (t: string) => void } = {}) {
  return runAiTurn({
    settings: extra.settings ?? DEFAULT_AI_CHAT,
    gateway: enabled,
    history: [],
    userText: 'parle-moi de l’homme volant',
    includeNote: false,
    note: null,
    http,
    vault: deps,
    ...extra,
  });
}

describe('boucles : le même appel n’est jamais relancé', () => {
  beforeEach(() => resetAiCapabilityCache());

  it('REPRODUCTION : un modèle qui relist le même dossier à chaque tour ne le fait exécuter qu’une fois', async () => {
    const { deps, journal } = vault({ assistant: true });
    // Avant le correctif : 8 list_files identiques exécutés, 8 étapes, puis plus rien.
    const { http, sent } = fakeServer([
      ...Array.from({ length: AI_MAX_REPEATS + 1 }, () => () => toolCall('list_files', { folder: 'L’homme volant/Worldbuilding' })),
      () => say('Voici le dossier.'),
    ]);
    const result = await runTurn(http, deps);
    const executed = journal.filter((e) => e.action === 'read' && e.reason.includes('listé'));
    expect(executed).toHaveLength(1);
    const steps = result.process?.steps ?? [];
    expect(steps.filter((s) => !s.repeated)).toHaveLength(1);
    expect(steps.filter((s) => s.repeated).length).toBeGreaterThanOrEqual(2);
    expect(steps[1].label).toMatch(/^↩️ Déjà consulté : Liste du dossier : L’homme volant\/Worldbuilding/);
    // Le résultat est renvoyé avec la note « déjà consulté ».
    expect(JSON.stringify(sent[2].body.messages)).toContain('Déjà consulté dans cette réponse');
    expect(JSON.stringify(sent[2].body.messages)).toContain('Personnages.md');
    // Au bout de AI_MAX_REPEATS doublons : plus d'outils, consigne de conclure, réponse finale.
    expect(sent.at(-1)?.body.tools).toBeUndefined();
    expect(sent.at(-1)?.body.messages.at(-1)?.content).toMatch(/répètes les mêmes appels/);
    expect(result.content).toBe('Voici le dossier.');
    expect(sent.length).toBeLessThanOrEqual(AI_MAX_REPEATS + 2);
  });

  it('les variantes d’écriture d’un même appel comptent comme un doublon (apostrophe, casse, .md, barre finale)', () => {
    expect(callKey('list_files', { folder: "L'homme volant/" })).toBe(callKey('list_files', { folder: 'l’HOMME volant' }));
    expect(callKey('read_file', { path: 'A/Note.md' })).toBe(callKey('read_file', { path: 'a/note' }));
    expect(callKey('read_file', { path: 'A/Note.md' })).not.toBe(callKey('read_file', { path: 'A/Note.md', offset: 8000 }));
    expect(callKey('search', { query: ' Homme  Volant ' })).toBe(callKey('search', { query: 'homme volant' }));
    expect(callKey('list_files', { folder: 'A' }, 1)).toBe(callKey('list_files', { folder: 'A', depth: 1 }, 1));
    expect(callKey('list_files', { folder: 'A' }, 1)).not.toBe(callKey('list_files', { folder: 'A', depth: 2 }, 1));
  });

  it('un doublon dans le même lot d’appels n’est pas exécuté deux fois', async () => {
    const { deps, journal } = vault({ assistant: true });
    const both = JSON.stringify({
      message: {
        content: '',
        tool_calls: [
          { function: { name: 'read_file', arguments: { path: 'L’homme volant/Intrigue.md' } } },
          { function: { name: 'read_file', arguments: { path: "l'homme volant/intrigue" } } },
        ],
      },
    });
    const { http } = fakeServer([() => both, () => say('Lu.')]);
    const result = await runTurn(http, deps);
    expect(journal.filter((e) => e.action === 'read' && e.reason === 'Lu.')).toHaveLength(1);
    expect(result.process?.steps.map((s) => !!s.repeated)).toEqual([false, true]);
  });

  it('relie chaque résultat à son appel avec des identifiants uniques sur tout le tour', async () => {
    const { deps } = vault({ assistant: true });
    const { http, sent } = fakeServer([
      () => toolCall('list_files', { folder: 'L’homme volant' }),
      () => toolCall('read_file', { path: 'L’homme volant/Intrigue.md' }),
      () => say('Fini.'),
    ]);
    const result = await runTurn(http, deps);
    const calls = result.messages.flatMap((m) => m.toolCalls ?? []);
    expect(calls.map((c) => c.id)).toEqual(['call_1', 'call_2']); // avant : « call_0 » à chaque tour
    const tools = result.messages.filter((m) => m.role === 'tool');
    expect(tools.map((m) => m.toolCallId)).toEqual(['call_1', 'call_2']);
    expect(tools.map((m) => m.toolName)).toEqual(['list_files', 'read_file']);
    expect(sent).toHaveLength(3);
  });

  it('limite atteinte : consigne de conclure, puis réponse de secours listant ce qui a été consulté si le modèle ne dit rien', async () => {
    const { deps } = vault({ assistant: true });
    const { http, sent } = fakeServer([
      ...Array.from({ length: AI_MAX_TOOL_CALLS }, (_, n) => () => toolCall('search', { query: `mot${n}` })),
      () => say(''),
    ]);
    deps.search = async (q) => [{ relPath: `L’homme volant/${q}.md`, snippet: 'x' }];
    const deltas: string[] = [];
    const result = await runTurn(http, deps, { onDelta: (t) => deltas.push(t) });
    expect(result.process?.steps).toHaveLength(AI_MAX_TOOL_CALLS);
    expect(sent.at(-1)?.body.messages.at(-1)?.content).toMatch(new RegExp(`limite de ${AI_MAX_TOOL_CALLS} appels.*Réponds maintenant`, 's'));
    expect(result.content).toMatch(/J’ai atteint ma limite d’appels/);
    expect(result.content).toContain('Recherche : « mot7 »');
    expect(deltas.at(-1)).toBe(result.content);
  });

  it('un modèle qui écrit un appel <tool_call> en texte après la limite ne produit pas de JSON brut', async () => {
    const { deps } = vault({ assistant: true });
    const { http } = fakeServer([
      () => toolCall('list_files', {}),
      () => say('<tool_call>\n{"name":"list_files","arguments":{}}\n</tool_call>'),
    ]);
    // 1 appel puis le modèle (sans outil dans cette réponse) écrit un faux appel : jamais affiché tel quel.
    const result = await runTurn(http, deps);
    expect(result.content).not.toContain('tool_call');
    expect(result.content).toMatch(/Voici ce que j’ai consulté/);
    expect(stripStrayToolCalls('Bonjour <tool_call>{"name":')).toBe('Bonjour');
    expect(stripStrayToolCalls('{"name":"search","arguments":{"query":"x"}}')).toBe('');
    expect(stripStrayToolCalls('Réponse normale avec {accolades}.')).toBe('Réponse normale avec {accolades}.');
  });

  it('repli texte : l’écho de la ligne [OUTIL] ne relance pas l’outil', async () => {
    const { deps, journal } = vault({ assistant: true });
    const noTools = (sent: Sent) => ({ sent });
    void noTools;
    let n = 0;
    const sentBodies: Sent[] = [];
    const http: AiHttp = {
      request: async ({ url, body }) => {
        const parsed = JSON.parse(body ?? '{}') as Sent['body'];
        sentBodies.push({ url, body: parsed });
        n += 1;
        if (n === 1) return { ok: false, status: 400, text: '{"error":"gemma2 does not support tools"}' };
        // Le modèle réécrit TOUJOURS la même ligne [OUTIL], même après avoir reçu le résultat.
        if (n <= 5) return { ok: true, status: 200, text: say('[OUTIL] list_files {"folder":"L’homme volant"}') };
        return { ok: true, status: 200, text: say('Voilà ce que contient le dossier.') };
      },
    };
    const result = await runTurn(http, deps);
    expect(journal.filter((e) => e.reason.includes('listé'))).toHaveLength(1);
    expect(result.content).toBe('Voilà ce que contient le dossier.');
    expect(result.process?.steps.filter((s) => s.repeated).length).toBe(AI_MAX_REPEATS);
  });

  it('borne le texte d’outils renvoyé au modèle (le contexte d’Ollama est petit)', async () => {
    const big: Record<string, string> = {};
    for (let i = 0; i < 6; i += 1) big[`Gros/n${i}.md`] = `${i}`.repeat(AI_TOOL_READ_MAX_CHARS);
    const { deps } = vault({ assistant: true, files: big });
    const { http, sent } = fakeServer([
      () => toolCall('read_file', { path: 'Gros/n0.md' }),
      () => toolCall('read_file', { path: 'Gros/n1.md' }),
      () => say('Résumé.'),
    ]);
    const result = await runTurn(http, deps, { settings: { ...DEFAULT_AI_CHAT, maxToolCalls: 8 } });
    const total = sent.at(-1)!.body.messages.filter((m) => m.role === 'tool').reduce((n, m) => n + m.content.length, 0);
    expect(total).toBeLessThan(50_000);
    expect(result.process?.steps[1].truncated).toBe(true); // tronqué pour le contexte : le dire
    expect(sent.at(-1)?.body.tools).toBeUndefined();
    expect(sent.at(-1)?.body.messages.at(-1)?.content).toMatch(/contexte du modèle est plein/);
    expect(result.content).toBe('Résumé.');
  });

  it('ajoute au prompt ce qui a déjà été consulté plus tôt (chemins seulement)', async () => {
    const { deps } = vault({ assistant: true });
    const { http, sent } = fakeServer([() => say('Ok.')]);
    const consulted = consultedPrompt([
      toStoredProcess({
        steps: [
          { id: 's1', kind: 'vault_list', label: 'x', status: 'done', path: 'L’homme volant', folder: true },
          { id: 's2', kind: 'vault_read', label: 'y', status: 'done', path: 'L’homme volant/Intrigue.md' },
        ],
      }),
    ]);
    await runTurn(http, deps, { consulted });
    const system = sent[0].body.messages[0].content;
    expect(system).toContain('Dossiers listés : L’homme volant');
    expect(system).toContain('Notes lues : L’homme volant/Intrigue.md');
    expect(system).not.toContain('SECRET');
  });
});

//////// Démarche : ce qui s'affiche ////////////////////////////////////////

describe('démarche : chemins exacts, listes dépliables, refus', () => {
  beforeEach(() => resetAiCapabilityCache());

  it('un tour complet montre dossier, sous-dossier et note avec leurs chemins, sans jamais stocker le contenu', async () => {
    const { deps } = vault({ assistant: true });
    deps.search = async () => [
      { relPath: 'L’homme volant', snippet: '(dossier : list_files avec ce dossier pour voir son contenu)', relaxed: true },
      { relPath: 'L’homme volant/Intrigue.md', snippet: 'acte 1', relaxed: true },
    ];
    const { http } = fakeServer([
      () => toolCall('search', { query: 'homme volant templates' }),
      () => toolCall('list_files', { folder: 'L’homme volant/Worldbuilding', depth: 2 }),
      () => toolCall('read_file', { path: 'L’homme volant/Worldbuilding/Personnages.md' }),
      () => toolCall('list_files', { folder: 'Privé' }),
      () => say('Voilà.'),
    ]);
    const result = await runTurn(http, deps);
    const [search, list, read] = result.process?.steps ?? [];
    expect(search.label).toBe('🔎 Recherche : « homme volant templates » → 2 résultats');
    expect(search.relaxed).toBe(true);
    expect(search.detail).toMatch(/Mot par mot/);
    expect(search.entries).toEqual([{ path: 'L’homme volant', folder: true }, { path: 'L’homme volant/Intrigue.md' }]);
    expect(list.label).toBe('📂 Liste du dossier : L’homme volant/Worldbuilding → 5 éléments (2 dossiers, 3 notes)');
    expect(list).toMatchObject({ path: 'L’homme volant/Worldbuilding', folder: true });
    expect(list.entries).toContainEqual({ path: 'L’homme volant/Worldbuilding/Lieux/Villes', folder: true, info: '1 fichier' });
    expect(read.label).toBe('📄 Lecture : L’homme volant/Worldbuilding/Personnages.md (260 caractères, complet)');
    expect(read).toMatchObject({ path: 'L’homme volant/Worldbuilding/Personnages.md', folder: false });

    // Aucun contenu de note dans ce qui est enregistré (et donc dans l'historique).
    const stored = JSON.stringify(result.process);
    expect(stored).not.toContain('SECRET');
    expect(stored).not.toContain('Aelis vole');
    expect(parseStoredProcess(JSON.parse(stored))?.steps).toEqual(result.process?.steps);
  });

  it('montre les refus : verrouillé et dossier verrouillé', async () => {
    const locked = vault({ locked: ['Privé'], assistant: true });
    const lockedFolder = vault({ settings: { ...enabled, lockedFolders: ['Autre'] }, assistant: true });
    const { http } = fakeServer([() => toolCall('read_file', { path: 'Privé/journal.md' }), () => say('Non.')]);
    const a = await runTurn(http, locked.deps);
    expect(a.process?.steps[0]).toMatchObject({ status: 'denied', denial: 'locked', label: '📄 Lecture : Privé/journal.md → refusé' });

    const { http: http2 } = fakeServer([() => toolCall('list_files', { folder: 'Autre' }), () => say('Non.')]);
    const b = await runTurn(http2, lockedFolder.deps);
    expect(b.process?.steps[0]).toMatchObject({ status: 'denied', denial: 'locked' });
    expect(b.process?.steps[0].detail).toBe('🔒 verrouillé pour l’IA');
    expect(JSON.stringify(a.process)).not.toContain('SECRET');
  });

  it('indique une lecture tronquée, un chemin corrigé et un fichier introuvable', async () => {
    const { deps } = vault({ assistant: true, files: { 'A/Long.md': 'z'.repeat(AI_TOOL_READ_MAX_CHARS + 1), 'A/Court.md': 'ok' } });
    const { http } = fakeServer([
      () => toolCall('read_file', { path: 'A/Long.md' }),
      () => toolCall('read_file', { path: 'a/court' }),
      () => toolCall('read_file', { path: 'A/Absent.md' }),
      () => say('Fin.'),
    ]);
    const steps = (await runTurn(http, deps)).process?.steps ?? [];
    expect(steps[0].label).toBe('📄 Lecture : A/Long.md (32 000 caractères, tronqué)');
    expect(steps[0].truncated).toBe(true);
    expect(steps[1].label).toContain('A/Court.md (2 caractères, complet)');
    expect(steps[1].detail).toBe('Chemin corrigé (demandé : a/court)');
    expect(steps[2]).toMatchObject({ status: 'error', label: '📄 Lecture : A/Absent.md → introuvable' });
  });

  it('les étapes en direct passent de « en cours » (chemin déjà connu) à leur résultat', async () => {
    const { deps } = vault({ assistant: true });
    const { http } = fakeServer([() => toolCall('list_files', { folder: 'L’homme volant' }), () => say('Ok.')]);
    const seen: AiLiveProcess[] = [];
    await runTurn(http, deps, { onProcess: (p) => seen.push(p) });
    const running = seen.find((p) => p.steps[0]?.status === 'running');
    expect(running?.steps[0]).toMatchObject({ label: '📂 Liste du dossier : L’homme volant', path: 'L’homme volant', folder: true });
    expect(seen.at(-1)?.steps[0].label).toContain('→ 5 éléments');
  });

  it('plafonne les listes enregistrées', () => {
    const entries = Array.from({ length: 200 }, (_, i) => ({ path: `A/${i}.md` }));
    const stored = toStoredProcess({ steps: [{ id: 's1', kind: 'vault_list', label: 'x', status: 'done', entries }] });
    expect(stored?.steps[0].entries).toHaveLength(40);
    expect(parseStoredProcess({ steps: [{ label: 'x', entries }] })?.steps[0].entries).toHaveLength(40);
  });

  it('consultedPaths : dossiers listés et notes lues, sans doublon, sans les appels répétés', () => {
    const p = toStoredProcess({
      steps: [
        { id: '1', kind: 'vault_list', label: 'a', status: 'done', path: 'D', folder: true },
        { id: '2', kind: 'vault_list', label: 'a', status: 'done', path: 'D', folder: true, repeated: true },
        { id: '3', kind: 'vault_read', label: 'b', status: 'done', path: 'D/N.md' },
        { id: '4', kind: 'vault_read', label: 'c', status: 'denied', path: 'P/x.md' },
      ],
    });
    expect(consultedPaths([p])).toEqual({ folders: ['D'], notes: ['D/N.md'] });
    expect(consultedPrompt([undefined])).toBe('');
  });

  it('fallbackSummary ne contient que des libellés et des liens', () => {
    const steps = [{ id: '1', kind: 'vault_read' as const, label: '📄 Lecture : D/N.md (3 caractères, complet)', status: 'done' as const, path: 'D/N.md' }];
    const t = fallbackSummary(steps, 'empty');
    expect(t).toContain('[[N]]');
    expect(t).toContain('D/N.md');
  });
});

//////// Extensibilité ////////////////////////////////////////////////////////

describe('registre d’outils et de présentations', () => {
  beforeEach(() => resetAiCapabilityCache());

  it('un outil enregistré est proposé au modèle, exécuté, dédoublonné et affiché', async () => {
    let runs = 0;
    registerAiTool({
      def: { name: 'list_tasks', description: 'Liste les tâches.', inputSchema: { type: 'object', properties: {} } },
      promptHint: 'list_tasks : liste les tâches de l’utilisatrice.',
      run: async () => {
        runs += 1;
        return { text: '2 tâches', isError: false };
      },
    });
    registerStepPresenter('list_tasks', {
      start: () => ({ kind: 'other', label: '✅ Tâches' }),
      finish: (o) => ({ status: 'done', label: `✅ Tâches → ${o.text}` }),
    });
    const { deps } = vault({ assistant: true });
    const { http, sent } = fakeServer([() => toolCall('list_tasks', {}), () => toolCall('list_tasks', {}), () => say('Deux tâches.')]);
    const result = await runTurn(http, deps);
    expect(runs).toBe(1);
    expect((sent[0].body.tools as { function: { name: string } }[]).map((t) => t.function.name)).toContain('list_tasks');
    expect(sent[0].body.messages[0].content).toContain('list_tasks : liste les tâches');
    expect(result.process?.steps[0].label).toBe('✅ Tâches → 2 tâches');
    expect(result.process?.steps[1].repeated).toBe(true);
    const step = finishStep(stepForCall('s1', 'list_tasks', {}), 'list_tasks', {}, { text: '0 tâche', isError: false });
    expect(step.label).toBe('✅ Tâches → 0 tâche');
  });
});
