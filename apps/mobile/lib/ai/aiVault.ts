// ✒️ 123ECRITURE — lib/ai/aiVault.ts — accès coffre unifié + journal pour le chat Assistant
//////////////////////////////////////////////////////////////////////////////
//
// Construit les \`McpDeps\` du renderer pour qu'Assistant passe par la même
// passerelle unifiée multi-coffres que le serveur MCP :
//   • sur Desktop : délègue directement à \`window.aiGateway.callTool\`
//     (multi-coffres, searchEngine complet, propriétés, occurrences, tâches,
//     calendrier, graphe et file de confirmation partagée) ;
//   • sur Mobile / Web : repli autonome sur \`window.vault\` (aucun import
//     Node/Electron), avec limites relevées et file de confirmation locale.
//
//////////////////////////////////////////////////////////////////////////////

import type { GraphGroup } from '../graph/graphGroups';
import type { LinkIndexSnapshot } from '../linkIndex/vaultLinkIndex';
import { searchVault, type VaultSearchSource } from '../search/vaultSearch';
import { AI_JOURNAL_PATH, appendAiJournal, isVisibleToAi, parseAiJournal, type AiGatewaySettings, type AiJournalEntry } from './aiPolicy';
import { AiWriteQueue, type AiEditMode, type AiWriteOperation } from './aiWriteQueue';
import type { McpDeps, McpSearchHit } from './mcpCore';
import { relaxedWords, shouldRelax } from './vaultQuery';

// Limites relevées : lecture confortable par tranches (avec offset/limit),
// arborescence étendue et profondeur 2 par défaut.
export const AI_TOOL_READ_MAX_CHARS = 32_000;
export const AI_TOOL_LIST_MAX = 500;
export const AI_LIST_DEFAULT_DEPTH = 2;

// File de confirmation locale utilisée uniquement hors Desktop (Mobile / Web).
export const rendererWriteQueue = new AiWriteQueue();

export async function executeRendererWrite(op: AiWriteOperation): Promise<void> {
  const vault = typeof window !== 'undefined' ? window.vault : undefined;
  if (!vault) throw new Error('Coffre indisponible.');
  if (op.kind === 'create') {
    if (!vault.writeNote) throw new Error('Création de fichier indisponible ici.');
    try {
      await vault.readNote(op.path);
      throw new Error('Le fichier existe déjà : « ' + op.path + ' ». Utilise edit_file pour le modifier.');
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Le fichier existe déjà')) throw err;
    }
    await vault.writeNote(op.path, op.content);
    return;
  }
  if (op.kind === 'edit') {
    if (!vault.readNote || !vault.writeNote) throw new Error('Modification de fichier indisponible ici.');
    const existing = await vault.readNote(op.path);
    const next =
      op.mode === 'append'
        ? existing + (existing.endsWith('\n') || !existing ? '' : '\n') + op.content
        : op.mode === 'prepend'
          ? op.content + (op.content.endsWith('\n') || !existing ? '' : '\n') + existing
          : op.content;
    await vault.writeNote(op.path, next);
    return;
  }
  if (op.kind === 'move') {
    if (!vault.setPath) throw new Error('Déplacement de fichier indisponible ici.');
    await vault.setPath(op.path, op.destPath);
    return;
  }
  if (!vault.delete) throw new Error('Suppression de fichier indisponible ici.');
  await vault.delete(op.path, { silent: true });
}

export function flattenVaultFiles(tree: VaultTreeNode[]): string[] {
  const out: string[] = [];
  const walk = (nodes: VaultTreeNode[]) => {
    for (const node of nodes) {
      if (node.type === 'folder') walk(node.children ?? []);
      else out.push(node.relPath);
    }
  };
  walk(tree);
  return out;
}

// Arbre ne contenant QUE ce qu'Assistant a le droit de voir (verrous 🔒, dossiers
// autorisés, dossiers internes) : la recherche ne lit même pas le reste.
export function filterVisibleTree(
  tree: readonly VaultTreeNode[],
  visible: (relPath: string) => boolean,
): VaultTreeNode[] {
  const out: VaultTreeNode[] = [];
  for (const node of tree) {
    if (node.type === 'folder') {
      const children = filterVisibleTree(node.children ?? [], visible);
      if (children.length > 0) out.push({ ...node, children });
    } else if (visible(node.relPath)) {
      out.push(node);
    }
  }
  return out;
}

export function createAiVaultSearch(
  load: () => Promise<{ settings: AiGatewaySettings; locked: string[] }>,
  source: Pick<VaultSearchSource, 'listTree' | 'readNote'>,
): (query: string, limit: number) => Promise<McpSearchHit[]> {
  return async (query, limit) => {
    const { settings, locked } = await load();
    const tree = filterVisibleTree(await source.listTree(), (relPath) => isVisibleToAi(settings, locked, relPath));
    const visibleSource = { listTree: async () => tree, readNote: source.readNote };
    const toHits = (results: Awaited<ReturnType<typeof searchVault>>): McpSearchHit[] => {
      const out: McpSearchHit[] = [];
      for (const r of results) {
        if (r.kind === 'task' || r.kind === 'calendar-event' || r.kind === 'attachment') continue;
        if (r.kind === 'folder') out.push({ relPath: r.relPath, snippet: '(dossier : list_files avec ce dossier pour voir son contenu)' });
        else out.push({ relPath: r.relPath, snippet: r.matchType === 'title' ? '(nom du fichier)' : r.snippet });
      }
      return out;
    };
    const direct = toHits(await searchVault(visibleSource, query)).slice(0, limit);
    if (direct.length > 0 || !shouldRelax(query)) return direct;

    const score = new Map<string, { n: number; hit: McpSearchHit }>();
    for (const word of relaxedWords(query)) {
      for (const hit of toHits(await searchVault(visibleSource, word))) {
        const cur = score.get(hit.relPath);
        score.set(hit.relPath, { n: (cur?.n ?? 0) + 1, hit: cur?.hit ?? hit });
      }
    }
    return [...score.values()]
      .sort((a, b) => b.n - a.n)
      .slice(0, limit)
      .map(({ n, hit }) => ({ ...hit, relaxed: true, snippet: ((hit.snippet ?? '') + ' [' + n + ' mot' + (n > 1 ? 's' : '') + ' sur ' + relaxedWords(query).length + ']').trim() }));
  };
}

