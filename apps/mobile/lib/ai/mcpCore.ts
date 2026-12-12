// ✒️ 123ECRITURE — lib/ai/mcpCore.ts — serveur MCP de la passerelle IA (cœur, lecture seule)
//////////////////////////////////////////////////////////////////////////////
//
// Cœur du serveur MCP local (v0.4.100) : protocole JSON-RPC 2.0 de MCP
// (initialize, tools/list, tools/call, ping) et les 3 outils en LECTURE
// SEULE : list_files, read_file, search. Le transport HTTP (127.0.0.1,
// jeton) et l'accès disque vivent côté Electron (electron/aiGateway.ts),
// injectés ici par `McpDeps` — ce qui rend ce cœur testable sans réseau
// (mcpCore.test.ts).
//
// Invariants du fichier :
//   • CHAQUE chemin passe par decideAiAction / isVisibleToAi
//     (lib/ai/aiPolicy.ts) : verrouillé, interne, hors dossiers autorisés
//     ou action interdite → jamais listé, lu ni cherché.
//   • « Demander » n'a pas encore d'écran de confirmation : traité comme
//     un refus (journalisé « ask »).
//   • Chaque appel d'outil est JOURNALISÉ (deps.log), refus compris.
//   • Réglages relus À CHAQUE appel (deps.load) : désactivation,
//     verrouillage, révocation s'appliquent immédiatement.
//
//////////////////////////////////////////////////////////////////////////////

import { decideAiAction, isVisibleToAi, type AiGatewaySettings, type AiJournalEntry } from './aiPolicy';
import type { EllieSourceDeps } from './ellieSourceTypes';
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
  shouldRelax,
  similarFolders,
  treeOf,
} from './vaultQuery';

export const MCP_PROTOCOL_VERSION = '2025-06-18';
export const MCP_MAX_READ_BYTES = 512 * 1024;
const MAX_LIST = 2000;
const MAX_SEARCH_FILES = 5000;
const SEARCHABLE = /\.(md|mdx|txt|canvas|csv|json|ya?ml)$/i;

export type McpDeps = {
  load: () => Promise<{ settings: AiGatewaySettings; locked: string[] }>;
  // Tous les FICHIERS du coffre (chemins relatifs, `/`).
  listFiles: () => Promise<string[]>;
  readFile: (relPath: string) => Promise<string>;
  log: (entry: AiJournalEntry) => void;
  now?: () => Date;
  client?: string;
  // Recherche riche (noms + contenu, syntaxe de la recherche du coffre,
  // accents ignorés), fournie par Ellie. Absente (passerelle MCP) : repli
  // sur la recherche simple ci-dessous. Chaque résultat est QUAND MÊME
  // refiltré par isVisibleToAi (verrous, dossiers autorisés).
  search?: (query: string, limit: number) => Promise<McpSearchHit[]>;
  // Plafonds plus bas pour un petit modèle local (contexte limité).
  maxReadChars?: number;
  maxListed?: number;
  // Profondeur par défaut de list_files quand `depth` n'est pas donné :
  // arborescence compacte (dossiers + fichiers, plafonnée par maxListed).
  // Absent (passerelle MCP) : liste à plat récursive, comme avant.
  listDepthDefault?: number;
  // Tâches, calendrier, vue graphique (Ellie seulement — la passerelle MCP
  // externe ne les expose pas). Voir ellieSources.ts.
  sources?: EllieSourceDeps;
};

// `relaxed` : la requête complète n'a rien donné, ce résultat vient du repli
// « au moins un mot » (voir vaultQuery.ts).
export type McpSearchHit = { relPath: string; snippet?: string; relaxed?: boolean };

type JsonRpcRequest = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

export const MCP_TOOLS = [
  {
    name: 'list_files',
    description:
      'Liste les fichiers du coffre 123Ecriture accessibles à l’IA (chemins relatifs). Optionnel : un dossier de départ. ' +
      'Si le coffre est grand, renvoie la vue par dossiers (avec le nombre de fichiers) : relance avec un dossier pour entrer dedans.',
    inputSchema: {
      type: 'object',
      properties: {
        folder: { type: 'string', description: 'Dossier relatif, ex. « Projets/Roman ». Vide = tout.' },
        depth: { type: 'number', description: 'Niveaux de sous-dossiers à montrer (1 à 3) : arborescence compacte, plafonnée.' },
      },
    },
  },
  {
    name: 'read_file',
    description: 'Lit le contenu texte (Markdown) d’un fichier du coffre 123Ecriture.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Chemin relatif, ex. « Projets/Roman/Chapitre 1.md ».' },
        offset: { type: 'number', description: 'Reprendre la lecture à ce nombre de caractères (suite d’une note tronquée).' },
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
        query: { type: 'string', description: 'Texte à chercher.' },
        limit: { type: 'number', description: 'Nombre maximum de résultats (défaut 20, max 100).' },
      },
      required: ['query'],
    },
  },
];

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

