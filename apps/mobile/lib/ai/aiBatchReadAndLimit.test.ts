import { describe, expect, it } from 'vitest';

import {
  AI_MAX_TOOL_CALLS,
  AI_TOOL_BUDGET_CHARS,
  AI_TOOL_BUDGET_MAX_CHARS,
  callKey,
  resolveAiToolBudgetChars,
  runAiTurn,
} from './aiChat';
import type { AiHttp } from './aiClient';
import { DEFAULT_AI_GATEWAY, type AiGatewaySettings, type AiJournalEntry } from './aiPolicy';
import { consultedPaths, fallbackSummary, finishStep, stepForCall } from './aiProcess';
import {
  AI_MAX_TOOL_CALLS_DEFAULT,
  AI_MAX_TOOL_CALLS_MAX,
  AI_MAX_TOOL_CALLS_MIN,
  DEFAULT_AI_CHAT,
  normalizeAiChat,
  normalizeAiMaxToolCalls,
  resolveAiMaxToolCalls,
} from './aiSettings';
import { MCP_BATCH_READ_MAX_FILES, runVaultAiToolDetailed, type McpDeps } from './mcpCore';

function makeDeps(
  files: Record<string, string>,
  opts: {
    locked?: string[];
    lockedFolders?: string[];
    maxReadChars?: number;
    vaultName?: string;
  } = {},
) {
  const journal: AiJournalEntry[] = [];
  const settings: AiGatewaySettings = {
    ...DEFAULT_AI_GATEWAY,
    enabled: true,
    lockedFolders: opts.lockedFolders ?? [],
  };
  const deps: McpDeps = {
    load: async () => ({ settings, locked: opts.locked ?? [] }),
    listFiles: async () => Object.keys(files),
    readFile: async (relPath) => {
      if (!(relPath in files)) throw new Error('ENOENT');
      return files[relPath];
    },
    log: (entry) => journal.push(entry),
    source: 'assistant',
    vaultName: opts.vaultName ?? 'Mon Coffre',
    ...(opts.maxReadChars !== undefined ? { maxReadChars: opts.maxReadChars } : {}),
  };
  return { deps, journal, settings };
}

function fakeAiServer(replies: (() => string)[]) {
  const sent: { body: { messages: { role: string; content: string }[]; tools?: unknown } }[] = [];
  let idx = 0;
  const http: AiHttp = {
    request: async ({ body }) => {
      const parsed = JSON.parse(body ?? '{}') as { messages: { role: string; content: string }[]; tools?: unknown };
      sent.push({ body: parsed });
      const reply = replies[Math.min(idx, replies.length - 1)]();
      idx += 1;
      return { ok: true, status: 200, text: reply };
    },
  };
  return { http, sent };
}

const toolCall = (name: string, args: Record<string, unknown>) =>
  JSON.stringify({ message: { content: '', tool_calls: [{ function: { name, arguments: args } }] } });
const say = (content: string) => JSON.stringify({ message: { content } });