let journalChain: Promise<void> = Promise.resolve();
const aiJournalListeners = new Set<(entry: AiJournalEntry) => void>();

export function subscribeAiJournal(listener: (entry: AiJournalEntry) => void): () => void {
  aiJournalListeners.add(listener);
  return () => {
    aiJournalListeners.delete(listener);
  };
}

export function appendAssistantJournal(entry: AiJournalEntry): void {
  const enriched: AiJournalEntry = { source: 'assistant', ...entry };
  for (const listener of aiJournalListeners) {
    try {
      listener(enriched);
    } catch {
      // Ignore erreur d'un abonné UI.
    }
  }
  const vault = typeof window !== 'undefined' ? window.vault : undefined;
  if (!vault?.readNote || !vault.writeNote) return;
  journalChain = journalChain
    .then(async () => {
      let current: AiJournalEntry[] = [];
      try {
        current = parseAiJournal(await vault.readNote(AI_JOURNAL_PATH));
      } catch {
        current = [];
      }
      await vault.writeNote(AI_JOURNAL_PATH, JSON.stringify(appendAiJournal(current, enriched), null, 2) + '\n');
    })
    .catch(() => undefined);
}

export function createRendererAiVault(
  load: () => Promise<{ settings: AiGatewaySettings; locked: string[] }>,
  client: string,
  // Groupes de couleur de la vue graphique (préférences), pour graph_group.
  graphGroups?: () => GraphGroup[],
  // Instantané de l'index des liens en mémoire (évite toute relecture du coffre).
  linkSnapshot?: () => Pick<LinkIndexSnapshot, 'vaultKey' | 'entries'>,
): McpDeps {
  const desktopGateway = typeof window !== 'undefined' ? window.aiGateway : undefined;

  return {
    load,
    ...(desktopGateway
      ? {
          callGatewayTool: (name, args, options) => desktopGateway.callTool(name, args, client, options),
          listVaults: async () => [],
        }
      : {}),
    sources: {
      readConfig: async (relPath) => {
        const vault = typeof window !== 'undefined' ? window.vault : undefined;
        if (!vault?.readNote) throw new Error('Coffre indisponible.');
        return vault.readNote(relPath);
      },
      listTree: async () => {
        const vault = typeof window !== 'undefined' ? window.vault : undefined;
        return vault?.listTree ? vault.listTree() : [];
      },
      readNote: async (relPath) => {
        const vault = typeof window !== 'undefined' ? window.vault : undefined;
        if (!vault?.readNote) throw new Error('Coffre indisponible.');
        return vault.readNote(relPath);
      },
      graphGroups,
      linkSnapshot,
      vaultKey: async () => {
        try {
          return (await (typeof window !== 'undefined' ? window.vaults?.getActive() : undefined)) ?? 'default';
        } catch {
          return 'default';
        }
      },
    },
    client,
    source: 'assistant',
    maxReadChars: AI_TOOL_READ_MAX_CHARS,
    maxListed: AI_TOOL_LIST_MAX,
    listDepthDefault: AI_LIST_DEFAULT_DEPTH,
    search: async (query, limit) => {
      const vault = typeof window !== 'undefined' ? window.vault : undefined;
      if (!vault?.listTree || !vault.readNote) return [];
      return createAiVaultSearch(load, { listTree: () => vault.listTree(), readNote: (p) => vault.readNote(p) })(query, limit);
    },
    log: (entry) => {
      const full = { ...entry, client: entry.client ?? client };
      appendAssistantJournal(full);
      if (desktopGateway?.logEntry) void desktopGateway.logEntry(full).catch(() => undefined);
    },
    listFiles: async () => {
      const vault = typeof window !== 'undefined' ? window.vault : undefined;
      if (!vault?.listTree) return [];
      return flattenVaultFiles(await vault.listTree());
    },
    readFile: async (relPath) => {
      const vault = typeof window !== 'undefined' ? window.vault : undefined;
      if (!vault?.readNote) throw new Error('Coffre indisponible.');
      return vault.readNote(relPath);
    },
    write: {
      createFile: (relPath, content) => executeRendererWrite({ kind: 'create', path: relPath, content }),
      editFile: (relPath, content, mode: AiEditMode) => executeRendererWrite({ kind: 'edit', path: relPath, content, mode }),
      moveFile: (relPath, destPath) => executeRendererWrite({ kind: 'move', path: relPath, destPath }),
      deleteFile: (relPath) => executeRendererWrite({ kind: 'delete', path: relPath }),
    },
    queueWrite: async (operation, meta) => rendererWriteQueue.enqueue({ ...meta, operation }),
  };
}
