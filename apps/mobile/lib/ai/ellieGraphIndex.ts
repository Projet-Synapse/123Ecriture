// ✒️ 123ECRITURE — lib/ai/ellieGraphIndex.ts — l'index du graphe pour les outils d'Ellie
//////////////////////////////////////////////////////////////////////////////
//
// Les outils graphe d'Ellie (liens, voisins, notes les plus connectées,
// orphelines, groupes de couleur) ont besoin des liens `[[...]]` de TOUTES
// les notes visibles pour elle. La vue graphique, elle, ne lit que les 500
// premières notes (lecture lente sur le pont SAF d'Android) : ici la limite
// est levée (GRAPH_TOOL_MAX_NOTES) et la lecture est mise en cache.
//
// Invariants du fichier :
//   • On ne reçoit QUE l'arbre déjà filtré par l'appelant (verrous 🔒,
//     dossiers autorisés — filterVisibleTree) : une note cachée n'est jamais
//     lue, jamais comptée, jamais une extrémité de lien.
//   • On ne garde PAS le contenu des notes : seulement leurs cibles de liens
//     et, si des groupes de couleur existent, le rang du groupe gagnant.
//   • Seules les notes Markdown comptent (les toiles, graphiques, codes ne
//     portent pas de [[liens]]).
//   • Cache en mémoire, un seul coffre à la fois. Une note déjà lue est
//     relue si sa date de modification a changé. Sur Android (SAF) la date
//     donnée par la liste est « maintenant » à chaque liste : elle ne dit
//     rien, alors la note est gardée EN CACHE GRAPH_INDEX_TTL_MS (2 min)
//     puis relue. Un changement de groupes de couleur vide le cache.
//   • Lectures en parallèle (12), comme la vue graphique.
//   • `now` et `readNote` injectés : testable sans coffre (ellieGraphIndex.test.ts).
//
//////////////////////////////////////////////////////////////////////////////

import {
  classifyGraphEntry,
  compileGroupQuery,
  type GraphGroup,
  type GraphGroupEntry,
} from '../graph/graphGroups';
import { buildLinkIndex, extractWikiLinks, type LinkIndex } from '../graph/linkIndex';
import { groupsNeedRawText } from '../graph/localGraphIndex';
import type { LinkIndexSnapshot } from '../linkIndex/vaultLinkIndex';

export const GRAPH_TOOL_MAX_NOTES = 3000;
export const GRAPH_INDEX_TTL_MS = 120_000;
export const GRAPH_READ_CONCURRENCY = 12;

export type EllieGraph = {
  index: LinkIndex;
  groups: GraphGroup[];
  // relPath → rang du groupe de couleur (absent = aucun groupe).
  groupOf: Map<string, number>;
  // Renseigné si le coffre dépasse GRAPH_TOOL_MAX_NOTES : index partiel.
  truncated: { kept: number; total: number } | null;
};

type CachedNote = { modifiedAt: number; readAt: number; mtimeUnreliable: boolean; links: string[]; group: number };
type Cache = { vaultKey: string; groupsKey: string; notes: Map<string, CachedNote> };

let cache: Cache | null = null;
// Dernier index construit : rendu tel quel quand rien n'a été relu et que les
// notes visibles sont les mêmes (plusieurs outils graphe dans un même tour).
let lastBuilt: { key: string; graph: EllieGraph } | null = null;

export function resetEllieGraphCache(): void {
  cache = null;
  lastBuilt = null;
}

function baseNameOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