describe('read_files — lecture groupée', () => {
  it('lit plusieurs fichiers en un seul appel avec en-têtes clairs et journal précis', async () => {
    const { deps, journal } = makeDeps({
      'Personnages/Alice.md': 'Alice est une héroïne.',
      'Personnages/Bob.md': 'Bob est son allié.',
      'Personnages/Charlie.md': 'Charlie garde un secret.',
    });

    const run = await runVaultAiToolDetailed('read_files', {
      paths: ['Personnages/Alice.md', 'Personnages/Bob.md'],
    }, deps);

    expect(run.result.isError).toBeUndefined();
    const out = run.result.content[0].text;
    expect(out).toContain('=== Personnages/Alice.md ===\nAlice est une héroïne.');
    expect(out).toContain('=== Personnages/Bob.md ===\nBob est son allié.');
    expect(out).not.toContain('Charlie');
    expect(run.trace.total).toBe(2);
    expect(run.trace.entries?.map((e) => e.path)).toEqual(['Personnages/Alice.md', 'Personnages/Bob.md']);
    expect(journal).toHaveLength(1);
    expect(journal[0].tool).toBe('read_files');
    expect(journal[0].resultSummary).toMatch(/^2 fichiers lus \(/);
  });

  it('résout les chemins avec accents/émojis et protège strictement les fichiers verrouillés', async () => {
    const { deps, journal } = makeDeps(
      {
        "2. 🦸🏼 L'HOMME VOLANT/📖 STORYTELLING/Héros.md": 'Fiche héros.',
        "2. 🦸🏼 L'HOMME VOLANT/🔒 Privé/Secret.md": 'NE JAMAIS DIVULGUER',
        'Notes/image.png': 'PNG\u0000BINARY',
      },
      { lockedFolders: ["2. 🦸🏼 L'HOMME VOLANT/🔒 Privé"] },
    );

    const run = await runVaultAiToolDetailed('read_files', {
      paths: [
        "L'Homme Volant/Storytelling/Heros",
        "L'Homme Volant/Prive/Secret.md",
        'Notes/image.png',
        'Notes/inexistant.md',
      ],
    }, deps);

    expect(run.result.isError).toBeUndefined();
    const out = run.result.content[0].text;
    expect(out).toContain("=== 2. 🦸🏼 L'HOMME VOLANT/📖 STORYTELLING/Héros.md ===\nFiche héros.");
    expect(out).not.toContain('NE JAMAIS DIVULGUER');
    expect(out).toContain('[Verrouillé / inaccessible');
    expect(out).toContain('[Fichier binaire : lecture refusée.]');
    expect(out).toContain('[Fichier introuvable.]');
    expect(run.trace.total).toBe(1);
    expect(run.trace.hidden).toBe(1);
    expect(journal[0].resultSummary).toContain('1 fichier lu');
    expect(journal[0].resultSummary).toContain('1 verrouillé');
  });

  it('refuse proprement si tous les chemins demandés sont verrouillés', async () => {
    const { deps } = makeDeps(
      { 'Privé/Secret.md': 'TOP SECRET' },
      { locked: ['Privé/Secret.md'] },
    );

    const run = await runVaultAiToolDetailed('read_files', { paths: ['Privé/Secret.md'] }, deps);
    expect(run.result.isError).toBe(true);
    expect(run.result.content[0].text).not.toContain('TOP SECRET');
    expect(run.trace.denied?.kind).toBe('locked');
  });

  it('lit un dossier avec depth 1 par défaut puis depth 2, en excluant les dossiers verrouillés', async () => {
    const { deps } = makeDeps(
      {
        'Storytelling/Plan.md': 'Plan général',
        'Storytelling/Principaux/Alice.md': 'Alice principale',
        'Storytelling/Principaux/Deep/Sous.md': 'Trop profond',
        'Storytelling/Secrets/Top.md': 'SECRET VERROUILLÉ',
        'Storytelling/cover.png': 'PNG\u0000',
      },
      { lockedFolders: ['Storytelling/Secrets'] },
    );

    const d1 = await runVaultAiToolDetailed('read_files', { folder: 'Storytelling' }, deps);
    expect(d1.result.isError).toBeUndefined();
    expect(d1.trace.total).toBe(1);
    expect(d1.result.content[0].text).toContain('=== Storytelling/Plan.md ===');
    expect(d1.result.content[0].text).not.toContain('Alice principale');
    expect(d1.result.content[0].text).not.toContain('SECRET VERROUILLÉ');

    const d2 = await runVaultAiToolDetailed('read_files', { folder: 'Storytelling', depth: 2 }, deps);
    expect(d2.result.isError).toBeUndefined();
    expect(d2.trace.total).toBe(2);
    expect(d2.result.content[0].text).toContain('=== Storytelling/Plan.md ===');
    expect(d2.result.content[0].text).toContain('=== Storytelling/Principaux/Alice.md ===');
    expect(d2.result.content[0].text).not.toContain('Trop profond');
    expect(d2.result.content[0].text).not.toContain('SECRET VERROUILLÉ');
    expect(d2.trace.hidden).toBe(1);
  });

  it('répartit équitablement le budget de caractères (water-filling) et indique offset en cas de troncature', async () => {
    const { deps } = makeDeps(
      {
        'Notes/Courte.md': 'Court.',
        'Notes/LongueA.md': 'A'.repeat(2000),
        'Notes/LongueB.md': 'B'.repeat(2000),
      },
      { maxReadChars: 1006 },
    );

    const run = await runVaultAiToolDetailed('read_files', {
      paths: ['Notes/Courte.md', 'Notes/LongueA.md', 'Notes/LongueB.md'],
    }, deps);

    expect(run.result.isError).toBeUndefined();
    const out = run.result.content[0].text;
    // Courte.md (6 car.) est lue intégralement, laissant 500 car. chacune à LongueA et LongueB.
    expect(out).toContain('=== Notes/Courte.md ===\nCourt.');
    expect(out).toContain('offset: 500');
    expect(run.trace.truncated).toBe(true);
    expect(run.trace.chars).toBe(1006);
  });

  it('plafonne à MCP_BATCH_READ_MAX_FILES (20) fichiers et exige paths ou folder', async () => {
    const many: Record<string, string> = {};
    for (let i = 1; i <= 25; i += 1) many[`Lot/n${String(i).padStart(2, '0')}.md`] = `Contenu ${i}`;
    const { deps } = makeDeps(many);

    const empty = await runVaultAiToolDetailed('read_files', {}, deps);
    expect(empty.result.isError).toBe(true);
    expect(empty.result.content[0].text).toMatch(/paths.*folder/);

    const capped = await runVaultAiToolDetailed('read_files', { folder: 'Lot' }, deps);
    expect(capped.result.isError).toBeUndefined();
    expect(capped.trace.total).toBe(MCP_BATCH_READ_MAX_FILES);
    expect(capped.result.content[0].text).toContain('Plafond de 20 fichiers');
  });

  it('produit une étape de démarche claire, des liens consultés et un résumé de secours complet', async () => {
    const { deps } = makeDeps({
      'Personnages/Alice.md': 'Contenu Alice',
      'Personnages/Bob.md': 'Contenu Bob',
    });
    const args = { folder: 'Personnages' };
    const start = stepForCall('s1', 'read_files', args);
    expect(start.liveLabel).toContain('Lit les notes de Personnages');

    const run = await runVaultAiToolDetailed('read_files', args, deps);
    const done = finishStep(start, 'read_files', args, {
      text: run.result.content[0].text,
      isError: Boolean(run.result.isError),
      trace: run.trace,
    });
    expect(done.status).toBe('done');
    expect(done.label).toContain('2 fichiers lus');
    expect(done.entries?.map((e) => e.path)).toEqual(['Personnages/Alice.md', 'Personnages/Bob.md']);

    const consulted = consultedPaths([{ steps: [done] }]);
    expect(consulted.notes).toEqual(['Personnages/Alice.md', 'Personnages/Bob.md']);
    const fallback = fallbackSummary([done], 'limit');
    expect(fallback).toContain('[[Alice]]');
    expect(fallback).toContain('[[Bob]]');
  });

  it('supporte le paramètre vault via resolveVault (multi-coffres tolérant)', async () => {
    const other = makeDeps({ 'Bio.md': 'Contenu autre coffre.' }, { vaultName: '🌱 Épanouissement personnel' });
    const main = makeDeps({ 'Local.md': 'Coffre actif.' }, { vaultName: 'Coffre actif' });
    main.deps.resolveVault = async (vaultArg) => {
      if (vaultArg && /epanouissement/i.test(vaultArg)) {
        return { id: 'v2', name: '🌱 Épanouissement personnel', deps: other.deps };
      }
      return { id: 'v1', name: 'Coffre actif', deps: main.deps };
    };

    const run = await runVaultAiToolDetailed('read_files', { vault: 'Epanouissement personnel', paths: ['Bio.md'] }, main.deps);
    expect(run.result.isError).toBeUndefined();
    expect(run.result.content[0].text).toContain('=== Bio.md ===\nContenu autre coffre.');
    expect(run.trace.vault).toBe('🌱 Épanouissement personnel');
  });

  it('dédoublonne callKey indépendamment de l’ordre des chemins et de la casse', () => {
    expect(callKey('read_files', { paths: ['B.md', 'A.md'] })).toBe(callKey('read_files', { paths: ['a', 'b.md'] }));
    expect(callKey('read_files', { folder: 'Storytelling/' })).toBe(callKey('read_files', { folder: 'storytelling', depth: 1 }));
    expect(callKey('read_files', { folder: 'Storytelling', depth: 1 })).not.toBe(callKey('read_files', { folder: 'Storytelling', depth: 2 }));
  });
});

describe('maxToolCalls — limite d’appels réglable et budget proportionnel', () => {
  it('normalise et borne maxToolCalls entre 4 et 50 (défaut 16)', () => {
    expect(AI_MAX_TOOL_CALLS).toBe(AI_MAX_TOOL_CALLS_DEFAULT);
    expect(AI_MAX_TOOL_CALLS_DEFAULT).toBe(16);
    expect(normalizeAiMaxToolCalls(undefined)).toBeUndefined();
    expect(normalizeAiMaxToolCalls('25')).toBeUndefined();
    expect(normalizeAiMaxToolCalls(Number.NaN)).toBeUndefined();
    expect(normalizeAiMaxToolCalls(1)).toBe(AI_MAX_TOOL_CALLS_MIN);
    expect(normalizeAiMaxToolCalls(100)).toBe(AI_MAX_TOOL_CALLS_MAX);
    expect(normalizeAiMaxToolCalls(24.6)).toBe(25);
    expect(resolveAiMaxToolCalls(undefined)).toBe(16);
    expect(resolveAiMaxToolCalls(40)).toBe(40);

    expect(normalizeAiChat({}).maxToolCalls).toBeUndefined();
    expect(normalizeAiChat({ maxToolCalls: 25 }).maxToolCalls).toBe(25);
    expect(normalizeAiChat({ maxToolCalls: 2 }).maxToolCalls).toBe(4);
    expect(normalizeAiChat({ maxToolCalls: 999 }).maxToolCalls).toBe(50);
  });

  it('étend proportionnellement le budget de caractères au-delà de 8 appels (plafonné à 180 000)', () => {
    expect(resolveAiToolBudgetChars(4)).toBe(AI_TOOL_BUDGET_CHARS);
    expect(resolveAiToolBudgetChars(8)).toBe(48_000);
    expect(resolveAiToolBudgetChars(16)).toBe(96_000);
    expect(resolveAiToolBudgetChars(25)).toBe(150_000);
    expect(resolveAiToolBudgetChars(40)).toBe(AI_TOOL_BUDGET_MAX_CHARS);
    expect(resolveAiToolBudgetChars(50)).toBe(AI_TOOL_BUDGET_MAX_CHARS);
  });

  it('runAiTurn respecte une limite personnalisée (ex. 5 appels) dans le prompt et la boucle', async () => {
    const { deps, settings } = makeDeps({ 'A.md': 'a' });
    const { http, sent } = fakeAiServer([
      ...Array.from({ length: 8 }, (_, i) => () => toolCall('search', { query: `q${i}` })),
      () => say('Terminé.'),
    ]);
    // Remplacer la réponse quand tools est absent.
    const cappedHttp: AiHttp = {
      request: async (input) => {
        const res = await http.request(input);
        const body = JSON.parse(input.body ?? '{}') as { tools?: unknown };
        return body.tools ? res : { ...res, text: say('Terminé.') };
      },
    };

    const result = await runAiTurn({
      settings: { ...DEFAULT_AI_CHAT, maxToolCalls: 5 },
      gateway: settings,
      history: [],
      userText: 'Explore tout',
      includeNote: false,
      note: null,
      http: cappedHttp,
      vault: deps,
    });

    expect(sent[0].body.messages[0].content).toContain('Tu disposes de 5 appels d’outils au plus par réponse.');
    expect(result.process?.steps).toHaveLength(5);
    expect(sent.at(-1)?.body.messages.at(-1)?.content).toContain('limite de 5 appels d’outils');
    expect(result.content).toBe('Terminé.');
  });

  it('runAiTurn avec maxToolCalls: 25 permet de lire plus de 48 000 caractères sans coupure prématurée', async () => {
    const { deps, settings } = makeDeps({
      'N1.md': 'X'.repeat(30_000),
      'N2.md': 'Y'.repeat(30_000),
    });
    const { http, sent } = fakeAiServer([
      () => toolCall('read_file', { path: 'N1.md' }),
      () => toolCall('read_file', { path: 'N2.md' }),
      () => say('Les deux notes sont lues en entier.'),
    ]);

    const result = await runAiTurn({
      settings: { ...DEFAULT_AI_CHAT, maxToolCalls: 25 },
      gateway: settings,
      history: [],
      userText: 'Lis N1 et N2',
      includeNote: false,
      note: null,
      http,
      vault: deps,
    });

    const totalToolChars = sent
      .at(-1)!
      .body.messages.filter((m) => m.role === 'tool')
      .reduce((n, m) => n + m.content.length, 0);
    expect(totalToolChars).toBe(60_000);
    expect(result.process?.steps[1].truncated).toBeUndefined();
    expect(result.content).toBe('Les deux notes sont lues en entier.');
  });
});
