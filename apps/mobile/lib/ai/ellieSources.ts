// ✒️ 123ECRITURE — lib/ai/ellieSources.ts — sources d'Ellie : tâches, calendrier, vue graphique
//////////////////////////////////////////////////////////////////////////////
//
// En plus du coffre (search, list_files, read_file) et du web, Ellie peut
// interroger — en LECTURE SEULE — trois sources de l'application, pour
// raisonner sur l'ensemble façon « notebook » (cite ses sources, fait des
// liens) :
//   • ✅ tasks    → list_tasks                    (ellieSourceTasks.ts)
//   • 📅 calendar → list_events                   (ellieSourceTasks.ts)
//   • 🕸 graph    → graph_links, graph_neighbors, graph_top, graph_orphans,
//                   graph_group                    (ellieSourceGraph.ts)
// Ce fichier : le registre des sources, les consignes données au modèle,
// les droits, et l'exécution (`runSourceTool`) appelée par ellieChat.ts.
//
// Invariants du fichier :
//   • Chaque appel relit les réglages (deps.load) : verrous, dossiers
//     autorisés, case de la source, désactivation s'appliquent tout de suite.
//   • Droits : passerelle activée ET permission « Lire » accordée (« Demander »
//     = refus, comme partout) ET case de la source cochée (Paramètres → IA /
//     Passerelle, `disabledSources` : absent = tout activé).
//   • TÂCHES et CALENDRIER n'appartiennent à aucun dossier : dès que des
//     « dossiers autorisés » sont renseignés, ils restent fermés à l'IA
//     (refus expliqué). Les [[liens]] qu'ils contiennent vers une note
//     verrouillée / hors dossiers autorisés sont masqués.
//   • GRAPHE : l'index n'est construit que sur les notes VISIBLES pour l'IA
//     (lecture de ces seules notes, comme read_file).
//   • Chaque appel est JOURNALISÉ (deps.log), refus compris.
//   • Aucune écriture, nulle part.
//
//////////////////////////////////////////////////////////////////////////////

import { decideAiAction, isVisibleToAi, type AiGatewaySettings, type AiJournalEntry } from './aiPolicy';
import type { EllieExtraTool, EllieToolEnv } from './ellieChat';
import type { EllieToolDef } from './ellieClient';
import './ellieSourceSteps';
import { ELLIE_SOURCE_IDS, type EllieSource } from './ellieSourceIds';
import type { EllieSourceDeps } from './ellieSourceTypes';
import { loadEllieGraph } from './ellieGraphIndex';
import { findNote, GRAPH_TOOL_DEFS, GRAPH_TOOL_NAMES, runGraphTool } from './ellieSourceGraph';
import {
  dayLabelFr,
  EVENTS_FILE,
  LIST_EVENTS_DESCRIPTION,
  LIST_EVENTS_SCHEMA,
  LIST_TASKS_DESCRIPTION,
  LIST_TASKS_SCHEMA,
  parseEvents,
  parseTasksData,
  runListEvents,
  runListTasks,
  TASK_LISTS_FILE,
  TASKS_FILE,
  type NoteLinkContext,
} from './ellieSourceTasks';
import { toIsoDate } from '../calendar/calendarDates';
import { buildLinkIndex } from '../graph/linkIndex';
import { createWikilinkResolver } from '../notes/wikilinkResolution';
import { filterVisibleTree, flattenVaultFiles } from './ellieVault';

//////// 1. Registre des sources /////////////////////////////////////////////

export { ELLIE_SOURCE_IDS, normalizeDisabledSources } from './ellieSourceIds';
export type { EllieSource };

export const ELLIE_SOURCES: { id: EllieSource; icon: string; label: string; tools: readonly string[] }[] = [
  { id: 'tasks', icon: '✅', label: 'Tâches', tools: ['list_tasks'] },
  { id: 'calendar', icon: '📅', label: 'Calendrier', tools: ['list_events'] },
  { id: 'graph', icon: '🕸', label: 'Vue graphique (liens entre notes)', tools: GRAPH_TOOL_NAMES },
];

export function sourceOfTool(name: string): EllieSource | null {
  return ELLIE_SOURCES.find((s) => s.tools.includes(name))?.id ?? null;
}

export function isSourceTool(name: string): boolean {
  return sourceOfTool(name) !== null;
}

// Sources actives d'après les réglages d'Ellie : tout, sauf `disabledSources`.
export function enabledSources(chat: { disabledSources?: readonly string[] }): EllieSource[] {
  const off = new Set(chat.disabledSources ?? []);
  return ELLIE_SOURCE_IDS.filter((id) => !off.has(id));
}