function collectMarkdown(tree: readonly VaultTreeNode[]): VaultNoteNode[] {
  const out: VaultNoteNode[] = [];
  const walk = (nodes: readonly VaultTreeNode[]) => {
    for (const node of nodes) {
      if (node.type === 'folder') walk(node.children ?? []);
      else if (node.kind === 'markdown') out.push(node);
    }
  };
  walk(tree);
  return out.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

export async function loadEllieGraph(options: {
  // Identifiant du coffre actif (le cache ne sert qu'à lui).
  vaultKey: string;
  // Arbre DÉJÀ filtré (notes visibles pour l'IA).
  tree: readonly VaultTreeNode[];
  readNote: (relPath: string) => Promise<string>;
  groups?: readonly GraphGroup[];
  linkSnapshot?: Pick<LinkIndexSnapshot, 'vaultKey' | 'entries'>;
  now?: () => number;
  maxNotes?: number;
}): Promise<EllieGraph> {
  const now = options.now ?? Date.now;
  const startedAt = now();
  const groups = (options.groups ?? []).filter((g) => g.query.trim());
  const compiled = groups.map((g) => compileGroupQuery(g.query));
  const groupsKey = JSON.stringify(groups.map((g) => g.query));
  const all = collectMarkdown(options.tree);
  const limit = options.maxNotes ?? GRAPH_TOOL_MAX_NOTES;
  const notes = all.slice(0, limit);

  if (!cache || cache.vaultKey !== options.vaultKey || cache.groupsKey !== groupsKey) {
    cache = { vaultKey: options.vaultKey, groupsKey, notes: new Map() };
  }
  const previous = cache.notes;
  const next = new Map<string, CachedNote>();
  const toRead: VaultNoteNode[] = [];
  const linkSnap =
    options.linkSnapshot &&
    options.linkSnapshot.vaultKey === options.vaultKey &&
    !groupsNeedRawText(groups)
      ? options.linkSnapshot
      : null;

  for (const node of notes) {
    if (linkSnap) {
      const indexed = linkSnap.entries.get(node.relPath);
      if (indexed && (indexed.modifiedAt === node.modifiedAt || indexed.modifiedAt === -1)) {
        const entry: GraphGroupEntry = {
          relPath: node.relPath,
          name: baseNameOf(node.name),
          fileName: node.relPath.slice(node.relPath.lastIndexOf('/') + 1),
          kind: node.kind,
        };
        const facets = { tags: indexed.tags, props: indexed.props, data: indexed.data, frontmatterKeys: indexed.fmKeys };
        const modifiedAt = Number.isFinite(node.modifiedAt) ? node.modifiedAt : startedAt;
        next.set(node.relPath, {
          modifiedAt,
          readAt: startedAt,
          mtimeUnreliable: Math.abs(modifiedAt - startedAt) < 5000,
          links: indexed.links.map((l) => l.target),
          group: compiled.length > 0 ? classifyGraphEntry(entry, undefined, compiled, facets) : -1,
        });
        continue;
      }
    }
    const hit = previous.get(node.relPath);
    const fresh = hit && (hit.mtimeUnreliable ? startedAt - hit.readAt < GRAPH_INDEX_TTL_MS : hit.modifiedAt === node.modifiedAt);
    if (hit && fresh) next.set(node.relPath, hit);
    else toRead.push(node);
  }

  const queue = [...toRead];
  await Promise.all(
    Array.from({ length: Math.min(GRAPH_READ_CONCURRENCY, queue.length) }, async () => {
      for (let node = queue.shift(); node; node = queue.shift()) {
        let content: string | undefined;
        try {
          content = await options.readNote(node.relPath);
        } catch {
          content = undefined;
        }
        const entry: GraphGroupEntry = {
          relPath: node.relPath,
          name: baseNameOf(node.name),
          fileName: node.relPath.slice(node.relPath.lastIndexOf('/') + 1),
          kind: node.kind,
        };
        const modifiedAt = Number.isFinite(node.modifiedAt) ? node.modifiedAt : startedAt;
        next.set(node.relPath, {
          modifiedAt,
          readAt: now(),
          mtimeUnreliable: Math.abs(modifiedAt - startedAt) < 5000,
          links: content ? extractWikiLinks(content) : [],
          group: compiled.length > 0 ? classifyGraphEntry(entry, content, compiled) : -1,
        });
      }
    }),
  );
  cache.notes = next;

  const buildKey = `${options.vaultKey}\u0001${groupsKey}\u0001${limit}\u0001${notes.map((n) => n.relPath).join('\u0000')}`;
  if (toRead.length === 0 && lastBuilt?.key === buildKey) return lastBuilt.graph;

  const rawLinks = new Map<string, string[]>();
  const groupOf = new Map<string, number>();
  for (const node of notes) {
    const item = next.get(node.relPath);
    if (!item) continue;
    rawLinks.set(node.relPath, item.links);
    if (item.group >= 0) groupOf.set(node.relPath, item.group);
  }
  const index = buildLinkIndex(
    notes.map((n) => ({ relPath: n.relPath, name: baseNameOf(n.name) })),
    rawLinks,
  );
  const graph: EllieGraph = { index, groups, groupOf, truncated: all.length > limit ? { kept: limit, total: all.length } : null };
  lastBuilt = { key: buildKey, graph };
  return graph;
}