//////// Trace d'un appel (pour la « démarche » d'Ellie) /////////////////////

// Ce que l'app montre à l'utilisatrice d'un appel d'outil : chemins et
// métadonnées SEULEMENT, jamais le contenu d'une note. Non transmis aux
// clients MCP (handleMcpMessage ne renvoie que `result`).
export type McpTraceEntry = { path: string; folder?: boolean; info?: string };
export type McpDenialKind = 'locked' | 'outside' | 'permission' | 'disabled' | 'other';
export type McpTrace = {
  tool: string;
  // Dossier listé ou note lue (chemin réel, éventuellement corrigé).
  path?: string;
  // Chemin tel que demandé, s'il a été corrigé (apostrophe, casse, .md).
  correctedFrom?: string;
  query?: string;
  depth?: number;
  entries?: McpTraceEntry[];
  // Nombre d'éléments / résultats renvoyés (peut dépasser `entries`, plafonné).
  total?: number;
  folders?: number;
  notes?: number;
  // Éléments cachés à l'IA (verrous, dossiers non autorisés) dans ce dossier.
  hidden?: number;
  chars?: number;
  truncated?: boolean;
  relaxed?: boolean;
  notFound?: boolean;
  denied?: { kind: McpDenialKind; reason: string };
};
export type McpToolRun = { result: ToolResult; trace: McpTrace };

export const TRACE_ENTRIES_MAX = 60;
export const MAX_LIST_DEPTH = MAX_TREE_DEPTH;

export function denialKind(reason: string): McpDenialKind {
  // « hors des dossiers autorisés » d'abord, ancré : sa liste de dossiers autorisés peut contenir n'importe quel mot.
  if (/^« [^»]*» est hors des dossiers autorisés\./.test(reason)) return 'outside';
  if (/verrouillé/i.test(reason)) return 'locked';
  if (/désactivée/i.test(reason)) return 'disabled';
  if (/interdite|Confirmation requise/i.test(reason)) return 'permission';
  return 'other';
}

export async function runVaultAiTool(name: string, args: Record<string, unknown>, deps: McpDeps): Promise<ToolResult> {
  return (await runVaultAiToolDetailed(name, args, deps)).result;
}