export function sourceToolDefs(sources: readonly EllieSource[]): EllieToolDef[] {
  const defs: EllieToolDef[] = [];
  if (sources.includes('tasks')) defs.push({ name: 'list_tasks', description: LIST_TASKS_DESCRIPTION, inputSchema: LIST_TASKS_SCHEMA });
  if (sources.includes('calendar')) defs.push({ name: 'list_events', description: LIST_EVENTS_DESCRIPTION, inputSchema: LIST_EVENTS_SCHEMA });
  if (sources.includes('graph')) defs.push(...GRAPH_TOOL_DEFS.map((d) => ({ name: d.name, description: d.description, inputSchema: d.inputSchema as Record<string, unknown> })));
  return defs;
}

// Sources actives pour ce tour : cases cochées ET dépendances fournies par
// l'hôte (`vault.sources` : absent hors de l'app, ex. passerelle MCP).
export function activeSourceIds(env: Pick<EllieToolEnv, 'settings' | 'vault'>): EllieSource[] {
  return env.vault.sources ? enabledSources(env.settings) : [];
}

// Les outils-sources, dans le registre d'outils d'Ellie (ellieChat.ts :
// registerEllieTool). L'affichage dans la démarche : ellieSourceSteps.ts.
export const SOURCE_TOOLS: EllieExtraTool[] = ELLIE_SOURCES.flatMap((src) =>
  sourceToolDefs([src.id]).map((def): EllieExtraTool => ({
    def,
    enabled: (env) => activeSourceIds(env).includes(src.id),
    run: (args, env) =>
      env.vault.sources
        ? runSourceTool(def.name, args, { load: env.vault.load, log: env.vault.log, client: env.vault.client, sources: env.vault.sources, enabled: enabledSources(env.settings) })
        : Promise.resolve({ text: 'Refusé : source indisponible ici.', isError: true }),
  })),
);

//////// 2. Consignes données au modèle //////////////////////////////////////

export function buildSourcesPrompt(sources: readonly EllieSource[], now: Date = new Date()): string {
  if (sources.length === 0) return '';
  const lines = ['AUTRES SOURCES (lecture seule) :'];
  if (sources.includes('tasks')) lines.push('- list_tasks : les tâches (par liste, statut, échéance, note liée, mot). Pour « qu’ai-je à faire », « en retard », « les tâches du projet X ».');
  if (sources.includes('calendar')) lines.push('- list_events : le calendrier sur une période (today, tomorrow, week, month, ou des dates).');
  if (sources.includes('graph')) {
    lines.push(
      '- graph_links (liens sortants, rétroliens, groupe d’une note), graph_neighbors (voisins à distance 1 ou 2), graph_top (notes les plus connectées), graph_orphans (notes sans lien), graph_group (groupe de couleur) : la vue graphique, c’est-à-dire les liens [[...]] entre les notes.',
    );
  }
  lines.push(
    'Règles : pour une question sur l’agenda ou les tâches, appelle l’outil au lieu de deviner. ' +
      (sources.includes('graph')
        ? 'search et read_file donnent le CONTENU des notes ; graph_* donne la STRUCTURE (qui cite quoi). Pour comprendre un sujet : search, puis graph_neighbors sur la note centrale, puis read_file sur une ou deux voisines. '
        : '') +
      'Appuie ta réponse sur ces sources comme un carnet de recherche : dis d’où vient chaque information (tâche, évènement, note) et cite chaque note en [[Nom]] avec le nom exact donné par l’outil. ' +
      'N’invente jamais une tâche, un évènement ou un lien : si l’outil ne renvoie rien, dis-le. ' +
      `Aujourd’hui : ${dayLabelFr(toIsoDate(now), now)} ${now.getFullYear()}.`,
  );
  return lines.join('\n');
}

//////// 3. Droits ///////////////////////////////////////////////////////////

// null = autorisé ; sinon la raison du refus (affichée à Ellie et dans le journal).
export function sourceDenied(source: EllieSource, settings: AiGatewaySettings, locked: readonly string[]): string | null {
  const read = decideAiAction(settings, locked, { action: 'read', path: '' });
  if (read.decision !== 'allow') return read.reason;
  if ((source === 'tasks' || source === 'calendar') && settings.allowedFolders.length > 0) {
    return `les ${source === 'tasks' ? 'tâches' : 'évènements'} n’appartiennent à aucun dossier : l’IA est limitée à des dossiers autorisés, elles restent fermées.`;
  }
  return null;
}

