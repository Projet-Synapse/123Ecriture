// ✒️ 123ECRITURE — lib/ai/mcpCore.ts — cœur unifié MCP & passerelle multi-coffres IA
//////////////////////////////////////////////////////////////////////////////
//
// Cœur du serveur MCP (protocole JSON-RPC 2.0 : initialize, tools/list,
// tools/call, ping) et des outils de la passerelle unifiée multi-coffres
// partagés entre :
//   • l'Assistant intégré (Assistant) ;
//   • le serveur MCP local / réseau local sécurisé (electron/aiGateway.ts).
//
// Invariants du fichier :
//   • CHAQUE chemin passe par decideAiAction / isVisibleToAi (aiPolicy.ts) :
//     verrouillé, interne, dossier verrouillé ou action interdite →
//     jamais listé, lu, cherché ni modifié.
//   • Multi-coffres : si `resolveVault` est fourni, tout outil accepte un
//     paramètre optionnel `vault` (id ou nom) et vérifie l'autorisation
//     coffre par coffre sans changer le coffre actif.
//   • Écritures (create_file, edit_file, move_file, delete_file) :
//     - `deny`  → refus immédiat (journalisé) ;
//     - `ask`   → déposé dans la file de confirmation (`queueWrite`, journalisé) ;
//     - `allow` → exécuté directement (`write`, journalisé).
//   • Chaque appel d'outil est JOURNALISÉ (deps.log), refus compris.
//   • Réglages relus À CHAQUE appel (deps.load) : désactivation,
//     verrouillage, révocation s'appliquent immédiatement.
//
//////////////////////////////////////////////////////////////////////////////

import {
  decideAiAction,
  isVisibleToAi,
  normalizeIpAddress,
  type AiAction,
  type AiGatewaySettings,
  type AiJournalEntry,
  type AiJournalSource,
} from './aiPolicy';
import { formatNumberFr } from './aiActivity';
import { buildWritePreview, type AiEditMode, type AiPendingWriteRequest, type AiWriteOperation } from './aiWriteQueue';
import type { AiSourceDeps } from './aiSourceTypes';
import {
  foldLoose,
  formatOverview,
  formatTree,
  isNotePath,
  isUnderFolder,
  MAX_TREE_DEPTH,
  normalizeFolderArg,
  NO_RESULT_HINT,
  overviewOf,
  RELAXED_NOTICE,
  relaxedWords,
  resolveLoosePath,
  resolveParentFolderPath,
  resolveVaultSegmentPath,
  shouldRelax,
  similarFolders,
  treeOf,
} from './vaultQuery';

export const MCP_PROTOCOL_VERSION = '2025-06-18';
export const MCP_MAX_READ_BYTES = 512 * 1024;
const MAX_LIST = 2000;
const MAX_SEARCH_FILES = 5000;
const SEARCHABLE = /\.(md|mdx|txt|canvas|csv|json|ya?ml)$/i;

export type McpVaultSummary = {
  id: string;
  name: string;
  active?: boolean;
};

export type McpVaultWriteOps = {
  createFile: (relPath: string, content: string) => Promise<void>;
  editFile: (relPath: string, content: string, mode: AiEditMode) => Promise<void>;
  moveFile: (relPath: string, destPath: string) => Promise<void>;
  deleteFile: (relPath: string) => Promise<void>;
};

export type McpVaultIndexOps = {
  listTasks?: (args: Record<string, unknown>) => Promise<string>;
  listEvents?: (args: Record<string, unknown>) => Promise<string>;
  listProperties?: (args: Record<string, unknown>) => Promise<string>;
  listOccurrences?: (args: Record<string, unknown>) => Promise<string>;
  graphInfo?: (args: Record<string, unknown>) => Promise<string>;
};

export type McpResolvedVault = {
  id: string;
  name: string;
  deps: McpDeps;
};

export type McpDeps = {
  load: () => Promise<{ settings: AiGatewaySettings; locked: string[] }>;
  // Tous les FICHIERS du coffre (chemins relatifs, `/`).
  listFiles: () => Promise<string[]>;
  readFile: (relPath: string) => Promise<string>;
  log: (entry: AiJournalEntry) => void;
  now?: () => Date;
  client?: string;
  source?: AiJournalSource;
  vaultId?: string;
  vaultName?: string;
  // Recherche riche (noms + contenu, syntaxe de la recherche du coffre,
  // accents ignorés). Chaque résultat est refiltré par isVisibleToAi.
  search?: (query: string, limit: number) => Promise<McpSearchHit[]>;
  // Plafonds par appel (lecture / liste).
  maxReadChars?: number;
  maxListed?: number;
  // Profondeur par défaut de list_files quand `depth` n'est pas donné.
  listDepthDefault?: number;
  // Tâches, calendrier, vue graphique côté renderer (Assistant).
  sources?: AiSourceDeps;
  // Multi-coffres : liste des coffres autorisés + résolution par id/nom.
  listVaults?: () => Promise<McpVaultSummary[]>;
  resolveVault?: (vaultArg?: string) => Promise<McpResolvedVault | { error: string }>;
  // Opérations d'écriture (exécutées si politique = allow) et file de confirmation (ask).
  write?: McpVaultWriteOps;
  queueWrite?: (
    operation: AiWriteOperation,
    meta: { vaultId: string; vaultName: string; client?: string; source?: AiJournalSource },
  ) => Promise<AiPendingWriteRequest>;
  // Outils d'index multi-coffres (tâches, calendrier, propriétés, occurrences, graphe).
  index?: McpVaultIndexOps;
  // Confirmation inline dans la réponse de l'Assistant (Oui / Toujours / Non).
  inlineConfirm?: boolean;
  confirmed?: boolean;
  // Délégation directe vers le processus principal Desktop (passerelle unifiée).
  callGatewayTool?: (name: string, args: Record<string, unknown>, options?: McpToolRunOptions) => Promise<McpToolRun>;
};

export type AiInlineConfirmChoice = 'allow_once' | 'allow_always' | 'deny';