export async function runVaultAiToolDetailed(name: string, args: Record<string, unknown>, deps: McpDeps): Promise<McpToolRun> {
  const { settings, locked } = await deps.load();
  const at = (deps.now ?? (() => new Date()))().toISOString();
  const log = (action: AiJournalEntry['action'], path: string, decision: AiJournalEntry['decision'], reason: string) =>
    deps.log({ at, action, path, decision, reason, ...(deps.client ? { client: deps.client } : {}) });
  const denied = (trace: McpTrace, reason: string): McpToolRun => ({
    result: text(`Refusé : ${reason}`, true),
    trace: { ...trace, denied: { kind: denialKind(reason), reason } },
  });
  const toEntries = (items: McpTraceEntry[]) => items.slice(0, TRACE_ENTRIES_MAX);

  if (name === 'list_files' || name === 'search') {
    const action = name === 'list_files' ? 'read' : 'search';
    const folder = name === 'list_files' ? str(args.folder) : '';
    const query = name === 'search' ? str(args.query).trim() : '';
    const label = name === 'search' ? `recherche : ${query}` : folder;
    const base: McpTrace = name === 'search' ? { tool: name, query } : { tool: name, path: normalizeFolderArg(folder) };
    const d = decideAiAction(settings, locked, { action, path: folder });
    if (d.decision !== 'allow') {
      log(action, label, d.decision, d.reason);
      return denied(base, d.reason);
    }
    // Les résultats sont filtrés par la permission « Lire » : si elle n'est
    // pas accordée, tout serait masqué en silence (« Aucun résultat » trompeur).
    const readable = decideAiAction(settings, locked, { action: 'read', path: '' });
    if (readable.decision !== 'allow') {
      log(action, label, readable.decision, readable.reason);
      return denied(base, readable.reason);
    }
    if (name === 'search' && !query) return { result: text('Paramètre « query » manquant.', true), trace: base };
    if (name === 'search' && deps.search) {
      const wanted = Math.min(100, Math.max(1, Number(args.limit) || 20));
      const found = (await deps.search(query, wanted * 3)).filter((h) => isVisibleToAi(settings, locked, h.relPath)).slice(0, wanted);
      log('search', label, 'allow', `${found.length} résultat(s).`);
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
    const everything = await deps.listFiles();
    const under = everything.filter((p) => isUnderFolder(folder, p));
    const visible = under.filter((p) => isVisibleToAi(settings, locked, p)).sort();
    if (name === 'list_files') {
      const cap = deps.maxListed ?? MAX_LIST;
      const depthArg = Math.floor(Number(args.depth));
      const depth = depthArg >= 1 ? Math.min(MAX_TREE_DEPTH, depthArg) : deps.listDepthDefault;
      const hidden = under.length - visible.length;
      const folderKey = foldLoose(normalizeFolderArg(folder));
      const isFileArg = visible.length === 1 && foldLoose(visible[0]) === folderKey;
      if ((visible.length === 0 || isFileArg) && folder.trim()) {
        const all = everything.filter((p) => isVisibleToAi(settings, locked, p));
        // Une NOTE donnée à la place d'un dossier : le dire, plutôt que « introuvable ».
        const asFile = resolveLoosePath(folder, all).match;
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
      // Chemin RÉEL du dossier dans le coffre (jamais la graphie écrite par l'IA : apostrophe,
      // emoji sans U+FE0F, casse…) pour le journal, la trace et l'intitulé de la liste.
      const askedFolder = normalizeFolderArg(folder);
      const segCount = askedFolder.split('/').filter(Boolean).length;
      const prefixes = new Set(visible.map((p) => p.split('/').slice(0, segCount).join('/')));
      const realFolder = segCount > 0 && prefixes.size === 1 ? [...prefixes][0] : askedFolder;
      const baseReal: McpTrace = { ...base, path: realFolder, ...(realFolder !== askedFolder ? { correctedFrom: askedFolder } : {}) };
      log('read', realFolder, 'allow', `${visible.length} fichier(s) listé(s).`);
      if (depth !== undefined) {
        // Arborescence compacte (Ellie) : dossiers puis fichiers, plafonnée.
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
      // Trop de fichiers : une liste à plat tronquée cacherait des dossiers
      // entiers (tri alphabétique). On montre l'arborescence de ce niveau.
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
        content = await deps.readFile(p);
      } catch {
        content = '';
      }
      contents.set(p, content);
      return content;
    };
    // Recherche d'UN texte dans les noms (chemin) puis les contenus.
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
        // Le repli peut changer les longueurs (NFD) : extrait approché.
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
    log('search', label, 'allow', `${hits.length} résultat(s).`);
    const trace: McpTrace = { ...base, total: hits.length, relaxed, entries: toEntries(hits.map((h) => ({ path: h.path }))) };
    if (hits.length === 0) return { result: text(shouldRelax(query) ? `Aucun résultat.\n${NO_RESULT_HINT}` : 'Aucun résultat.'), trace };
    const body = hits.map((h) => `${h.path}\n  ${h.line}`).join('\n');
    return { result: text(relaxed ? `${RELAXED_NOTICE}\n${body}` : body), trace };
  }

  if (name === 'read_file') {
    const asked = str(args.path).replace(/\\/g, '/').replace(/^\/+/, '');
    const base: McpTrace = { tool: name, path: asked };
    const d = decideAiAction(settings, locked, { action: 'read', path: asked });
    if (d.decision !== 'allow' || !asked) {
      const reason = asked ? d.reason : 'Paramètre « path » manquant.';
      log('read', asked, d.decision === 'allow' ? 'deny' : d.decision, reason);
      return denied(base, reason);
    }
    let path = asked;
    let content: string | null = null;
    try {
      content = await deps.readFile(path);
    } catch {
      content = null;
    }
    if (content === null) {
      // Chemin approximatif (apostrophe droite, casse, accents, « .md » oublié) :
      // on retrouve la vraie note, sinon on propose les plus proches.
      const visibleFiles = (await deps.listFiles()).filter((p) => isVisibleToAi(settings, locked, p));
      const { match, near } = resolveLoosePath(asked, visibleFiles);
      if (match) {
        const again = decideAiAction(settings, locked, { action: 'read', path: match });
        if (again.decision !== 'allow') {
          log('read', match, again.decision, again.reason);
          return denied({ tool: name, path: match, correctedFrom: asked }, again.reason);
        }
        try {
          content = await deps.readFile(match);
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
    const maxChars = deps.maxReadChars ?? MCP_MAX_READ_BYTES;
    const offset = Math.max(0, Math.floor(Number(args.offset)) || 0);
    const end = offset + maxChars;
    const truncated = content.length > end;
    const slice = content.slice(offset, end);
    log('read', path, 'allow', truncated ? 'Lu (tronqué).' : 'Lu.');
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
        serverInfo: { name: '123ecriture', version: '1.0.0' },
        instructions:
          'Accès en LECTURE SEULE au coffre de notes 123Ecriture. Utilise list_files, search puis read_file. Les dossiers verrouillés sont invisibles.',
      });
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: MCP_TOOLS });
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

// Origine d'un navigateur : seules les pages locales sont admises (protection
// contre le « DNS rebinding » — une page web qui viserait 127.0.0.1).
export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    const host = new URL(origin).hostname;
    return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
}

// En-tête Authorization: Bearer <jeton> → jeton (ou null).
export function bearerToken(header: string | undefined): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header ?? '');
  return m ? m[1] : null;
}