//////// 4. Exécution ////////////////////////////////////////////////////////

export type { EllieSourceDeps };

export type RunSourceToolContext = {
  load: () => Promise<{ settings: AiGatewaySettings; locked: string[] }>;
  log: (entry: AiJournalEntry) => void;
  client?: string;
  sources: EllieSourceDeps;
  enabled: readonly EllieSource[];
};

async function readOptional(read: (p: string) => Promise<string>, relPath: string): Promise<string | null> {
  try {
    return await read(relPath);
  } catch {
    return null;
  }
}

function labelOf(name: string, args: Record<string, unknown>): string {
  const detail = ['path', 'folder', 'list', 'period', 'query', 'note', 'from'].map((k) => (typeof args[k] === 'string' ? (args[k] as string).trim() : '')).find(Boolean);
  return detail ? `${name} : ${detail}` : name;
}

export async function runSourceTool(name: string, args: Record<string, unknown>, ctx: RunSourceToolContext): Promise<{ text: string; isError: boolean }> {
  const source = sourceOfTool(name);
  if (!source) return { text: `Outil inconnu : ${name}`, isError: true };
  const { settings, locked } = await ctx.load();
  const now = ctx.sources.now?.() ?? new Date();
  const startedAt = Date.now();
  const log = (decision: AiJournalEntry['decision'], reason: string) =>
    ctx.log({
      at: now.toISOString(),
      action: 'read',
      tool: name,
      source: 'assistant',
      path: labelOf(name, args),
      decision,
      reason,
      resultSummary: decision === 'deny' ? `Refusé : ${reason}` : reason,
      durationMs: Math.max(0, Date.now() - startedAt),
      ...(ctx.client ? { client: ctx.client } : {}),
    });
  const meta = ELLIE_SOURCES.find((s) => s.id === source);

  if (!ctx.enabled.includes(source)) {
    const reason = `la source « ${meta?.label ?? source} » est désactivée (Paramètres → IA / Passerelle).`;
    log('deny', reason);
    return { text: `Refusé : ${reason}`, isError: true };
  }
  const denied = sourceDenied(source, settings, locked);
  if (denied) {
    log('deny', denied);
    return { text: `Refusé : ${denied}`, isError: true };
  }

  try {
    const deps = ctx.sources;
    const visible = (relPath: string) => isVisibleToAi(settings, locked, relPath);
    const fullTree = await deps.listTree();
    let result: { text: string; isError: boolean };

    if (source === 'graph') {
      const graph = await loadEllieGraph({
        vaultKey: (await deps.vaultKey?.()) ?? 'default',
        tree: filterVisibleTree(fullTree, visible),
        readNote: (p) => (visible(p) ? deps.readNote(p) : Promise.reject(new Error('refusé'))),
        groups: deps.graphGroups?.() ?? [],
        linkSnapshot: deps.linkSnapshot?.(),
        now: () => (deps.now ?? (() => new Date()))().getTime(),
      });
      result = runGraphTool(name, args, graph);
    } else {
      const everyNote = flattenVaultFiles(fullTree).map((relPath) => ({ relPath, name: nameOf(relPath) }));
      const resolveAll = createWikilinkResolver(everyNote).resolve;
      const visibleNotes = everyNote.filter((n) => visible(n.relPath));
      const links: NoteLinkContext = { resolveAll, visible: new Set(visibleNotes.map((n) => n.relPath)) };
      if (name === 'list_tasks') {
        const data = parseTasksData(await readOptional(deps.readConfig, TASKS_FILE), await readOptional(deps.readConfig, TASK_LISTS_FILE));
        const visibleIndex = buildLinkIndex(visibleNotes, new Map());
        result = runListTasks({
          args,
          tasks: data.tasks,
          lists: data.lists,
          now,
          links,
          resolveVisibleNote: (raw) => {
            const found = findNote(visibleIndex, raw);
            return found && 'note' in found ? { relPath: found.note.relPath, name: found.note.name } : null;
          },
        });
      } else {
        result = runListEvents({ args, events: parseEvents(await readOptional(deps.readConfig, EVENTS_FILE)), now, links });
      }
    }
    log(result.isError ? 'deny' : 'allow', result.text.split('\n')[0].slice(0, 160));
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log('deny', message);
    return { text: `Erreur : ${message}`, isError: true };
  }
}

function nameOf(relPath: string): string {
  const file = relPath.slice(relPath.lastIndexOf('/') + 1);
  const dot = file.lastIndexOf('.');
  return dot > 0 ? file.slice(0, dot) : file;
}