export type AiInlineConfirmRequest = {
  id: string;
  action: AiAction;
  tool: string;
  vaultId: string;
  vaultName: string;
  path: string;
  destPath?: string;
  preview: string;
  reason: string;
};

export type McpToolRunOptions = {
  inlineConfirm?: boolean;
  confirmed?: boolean;
};

export type McpSearchHit = { relPath: string; snippet?: string; relaxed?: boolean };

type JsonRpcRequest = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

export type McpToolSchema = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

const VAULT_PROP = {
  type: 'string',
  description:
    'Optionnel : laisse vide (ou omets ce paramètre) pour utiliser le coffre actif. Sinon, indique un nom ou identifiant retourné par list_vaults.',
};

export const MCP_TOOLS: McpToolSchema[] = [
  {
    name: 'list_files',
    description:
      'Liste les fichiers d’un coffre 123Ecriture accessibles à l’IA (chemins relatifs). Optionnel : un dossier de départ, la profondeur et le coffre.',
    inputSchema: {
      type: 'object',
      properties: {
        vault: VAULT_PROP,
        folder: { type: 'string', description: 'Dossier relatif, ex. « Projets/Roman ». Vide = tout.' },
        depth: { type: 'number', description: 'Niveaux de sous-dossiers à montrer (1 à 3) : arborescence compacte, plafonnée.' },
        limit: { type: 'number', description: 'Nombre maximum d’entrées renvoyées.' },
      },
    },
  },
  {
    name: 'read_file',
    description: 'Lit le contenu texte (Markdown ou texte) d’un fichier d’un coffre 123Ecriture, avec pagination optionnelle (offset, limit).',
    inputSchema: {
      type: 'object',
      properties: {
        vault: VAULT_PROP,
        path: { type: 'string', description: 'Chemin relatif, ex. « Projets/Roman/Chapitre 1.md ».' },
        offset: { type: 'number', description: 'Reprendre la lecture à ce nombre de caractères (suite d’une note longue).' },
        limit: { type: 'number', description: 'Nombre maximum de caractères à lire à partir d’offset.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'search',
    description:
      'Cherche un texte (casse, accents et apostrophes ignorés) dans les noms, chemins et contenus des notes accessibles. Si aucune note ne contient tous les mots, renvoie celles qui en contiennent au moins un.',
    inputSchema: {
      type: 'object',
      properties: {
        vault: VAULT_PROP,
        query: { type: 'string', description: 'Texte ou requête à chercher.' },
        limit: { type: 'number', description: 'Nombre maximum de résultats (défaut 20, max 100).' },
      },
      required: ['query'],
    },
  },
];

export const MCP_VAULT_LIST_TOOL: McpToolSchema = {
  name: 'list_vaults',
  description: 'Liste les coffres 123Ecriture explicitement autorisés pour l’IA (identifiant, nom et coffre actif).',
  inputSchema: {
    type: 'object',
    properties: {},
  },
};

export const MCP_INDEX_TOOLS: Record<keyof McpVaultIndexOps, McpToolSchema> = {
  listTasks: {
    name: 'list_tasks',
    description: 'Liste les tâches d’un coffre autorisé (filtrables par statut, liste, échéance ou mot-clé).',
    inputSchema: {
      type: 'object',
      properties: {
        vault: VAULT_PROP,
        status: { type: 'string', enum: ['open', 'done', 'all'], description: 'Statut : open (défaut), done, all.' },
        list: { type: 'string', description: 'Nom de la liste de tâches.' },
        query: { type: 'string', description: 'Mot-clé dans le titre ou la description.' },
        due: { type: 'string', enum: ['overdue', 'today', 'week', 'none', 'any'], description: 'Filtre d’échéance.' },
        limit: { type: 'number', description: 'Nombre maximum de résultats (défaut 50).' },
      },
    },
  },
  listEvents: {
    name: 'list_events',
    description: 'Liste les évènements du calendrier d’un coffre autorisé sur une période.',
    inputSchema: {
      type: 'object',
      properties: {
        vault: VAULT_PROP,
        period: { type: 'string', enum: ['today', 'tomorrow', 'week', 'next_week', 'month', 'next_7_days'], description: 'Période rapide.' },
        from: { type: 'string', description: 'Date de début YYYY-MM-DD.' },
        to: { type: 'string', description: 'Date de fin YYYY-MM-DD.' },
        query: { type: 'string', description: 'Mot-clé dans le titre ou les notes.' },
        limit: { type: 'number', description: 'Nombre maximum de résultats (défaut 50).' },
      },
    },
  },
  listProperties: {
    name: 'list_properties',
    description: 'Liste les définitions de propriétés du coffre autorisé et, en option, les valeurs utilisées dans les notes visibles.',
    inputSchema: {
      type: 'object',
      properties: {
        vault: VAULT_PROP,
        includeValues: { type: 'boolean', description: 'Si true, inclut un résumé des valeurs trouvées dans les notes visibles.' },
      },
    },
  },
  listOccurrences: {
    name: 'list_occurrences',
    description: 'Liste les occurrences (glossaire/termes suivis) d’un coffre autorisé, ou cherche les notes visibles contenant un mot donné.',
    inputSchema: {
      type: 'object',
      properties: {
        vault: VAULT_PROP,
        word: { type: 'string', description: 'Optionnel : mot exact à rechercher dans les notes visibles.' },
      },
    },
  },
  graphInfo: {
    name: 'graph_info',
    description: 'Explore le graphe des liens [[...]] entre notes visibles d’un coffre autorisé (liens, voisins, top connectées, orphelines).',
    inputSchema: {
      type: 'object',
      properties: {
        vault: VAULT_PROP,
        mode: { type: 'string', enum: ['links', 'neighbors', 'top', 'orphans'], description: 'Type d’analyse (défaut : top).' },
        path: { type: 'string', description: 'Chemin relatif de la note (requis pour links / neighbors).' },
        depth: { type: 'number', description: 'Profondeur des voisins (1 ou 2).' },
        limit: { type: 'number', description: 'Nombre maximum de résultats (défaut 30).' },
      },
    },
  },
};

export const MCP_WRITE_TOOLS: McpToolSchema[] = [
  {
    name: 'create_file',
    description: 'Crée un nouveau fichier dans un coffre autorisé. Passe par confirmation utilisateur si la politique est « ask ».',
    inputSchema: {
      type: 'object',
      properties: {
        vault: VAULT_PROP,
        path: { type: 'string', description: 'Chemin relatif du nouveau fichier (ex. « Notes/Idée.md »).' },
        content: { type: 'string', description: 'Contenu texte initial du fichier.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'edit_file',
    description: 'Modifie un fichier existant dans un coffre autorisé (replace, append ou prepend). Passe par confirmation si la politique est « ask ».',
    inputSchema: {
      type: 'object',
      properties: {
        vault: VAULT_PROP,
        path: { type: 'string', description: 'Chemin relatif du fichier à modifier.' },
        content: { type: 'string', description: 'Nouveau contenu ou texte à ajouter.' },
        mode: { type: 'string', enum: ['replace', 'append', 'prepend'], description: 'Mode de modification (défaut : replace).' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'move_file',
    description: 'Renomme ou déplace un fichier dans un coffre autorisé. Passe par confirmation si la politique est « ask ».',
    inputSchema: {
      type: 'object',
      properties: {
        vault: VAULT_PROP,
        path: { type: 'string', description: 'Chemin relatif actuel du fichier.' },
        destPath: { type: 'string', description: 'Nouveau chemin relatif dans le même coffre.' },
      },
      required: ['path', 'destPath'],
    },
  },
  {
    name: 'delete_file',
    description: 'Supprime un fichier vers la corbeille (.trash) d’un coffre autorisé. Passe par confirmation si la politique est « ask ».',
    inputSchema: {
      type: 'object',
      properties: {
        vault: VAULT_PROP,
        path: { type: 'string', description: 'Chemin relatif du fichier à placer dans la corbeille.' },
      },
      required: ['path'],
    },
  },
];

export function mcpToolsForDeps(deps: McpDeps): McpToolSchema[] {
  const tools: McpToolSchema[] = [];
  if (deps.listVaults || deps.resolveVault) tools.push(MCP_VAULT_LIST_TOOL);
  tools.push(...MCP_TOOLS);
  if (deps.index?.listTasks) tools.push(MCP_INDEX_TOOLS.listTasks);
  if (deps.index?.listEvents) tools.push(MCP_INDEX_TOOLS.listEvents);
  if (deps.index?.listProperties) tools.push(MCP_INDEX_TOOLS.listProperties);
  if (deps.index?.listOccurrences) tools.push(MCP_INDEX_TOOLS.listOccurrences);
  if (deps.index?.graphInfo) tools.push(MCP_INDEX_TOOLS.graphInfo);
  if (deps.write || deps.queueWrite) tools.push(...MCP_WRITE_TOOLS);
  return tools;
}

function text(t: string, isError = false): ToolResult {
  return isError ? { content: [{ type: 'text', text: t }], isError: true } : { content: [{ type: 'text', text: t }] };
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function snippetAround(content: string, index: number, length: number): string {
  const start = Math.max(0, index - 60);
  const end = Math.min(content.length, index + length + 60);
  return `${start > 0 ? '…' : ''}${content.slice(start, end).replace(/\s+/g, ' ').trim()}${end < content.length ? '…' : ''}`;
}

//////// Trace d'un appel (pour la « démarche » de l’Assistant) /////////////////////

export type McpTraceEntry = { path: string; folder?: boolean; info?: string };
export type McpDenialKind = 'locked' | 'outside' | 'permission' | 'disabled' | 'other';
export type McpTrace = {
  tool: string;
  vault?: string;
  path?: string;
  correctedFrom?: string;
  query?: string;
  depth?: number;
  entries?: McpTraceEntry[];
  total?: number;
  folders?: number;
  notes?: number;
  hidden?: number;
  chars?: number;
  truncated?: boolean;
  relaxed?: boolean;
  notFound?: boolean;
  pendingId?: string;
  confirmationNeeded?: AiInlineConfirmRequest;
  denied?: { kind: McpDenialKind; reason: string };
};
export type McpToolRun = { result: ToolResult; trace: McpTrace };

export const TRACE_ENTRIES_MAX = 60;
export const MAX_LIST_DEPTH = MAX_TREE_DEPTH;

export function denialKind(reason: string): McpDenialKind {
  if (/^« [^»]*» est hors des dossiers autorisés\./.test(reason)) return 'outside';
  if (/verrouillé/i.test(reason)) return 'locked';
  if (/désactivée/i.test(reason)) return 'disabled';
  if (/interdite|Confirmation requise/i.test(reason)) return 'permission';
  return 'other';
}

export async function runVaultAiTool(name: string, args: Record<string, unknown>, deps: McpDeps): Promise<ToolResult> {
  return (await runVaultAiToolDetailed(name, args, deps)).result;
}

export async function runVaultAiToolDetailed(
  name: string,
  args: Record<string, unknown>,
  deps: McpDeps,
  options?: McpToolRunOptions,
): Promise<McpToolRun> {
  if (deps.callGatewayTool) {
    return deps.callGatewayTool(name, args, options);
  }
  const startedAt = Date.now();
  const elapsedMs = () => Math.max(0, Date.now() - startedAt);

  // Outil multi-coffres : liste uniquement les coffres explicitement autorisés.
  if (name === 'list_vaults') {
    const { settings } = await deps.load();
    const at = (deps.now ?? (() => new Date()))().toISOString();
    if (!settings.enabled) {
      const reason = 'Passerelle IA désactivée.';
      deps.log({
        at,
        action: 'read',
        tool: 'list_vaults',
        path: 'list_vaults',
        decision: 'deny',
        reason,
        resultSummary: `Refusé : ${reason}`,
        durationMs: elapsedMs(),
        ...(deps.source ? { source: deps.source } : {}),
        ...(deps.client ? { client: deps.client } : {}),
      });
      return { result: text(`Refusé : ${reason}`, true), trace: { tool: name, denied: { kind: 'disabled', reason } } };
    }
    const vaults = deps.listVaults ? await deps.listVaults() : [];
    const vaultCountLabel = `${vaults.length} coffre${vaults.length > 1 ? 's' : ''} listé${vaults.length > 1 ? 's' : ''}`;
    deps.log({
      at,
      action: 'read',
      tool: 'list_vaults',
      path: 'list_vaults',
      decision: 'allow',
      reason: `${vaults.length} coffre(s) autorisé(s).`,
      resultSummary: vaultCountLabel,
      durationMs: elapsedMs(),
      ...(deps.source ? { source: deps.source } : {}),
      ...(deps.client ? { client: deps.client } : {}),
    });
    if (vaults.length === 0) {
      return {
        result: text('Aucun coffre n’est actuellement autorisé pour l’IA. Active au moins un coffre dans Paramètres → 🤖 IA / Passerelle.'),
        trace: { tool: name, total: 0 },
      };
    }
    const body = vaults
      .map((v) => `- ${v.name}${v.active ? ' (actif)' : ''} [id: ${v.id}]`)
      .join('\n');
    return {
      result: text(body),
      trace: { tool: name, total: vaults.length, entries: vaults.slice(0, TRACE_ENTRIES_MAX).map((v) => ({ path: v.name, info: v.active ? 'actif' : undefined })) },
    };
  }

  // Résolution multi-coffres : si resolveVault est fourni, cible le coffre demandé sans changer le coffre actif.
  let activeDeps = deps;
  let targetVaultId = deps.vaultId ?? 'default';
  let targetVaultName = deps.vaultName;
  if (deps.resolveVault) {
    const vaultArg = str(args.vault).trim() || undefined;
    const resolved = await deps.resolveVault(vaultArg);
    if ('error' in resolved) {
      const at = (deps.now ?? (() => new Date()))().toISOString();
      deps.log({
        at,
        action: 'read',
        tool: name,
        path: vaultArg ? `coffre : ${vaultArg}` : 'coffre actif',
        decision: 'deny',
        reason: resolved.error,
        resultSummary: `Refusé : ${resolved.error}`,
        durationMs: elapsedMs(),
        ...(deps.source ? { source: deps.source } : {}),
        ...(deps.client ? { client: deps.client } : {}),
      });
      return {
        result: text(`Refusé : ${resolved.error}`, true),
        trace: { tool: name, vault: vaultArg, denied: { kind: denialKind(resolved.error), reason: resolved.error } },
      };
    }
    activeDeps = resolved.deps;
    targetVaultId = resolved.id;
    targetVaultName = resolved.name;
  }

  const { settings, locked } = await activeDeps.load();
  const at = (activeDeps.now ?? (() => new Date()))().toISOString();
  const log = (
    action: AiJournalEntry['action'],
    path: string,
    decision: AiJournalEntry['decision'],
    reason: string,
    resultSummary?: string,
  ) =>
    activeDeps.log({
      at,
      action,
      tool: name,
      path,
      decision,
      reason,
      resultSummary: resultSummary ?? (decision === 'deny' ? `Refusé : ${reason}` : reason),
      durationMs: elapsedMs(),
      ...(activeDeps.source ? { source: activeDeps.source } : {}),
      ...(activeDeps.client ? { client: activeDeps.client } : {}),
      ...(targetVaultName ? { vault: targetVaultName } : {}),
    });
  const denied = (trace: McpTrace, reason: string): McpToolRun => ({
    result: text(`Refusé : ${reason}`, true),
    trace: { ...trace, ...(targetVaultName ? { vault: targetVaultName } : {}), denied: { kind: denialKind(reason), reason } },
  });
  const toEntries = (items: McpTraceEntry[]) => items.slice(0, TRACE_ENTRIES_MAX);

  // Outils d'index multi-coffres (tâches, calendrier, propriétés, occurrences, graphe).
  const indexMap: Record<string, { fn?: (a: Record<string, unknown>) => Promise<string>; action: AiAction }> = {
    list_tasks: { fn: activeDeps.index?.listTasks, action: 'read' },
    list_events: { fn: activeDeps.index?.listEvents, action: 'read' },
    list_properties: { fn: activeDeps.index?.listProperties, action: 'read' },
    list_occurrences: { fn: activeDeps.index?.listOccurrences, action: 'read' },
    graph_info: { fn: activeDeps.index?.graphInfo, action: 'read' },
  };
  if (name in indexMap) {
    const spec = indexMap[name];
    const base: McpTrace = { tool: name, ...(targetVaultName ? { vault: targetVaultName } : {}) };
    if (!spec.fn) return { result: text(`Outil « ${name} » indisponible dans ce contexte.`, true), trace: base };
    const d = decideAiAction(settings, locked, { action: spec.action, path: '' });
    if (d.decision !== 'allow') {
      log(spec.action, name, d.decision, d.reason);
      return denied(base, d.reason);
    }
    const output = await spec.fn(args);
    const indexProof = output.trim() ? `${formatNumberFr(output.length)} car. consultés` : 'Aucune donnée';
    log(spec.action, name, 'allow', 'Consulté.', indexProof);
    return { result: text(output), trace: base };
  }

  // Outils d'écriture sécurisés (create_file, edit_file, move_file, delete_file).
  if (name === 'create_file' || name === 'edit_file' || name === 'move_file' || name === 'delete_file') {
    const actionMap: Record<string, 'create' | 'edit' | 'move' | 'delete'> = {
      create_file: 'create',
      edit_file: 'edit',
      move_file: 'move',
      delete_file: 'delete',
    };
    const action = actionMap[name];
    const reqPath = str(args.path).replace(/\\/g, '/').replace(/^\/+/, '');
    const destPath = name === 'move_file' ? str(args.destPath).replace(/\\/g, '/').replace(/^\/+/, '') : undefined;
    const base: McpTrace = { tool: name, path: reqPath, ...(targetVaultName ? { vault: targetVaultName } : {}) };

    if (!reqPath) {
      const reason = 'Paramètre « path » manquant.';
      log(action, '', 'deny', reason);
      return denied(base, reason);
    }
    if (name === 'move_file' && !destPath) {
      const reason = 'Paramètre « destPath » manquant.';
      log(action, reqPath, 'deny', reason);
      return denied(base, reason);
    }
    if ((name === 'create_file' || name === 'edit_file') && typeof args.content !== 'string') {
      const reason = 'Paramètre « content » manquant.';
      log(action, reqPath, 'deny', reason);
      return denied(base, reason);
    }

    const preCheck = decideAiAction(settings, locked, {
      action,
      path: reqPath,
      ...(destPath !== undefined ? { destPath } : {}),
    }, targetVaultId);

    if (preCheck.decision === 'deny') {
      log(action, destPath ? `${reqPath} → ${destPath}` : reqPath, 'deny', preCheck.reason);
      return denied(base, preCheck.reason);
    }

    // Résolution souple des chemins (emojis, préfixes numériques, casse, accents)
    // AVANT re-vérification stricte des verrous et dossiers verrouillés.
    let resolvedPath = reqPath;
    let resolvedDestPath = destPath;
    const allFilesForWrite = await activeDeps.listFiles().catch(() => [] as string[]);
    if (allFilesForWrite.length > 0) {
      if (name === 'create_file') {
        const parentResolved = resolveParentFolderPath(reqPath, allFilesForWrite);
        if (parentResolved) resolvedPath = parentResolved;
      } else {
        if (!allFilesForWrite.includes(reqPath)) {
          const segMatch = resolveVaultSegmentPath(reqPath, allFilesForWrite, 'file').match;
          if (segMatch) resolvedPath = segMatch;
        }
        if (name === 'move_file' && destPath) {
          const destParentResolved = resolveParentFolderPath(destPath, allFilesForWrite);
          if (destParentResolved) resolvedDestPath = destParentResolved;
        }
      }
    }

    const d =
      resolvedPath !== reqPath || resolvedDestPath !== destPath
        ? decideAiAction(settings, locked, {
            action,
            path: resolvedPath,
            ...(resolvedDestPath !== undefined ? { destPath: resolvedDestPath } : {}),
          }, targetVaultId)
        : preCheck;

    const writeBase: McpTrace = {
      ...base,
      path: resolvedPath,
      ...(resolvedPath !== reqPath ? { correctedFrom: reqPath } : {}),
    };

    if (d.decision === 'deny') {
      log(action, resolvedDestPath ? `${resolvedPath} → ${resolvedDestPath}` : resolvedPath, 'deny', d.reason);
      return denied(writeBase, d.reason);
    }

    const rawMode = str(args.mode);
    const editMode: AiEditMode = rawMode === 'append' || rawMode === 'prepend' ? rawMode : 'replace';
    const operation: AiWriteOperation =
      name === 'create_file'
        ? { kind: 'create', path: resolvedPath, content: args.content as string }
        : name === 'edit_file'
          ? { kind: 'edit', path: resolvedPath, content: args.content as string, mode: editMode }
          : name === 'move_file'
            ? { kind: 'move', path: resolvedPath, destPath: resolvedDestPath ?? '' }
            : { kind: 'delete', path: resolvedPath };

    const useInline = Boolean(options?.inlineConfirm ?? activeDeps.inlineConfirm);
    const isConfirmed = Boolean(options?.confirmed ?? activeDeps.confirmed);
    if (d.decision === 'ask' && !(useInline && isConfirmed)) {
      if (useInline) {
        const confirmReq: AiInlineConfirmRequest = {
          id: `cf_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`,
          action,
          tool: name,
          vaultId: targetVaultId,
          vaultName: targetVaultName ?? 'Coffre actif',
          path: resolvedPath,
          ...(resolvedDestPath ? { destPath: resolvedDestPath } : {}),
          preview: buildWritePreview(operation),
          reason: d.reason,
        };
        return {
          result: text(`⏳ Confirmation requise : ${d.reason}`),
          trace: { ...writeBase, confirmationNeeded: confirmReq },
        };
      }
      if (!activeDeps.queueWrite) {
        log(action, resolvedPath, 'ask', d.reason);
        return denied(writeBase, d.reason);
      }
      const pending = await activeDeps.queueWrite(operation, {
        vaultId: targetVaultId,
        vaultName: targetVaultName ?? 'Coffre actif',
        client: activeDeps.client,
        source: activeDeps.source,
      });
      log(action, resolvedDestPath ? `${resolvedPath} → ${resolvedDestPath}` : resolvedPath, 'ask', `En attente de confirmation (${pending.id}).`, `En attente de confirmation (#${pending.id})`);
      return {
        result: text(
          `⏳ Confirmation requise (demande #${pending.id}) dans le coffre « ${pending.vaultName} ».\n` +
            `${pending.preview}\n` +
            `L’utilisatrice peut Accepter ou Refuser cette modification dans Paramètres → 🤖 IA / Passerelle.`,
        ),
        trace: { ...writeBase, pendingId: pending.id },
      };
    }

    // d.decision === 'allow'
    if (!activeDeps.write) {
      const reason = 'Écriture indisponible dans ce contexte.';
      log(action, resolvedPath, 'deny', reason);
      return denied(writeBase, reason);
    }
    try {
      if (operation.kind === 'create') await activeDeps.write.createFile(operation.path, operation.content);
      else if (operation.kind === 'edit') await activeDeps.write.editFile(operation.path, operation.content, operation.mode);
      else if (operation.kind === 'move') await activeDeps.write.moveFile(operation.path, operation.destPath);
      else await activeDeps.write.deleteFile(operation.path);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      log(action, resolvedPath, 'error', `Échec : ${msg}`, `Erreur : ${msg.slice(0, 120)}`);
      return { result: text(`Erreur d’écriture : ${msg}`, true), trace: writeBase };
    }
    const summary =
      operation.kind === 'create'
        ? `Fichier créé : ${operation.path}`
        : operation.kind === 'edit'
          ? `Fichier modifié (${operation.mode}) : ${operation.path}`
          : operation.kind === 'move'
            ? `Fichier déplacé : ${operation.path} → ${operation.destPath}`
            : `Fichier déplacé vers la corbeille : ${operation.path}`;
    const writeProof =
      operation.kind === 'create'
        ? `Note créée (+${formatNumberFr(operation.content.length)} car.)`
        : operation.kind === 'edit'
          ? operation.mode === 'append'
            ? `Note complétée (+${formatNumberFr(operation.content.length)} car.)`
            : operation.mode === 'prepend'
              ? `En-tête ajouté (+${formatNumberFr(operation.content.length)} car.)`
              : `Note modifiée (${formatNumberFr(operation.content.length)} car.)`
          : operation.kind === 'move'
            ? `Déplacé vers ${operation.destPath}`
            : 'Déplacé vers la corbeille';
    log(action, resolvedDestPath ? `${resolvedPath} → ${resolvedDestPath}` : resolvedPath, 'allow', summary, writeProof);
    return { result: text(`✅ ${summary}`), trace: writeBase };
  }

  if (name === 'list_files' || name === 'search') {
    const action = name === 'list_files' ? 'read' : 'search';
    const folder = name === 'list_files' ? str(args.folder) : '';
    const query = name === 'search' ? str(args.query).trim() : '';
    const label = name === 'search' ? `recherche : ${query}` : folder;
    const base: McpTrace =
      name === 'search'
        ? { tool: name, query, ...(targetVaultName ? { vault: targetVaultName } : {}) }
        : { tool: name, path: normalizeFolderArg(folder), ...(targetVaultName ? { vault: targetVaultName } : {}) };
    const d = decideAiAction(settings, locked, { action, path: folder });
    if (d.decision !== 'allow') {
      log(action, label, d.decision, d.reason);
      return denied(base, d.reason);
    }
    const readable = decideAiAction(settings, locked, { action: 'read', path: '' });
    if (readable.decision !== 'allow') {
      log(action, label, readable.decision, readable.reason);
      return denied(base, readable.reason);
    }
    if (name === 'search' && !query) return { result: text('Paramètre « query » manquant.', true), trace: base };
    if (name === 'search' && activeDeps.search) {
      const wanted = Math.min(100, Math.max(1, Number(args.limit) || 20));
      const found = (await activeDeps.search(query, wanted * 3)).filter((h) => isVisibleToAi(settings, locked, h.relPath)).slice(0, wanted);
      log('search', label, 'allow', `${found.length} résultat(s).`, `${found.length} résultat${found.length > 1 ? 's' : ''} trouvé${found.length > 1 ? 's' : ''}`);
      const trace: McpTrace = {
        ...base,
        total: found.length,
        relaxed: found.some((h) => h.relaxed),
        entries: toEntries(found.map((h) => (h.snippet?.startsWith('(dossier') ? { path: h.relPath, folder: true } : { path: h.relPath }))),
      };
      if (found.length === 0) return { result: text(shouldRelax(query) ? `Aucun résultat.\n${NO_RESULT_HINT}` : 'Aucun résultat.'), trace };
      const body = found.map((h) => `${h.relPath}\n  ${h.snippet || '(nom du fichier)'}`).join('\n');
      return { result: text(trace.relaxed ? `${RELAXED_NOTICE}\n${body}` : body), trace };
    }
    const everything = await activeDeps.listFiles();
    let effectiveFolder = folder;
    let under = everything.filter((p) => isUnderFolder(effectiveFolder, p));
    if (name === 'list_files' && folder.trim() && under.length === 0) {
      const segRes = resolveVaultSegmentPath(folder, everything, 'folder');
      if (segRes.match) {
        const resolvedDecision = decideAiAction(settings, locked, { action: 'read', path: segRes.match }, targetVaultId);
        if (resolvedDecision.decision !== 'allow') {
          log('read', segRes.match, resolvedDecision.decision, resolvedDecision.reason);
          return denied({ ...base, path: segRes.match, correctedFrom: normalizeFolderArg(folder) }, resolvedDecision.reason);
        }
        effectiveFolder = segRes.match;
        under = everything.filter((p) => isUnderFolder(effectiveFolder, p));
      }
    }
    const visible = under.filter((p) => isVisibleToAi(settings, locked, p)).sort();
    if (name === 'list_files') {
      const limitArg = Math.floor(Number(args.limit));
      const cap = limitArg >= 1 ? Math.min(MAX_LIST, limitArg) : activeDeps.maxListed ?? MAX_LIST;
      const depthArg = Math.floor(Number(args.depth));
      const depth = depthArg >= 1 ? Math.min(MAX_TREE_DEPTH, depthArg) : activeDeps.listDepthDefault;
      const hidden = under.length - visible.length;
      const folderKey = foldLoose(normalizeFolderArg(effectiveFolder));
      const isFileArg = visible.length === 1 && foldLoose(visible[0]) === folderKey;
      if ((visible.length === 0 || isFileArg) && folder.trim()) {
        const all = everything.filter((p) => isVisibleToAi(settings, locked, p));
        const asFile = resolveVaultSegmentPath(folder, all, 'file').match ?? resolveLoosePath(folder, all).match;
        if (asFile) {
          log('read', label, 'allow', 'Chemin d’une note, pas d’un dossier.');
          return {
            result: text(`« ${asFile} » est une NOTE, pas un dossier : lis-la avec read_file (path: « ${asFile} »).`),
            trace: { ...base, notFound: true },
          };
        }
        const near = similarFolders(folder, all);
        log('read', label, 'allow', 'Dossier introuvable ou vide.');
        return {
          result: text(
            near.length
              ? `Dossier introuvable : « ${folder} ». Dossiers proches :\n${near.map((n) => `📁 ${n}/`).join('\n')}`
              : `(aucun fichier dans « ${folder} » : dossier introuvable, vide ou non accessible ; list_files sans dossier montre l’ensemble)`,
          ),
          trace: { ...base, notFound: true, hidden, entries: toEntries(near.map((n) => ({ path: n, folder: true }))), total: near.length },
        };
      }
      const askedFolder = normalizeFolderArg(folder);
      const normEffective = normalizeFolderArg(effectiveFolder);
      const segCount = normEffective.split('/').filter(Boolean).length;
      const prefixes = new Set(visible.map((p) => p.split('/').slice(0, segCount).join('/')));
      const realFolder = segCount > 0 && prefixes.size === 1 ? [...prefixes][0] : normEffective;
      const baseReal: McpTrace = { ...base, path: realFolder, ...(realFolder !== askedFolder ? { correctedFrom: askedFolder } : {}) };
      log('read', realFolder, 'allow', `${visible.length} fichier(s) listé(s).`, `${visible.length} élément${visible.length > 1 ? 's' : ''} listé${visible.length > 1 ? 's' : ''}`);
      if (depth !== undefined) {
        const items = treeOf(realFolder, visible, depth);
        const folders = items.filter((i) => i.folder).length;
        const notes = items.filter((i) => !i.folder && isNotePath(i.path)).length;
        return {
          result: text(items.length === 0 ? '(aucun fichier)' : formatTree(realFolder, items, cap, depth)),
          trace: {
            ...baseReal,
            depth,
            total: items.length,
            folders,
            notes,
            hidden,
            truncated: items.length > cap,
            entries: toEntries(items.map((i) => ({ path: i.path, folder: i.folder, ...(i.folder ? { info: `${i.files} fichier${(i.files ?? 0) > 1 ? 's' : ''}` } : {}) }))),
          },
        };
      }
      const ov = overviewOf(realFolder, visible);
      const trace: McpTrace = {
        ...baseReal,
        total: visible.length,
        folders: ov.folders.length,
        notes: ov.files.filter(isNotePath).length,
        hidden,
        truncated: visible.length > cap,
        entries: toEntries(visible.map((p) => ({ path: p }))),
      };
      if (visible.length > cap) return { result: text(formatOverview(realFolder, ov, visible.length, cap)), trace };
      return { result: text(visible.join('\n') || '(aucun fichier)'), trace };
    }
    const limit = Math.min(100, Math.max(1, Number(args.limit) || 20));
    const searchable = visible.filter((x) => SEARCHABLE.test(x)).slice(0, MAX_SEARCH_FILES);
    const contents = new Map<string, string>();
    const contentOf = async (p: string): Promise<string> => {
      const cached = contents.get(p);
      if (cached !== undefined) return cached;
      let content = '';
      try {
        content = await activeDeps.readFile(p);
      } catch {
        content = '';
      }
      contents.set(p, content);
      return content;
    };
    const scan = async (needleRaw: string, max: number): Promise<{ path: string; line: string }[]> => {
      const needle = foldLoose(needleRaw);
      const out: { path: string; line: string }[] = [];
      for (const p of searchable) {
        if (out.length >= max) break;
        if (foldLoose(p).includes(needle)) {
          out.push({ path: p, line: '(nom du fichier)' });
          continue;
        }
        const content = await contentOf(p);
        const i = foldLoose(content).indexOf(needle);
        if (i >= 0) out.push({ path: p, line: snippetAround(content, Math.min(i, content.length), needle.length) });
      }
      return out;
    };
    let hits = await scan(query, limit);
    let relaxed = false;
    if (hits.length === 0 && shouldRelax(query)) {
      const score = new Map<string, { n: number; line: string }>();
      for (const word of relaxedWords(query)) {
        for (const h of await scan(word, MAX_SEARCH_FILES)) {
          const cur = score.get(h.path);
          score.set(h.path, { n: (cur?.n ?? 0) + 1, line: cur?.line ?? h.line });
        }
      }
      hits = [...score.entries()].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0])).slice(0, limit).map(([path, v]) => ({ path, line: v.line }));
      relaxed = hits.length > 0;
    }
    log('search', label, 'allow', `${hits.length} résultat(s).`, `${hits.length} résultat${hits.length > 1 ? 's' : ''} trouvé${hits.length > 1 ? 's' : ''}${relaxed ? ' (élargi)' : ''}`);
    const trace: McpTrace = { ...base, total: hits.length, relaxed, entries: toEntries(hits.map((h) => ({ path: h.path }))) };
    if (hits.length === 0) return { result: text(shouldRelax(query) ? `Aucun résultat.\n${NO_RESULT_HINT}` : 'Aucun résultat.'), trace };
    const body = hits.map((h) => `${h.path}\n  ${h.line}`).join('\n');
    return { result: text(relaxed ? `${RELAXED_NOTICE}\n${body}` : body), trace };
  }

  if (name === 'read_file') {
    const asked = str(args.path).replace(/\\/g, '/').replace(/^\/+/, '');
    const base: McpTrace = { tool: name, path: asked, ...(targetVaultName ? { vault: targetVaultName } : {}) };
    const d = decideAiAction(settings, locked, { action: 'read', path: asked }, targetVaultId);
    const useInline = Boolean(options?.inlineConfirm ?? activeDeps.inlineConfirm);
    const isConfirmed = Boolean(options?.confirmed ?? activeDeps.confirmed);
    if (!asked) {
      const reason = 'Paramètre « path » manquant.';
      log('read', asked, 'deny', reason);
      return denied(base, reason);
    }
    if (d.decision === 'ask' && !(useInline && isConfirmed)) {
      if (useInline) {
        const confirmReq: AiInlineConfirmRequest = {
          id: `cf_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`,
          action: 'read',
          tool: name,
          vaultId: targetVaultId,
          vaultName: targetVaultName ?? 'Coffre actif',
          path: asked,
          preview: `Ouverture du fichier « ${asked} »`,
          reason: d.reason,
        };
        return {
          result: text(`⏳ Confirmation requise : ${d.reason}`),
          trace: { ...base, confirmationNeeded: confirmReq },
        };
      }
      log('read', asked, d.decision, d.reason);
      return denied(base, d.reason);
    }
    if (d.decision === 'deny') {
      log('read', asked, 'deny', d.reason);
      return denied(base, d.reason);
    }
    let path = asked;
    let content: string | null = null;
    try {
      content = await activeDeps.readFile(path);
    } catch {
      content = null;
    }
    if (content === null) {
      const allFiles = await activeDeps.listFiles();
      const segRes = resolveVaultSegmentPath(asked, allFiles, 'file');
      const visibleFiles = allFiles.filter((p) => isVisibleToAi(settings, locked, p));
      const looseRes = segRes.match || segRes.ambiguous ? { match: undefined, near: [] as string[] } : resolveLoosePath(asked, visibleFiles);
      const match = segRes.match ?? looseRes.match;
      const near = looseRes.near;
      if (match) {
        const again = decideAiAction(settings, locked, { action: 'read', path: match }, targetVaultId);
        if (again.decision === 'deny') {
          log('read', match, 'deny', again.reason);
          return denied({ tool: name, path: match, correctedFrom: asked }, again.reason);
        }
        if (again.decision === 'ask' && !(useInline && isConfirmed)) {
          if (useInline) {
            const confirmReq: AiInlineConfirmRequest = {
              id: `cf_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`,
              action: 'read',
              tool: name,
              vaultId: targetVaultId,
              vaultName: targetVaultName ?? 'Coffre actif',
              path: match,
              preview: `Ouverture du fichier « ${match} »`,
              reason: again.reason,
            };
            return {
              result: text(`⏳ Confirmation requise : ${again.reason}`),
              trace: { ...base, path: match, correctedFrom: asked, confirmationNeeded: confirmReq },
            };
          }
          log('read', match, again.decision, again.reason);
          return denied({ tool: name, path: match, correctedFrom: asked }, again.reason);
        }
        try {
          content = await activeDeps.readFile(match);
          path = match;
        } catch {
          content = null;
        }
      }
      if (content === null) {
        log('read', asked, 'deny', 'Fichier introuvable.');
        return {
          result: text(
            near.length
              ? `Fichier introuvable : ${asked}. Notes aux noms proches (recopie le chemin exact) :\n${near.map((n) => `📄 ${n}`).join('\n')}`
              : `Fichier introuvable : ${asked}. Vérifie le chemin avec list_files ou search.`,
            true,
          ),
          trace: { ...base, notFound: true, entries: toEntries(near.map((n) => ({ path: n }))), total: near.length },
        };
      }
    }
    if (content.includes('\u0000')) {
      log('read', path, 'deny', 'Fichier binaire.');
      return { result: text('Fichier binaire : lecture refusée.', true), trace: { ...base, path } };
    }
    const defaultMax = activeDeps.maxReadChars ?? MCP_MAX_READ_BYTES;
    const limitArg = Math.floor(Number(args.limit));
    const maxChars = limitArg >= 1 ? Math.min(MCP_MAX_READ_BYTES, limitArg) : defaultMax;
    const offset = Math.max(0, Math.floor(Number(args.offset)) || 0);
    const end = offset + maxChars;
    const truncated = content.length > end;
    const slice = content.slice(offset, end);
    log('read', path, 'allow', truncated ? 'Lu (tronqué).' : 'Lu.', `${formatNumberFr(slice.length)} car. lus${truncated ? ' (tronqué)' : ''}`);
    const resume = truncated ? `\n… (tronqué : ${content.length - end} caractères restants, suite avec offset: ${end})` : '';
    return {
      result: text(`${offset > 0 ? `(… début ignoré : lecture à partir du caractère ${offset})\n` : ''}${slice}${resume}`),
      trace: { ...base, path, ...(path !== asked ? { correctedFrom: asked } : {}), chars: slice.length, truncated },
    };
  }

  return { result: text(`Outil inconnu : ${name}`, true), trace: { tool: name } };
}

// Une requête JSON-RPC → sa réponse (null pour une notification).
export async function handleMcpMessage(msg: JsonRpcRequest, deps: McpDeps): Promise<object | null> {
  const id = msg.id ?? null;
  const isNotification = msg.id === undefined;
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id, result });
  const err = (code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return isNotification ? null : err(-32600, 'Requête invalide');
  switch (msg.method) {
    case 'initialize':
      return ok({
        protocolVersion: str(msg.params?.protocolVersion) || MCP_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: '123ecriture', version: '1.1.0' },
        instructions:
          'Passerelle unifiée multi-coffres 123Ecriture. Commence par list_vaults pour voir les coffres autorisés, puis utilise list_files, search, read_file, list_tasks, list_events, list_properties, list_occurrences, graph_info et les outils d’écriture selon les autorisations. Les dossiers verrouillés sont toujours inaccessibles.',
      });
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: mcpToolsForDeps(deps) });
    case 'tools/call': {
      const name = str(msg.params?.name);
      const args = (msg.params?.arguments && typeof msg.params.arguments === 'object' ? msg.params.arguments : {}) as Record<
        string,
        unknown
      >;
      try {
        return ok(await runVaultAiTool(name, args, deps));
      } catch (error) {
        return ok(text(`Erreur : ${error instanceof Error ? error.message : String(error)}`, true));
      }
    }
    default:
      if (msg.method.startsWith('notifications/')) return null;
      return isNotification ? null : err(-32601, `Méthode inconnue : ${msg.method}`);
  }
}

// Origine d'un navigateur : seules les pages locales (et IP LAN autorisées si
// le mode réseau local est actif) sont admises (protection DNS rebinding).
export function isAllowedOrigin(origin: string | undefined, allowedLanIps?: readonly string[]): boolean {
  if (!origin) return true;
  try {
    const host = new URL(origin).hostname;
    if (host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1') return true;
    if (allowedLanIps && allowedLanIps.length > 0) {
      const normHost = normalizeIpAddress(host);
      if (normHost && allowedLanIps.some((ip) => normalizeIpAddress(ip) === normHost)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

// En-tête Authorization: Bearer <jeton> → jeton (ou null).
export function bearerToken(header: string | undefined): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header ?? '');
  return m ? m[1] : null;
}
