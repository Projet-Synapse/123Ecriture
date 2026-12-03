// ✒️ 123ECRITURE — lib/ai/ellieVault.ts — accès coffre + journal pour le chat Ellie
//////////////////////////////////////////////////////////////////////////////
//
// Construit les `McpDeps` du renderer (window.vault) pour qu'Ellie passe
// par la même logique que la passerelle (runVaultAiTool). Le journal est
// écrit dans `.123ecriture/ai-journal.json`, en chaîne (pas d'écriture
// concurrente).
//
//////////////////////////////////////////////////////////////////////////////

import type { GraphGroup } from '../graph/graphGroups';
import { searchVault, type VaultSearchSource } from '../search/vaultSearch';
import { AI_JOURNAL_PATH, appendAiJournal, isVisibleToAi, parseAiJournal, type AiGatewaySettings, type AiJournalEntry } from './aiPolicy';
import type { McpDeps, McpSearchHit } from './mcpCore';
import { relaxedWords, shouldRelax } from './vaultQuery';

// Petit modèle local : un contexte de 8 192 jetons (ellieClient.ts,
// ELLIE_NUM_CTX), soit ~24 000 caractères en tout. Une note lue par Ellie est
// tronquée bien avant le plafond de la passerelle (la suite se lit avec
// `offset`), et une arborescence ne dépasse pas 80 lignes.
export const ELLIE_TOOL_READ_MAX_CHARS = 8_000;
export const ELLIE_TOOL_LIST_MAX = 80;
// list_files montre par défaut le contenu IMMÉDIAT d'un dossier (dossiers puis
// notes) ; `depth` (jusqu'à 3) descend dans les sous-dossiers.
export const ELLIE_LIST_DEFAULT_DEPTH = 1;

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

// Arbre ne contenant QUE ce qu'Ellie a le droit de voir (verrous 🔒, dossiers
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

// Recherche du coffre (la même que la boîte de recherche, syntaxe façon
// Obsidian — lib/search/vaultSearch.ts) limitée aux notes visibles pour l'IA.
//   • Les DOSSIERS dont le nom correspond sont renvoyés aussi (« l'homme
//     volant » → le dossier), pour qu'Ellie voie la structure.
//   • Si une requête de plusieurs mots ne donne rien (la recherche exige
//     TOUS les mots dans la même note), repli automatique mot par mot : les
//     notes contenant le plus de mots d'abord (`relaxed: true`).
export function createEllieVaultSearch(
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
      .map(({ n, hit }) => ({ ...hit, relaxed: true, snippet: `${hit.snippet ?? ''} [${n} mot${n > 1 ? 's' : ''} sur ${relaxedWords(query).length}]`.trim() }));
  };
}

let journalChain: Promise<void> = Promise.resolve();

export function appendEllieJournal(entry: AiJournalEntry): void {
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
      await vault.writeNote(AI_JOURNAL_PATH, `${JSON.stringify(appendAiJournal(current, entry), null, 2)}\n`);
    })
    .catch(() => undefined);
}

export function createRendererEllieVault(
  load: () => Promise<{ settings: AiGatewaySettings; locked: string[] }>,
  client: string,
  // Groupes de couleur de la vue graphique (préférences), pour graph_group.
  graphGroups?: () => GraphGroup[],
): McpDeps {
  return {
    load,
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
      vaultKey: async () => {
        try {
          return (await (typeof window !== 'undefined' ? window.vaults?.getActive() : undefined)) ?? 'default';
        } catch {
          return 'default';
        }
      },
    },
    client,
    maxReadChars: ELLIE_TOOL_READ_MAX_CHARS,
    maxListed: ELLIE_TOOL_LIST_MAX,
    listDepthDefault: ELLIE_LIST_DEFAULT_DEPTH,
    search: async (query, limit) => {
      const vault = typeof window !== 'undefined' ? window.vault : undefined;
      if (!vault?.listTree || !vault.readNote) return [];
      return createEllieVaultSearch(load, { listTree: () => vault.listTree(), readNote: (p) => vault.readNote(p) })(query, limit);
    },
    log: (entry) => appendEllieJournal({ ...entry, client: entry.client ?? client }),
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
  };
}
