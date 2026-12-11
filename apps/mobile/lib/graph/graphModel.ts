// ✒️ 123ECRITURE — lib/graph/graphModel.ts — modèle du graphe de liens et simulation de forces
//////////////////////////////////////////////////////////////////////////////
//
// Le cœur PUR de la vue graphique (GraphView.tsx) : les nœuds (une note =
// un nœud), les arêtes ([[liens]] entre notes) et la simulation de forces
// qui place les nœuds. Aucun import React/RN : testé dans graphModel.test.ts.
//
// Pourquoi un modèle INCRÉMENTAL : sur Android, lire une note passe par le
// pont SAF (une ouverture de document, ~0,2 à 0,4 s, file unique côté
// natif) — lire 500 notes AVANT d'afficher quoi que ce soit laissait
// l'écran sur « Construction du graphe… » pendant des minutes, sans fin
// visible. Les nœuds sont donc posés d'un coup depuis l'arborescence, puis
// les liens s'ajoutent au fil des lectures (`addLinks`), et la simulation
// travaille par tranches (`createForceSimulation`) en se « réchauffant »
// à chaque lot de liens — les notes se rapprochent progressivement, comme
// dans Obsidian.
//
// Invariants du fichier :
//   • L'index des liens est DOUBLE (nom avec et sans extension) : un lien
//     `[[Note]]` et un lien `[[Note.md]]` retrouvent la même note. À nom
//     identique, la dernière note de l'arborescence l'emporte (comme avant).
//   • Une arête est NON ORIENTÉE et unique (A→B et B→A = une seule) ; un lien
//     vers soi-même ou vers une note inconnue n'est pas une arête.
//   • `links` d'un nœud = son nombre de VOISINS distincts.
//   • La simulation est synchrone PAR TRANCHE et bornée (nombre d'itérations,
//     refroidissement, pas borné) : jamais de boucle infinie, même sur un
//     graphe dégénéré (tous les nœuds au même point, 0 nœud, 1 nœud).
//   • Le layout repart d'une copie FRAÎCHE des positions de base : les
//     curseurs relancent une simulation, ils ne l'ajustent pas à chaud.
//
// SOMMAIRE :
//   1. Modèle (nœuds, arêtes, ajout incrémental des liens)
//   2. Simulation de forces (une itération, tranche, réchauffement)
//   3. Couleur des dossiers
//
//////////////////////////////////////////////////////////////////////////////

import { extractWikiLinks } from './linkIndex';

//////// 1. Modèle (nœuds, arêtes, ajout incrémental des liens) /////////////

export type GraphNode = {
  id: string;
  name: string;
  folder: string;
  kind: VaultEntryKind;
  links: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  // Nœud ÉPINGLÉ : la simulation le laisse où il est (il repousse et tire
  // toujours les autres, mais ne bouge plus). Voir lib/graph/graphSettings.ts.
  pinned?: boolean;
  // Date de modification du fichier (arborescence), si connue.
  modifiedAt?: number;
};

export type GraphEdge = { source: string; target: string };

// Nom SANS extension (« Note » et non « Note.md ») — mais certains liens
// l'écrivent explicitement (« [[Note.md]] ») : les DEUX formes sont indexées.
function baseNameOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

export type GraphModel = {
  nodes: GraphNode[];
  edges: GraphEdge[];
  // Ajoute les liens `[[...]]` trouvés dans le contenu d'UNE note ; renvoie
  // les arêtes réellement nouvelles (déjà dédoublonnées).
  addLinks: (relPath: string, content: string) => GraphEdge[];
  // Même chose à partir de cibles `[[...]]` déjà extraites (index des liens
  // de l'app, lib/linkIndex) : aucune lecture ni analyse de contenu.
  addTargets: (relPath: string, targets: readonly string[]) => GraphEdge[];
  // Liens ORIENTÉS et leur nombre d'occurrences : source → (cible → n).
  // Sert aux tailles statistiques (liens entrants/sortants, PageRank,
  // épaisseur selon le nombre de liens entre deux notes).
  directed: Map<string, Map<string, number>>;
  // Note visée par une cible `[[...]]` (nom avec ou sans extension), ou null.
  resolve: (rawTarget: string) => string | null;
};

export function createGraphModel(tree: VaultTreeNode[], random: () => number = Math.random): GraphModel {
  const nodes: GraphNode[] = [];
  const byId = new Map<string, GraphNode>();
  const byName = new Map<string, string>();

  const walk = (items: VaultTreeNode[]) => {
    for (const item of items) {
      if (item.type === 'folder') {
        walk(item.children ?? []);
        continue;
      }
      const parentFolder = item.relPath.includes('/') ? item.relPath.slice(0, item.relPath.lastIndexOf('/')) : '';
      const baseName = baseNameOf(item.name);
      const node: GraphNode = {
        id: item.relPath,
        name: baseName,
        folder: parentFolder,
        kind: item.kind,
        links: 0,
        x: random() * 600 - 300,
        y: random() * 400 - 200,
        vx: 0,
        vy: 0,
        ...(typeof item.modifiedAt === 'number' ? { modifiedAt: item.modifiedAt } : {}),
      };
      nodes.push(node);
      byId.set(node.id, node);
      byName.set(baseName.toLowerCase(), item.relPath);
      byName.set(item.name.toLowerCase(), item.relPath);
    }
  };
  walk(tree);

  const edges: GraphEdge[] = [];
  const seen = new Set<string>();
  const directed = new Map<string, Map<string, number>>();

  const resolve = (rawTarget: string) => {
    const key = rawTarget.trim().toLowerCase();
    // Lien Markdown `[t](dossier/Note.md)` : chemin complet, sinon nom seul.
    if (byId.has(rawTarget.trim())) return rawTarget.trim();
    return byName.get(key) ?? byName.get(key.slice(key.lastIndexOf('/') + 1)) ?? null;
  };
  const addLinks = (relPath: string, content: string): GraphEdge[] => {
    if (!content) return [];
    return addTargets(relPath, extractWikiLinks(content));
  };
  const addTargets = (relPath: string, targets: readonly string[]): GraphEdge[] => {
    const source = byId.get(relPath);
    if (!source) return [];
    const added: GraphEdge[] = [];
    for (const link of targets) {
      const target = resolve(link);
      if (!target || target === relPath) continue;
      const out = directed.get(relPath) ?? new Map<string, number>();
      out.set(target, (out.get(target) ?? 0) + 1);
      directed.set(relPath, out);
      const key = [relPath, target].sort().join('→');
      if (seen.has(key)) continue;
      seen.add(key);
      const edge = { source: relPath, target };
      edges.push(edge);
      added.push(edge);
      source.links += 1;
      const other = byId.get(target);
      if (other) other.links += 1;
    }
    return added;
  };

  return { nodes, edges, addLinks, addTargets, directed, resolve };
}

// Construction d'un coup (tous les contenus déjà lus) — même résultat que
// l'ajout incrémental, dans l'ordre de l'arborescence.
export function buildGraph(
  tree: VaultTreeNode[],
  contents: Record<string, string>,
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const model = createGraphModel(tree);
  for (const node of model.nodes) {
    const content = contents[node.id];
    if (content) model.addLinks(node.id, content);
  }
  return { nodes: model.nodes, edges: model.edges };
}

//////// 2. Simulation de forces (une itération, tranche, réchauffement) ////

export type ForceOptions = { centrale: number; repulsion: number; liaison: number; distance: number };

export const DEFAULT_FORCES: ForceOptions = { centrale: 1, repulsion: 16, liaison: 0.43, distance: 80 };

// UNE itération : répulsion entre toutes les paires, ressorts des arêtes,
// attraction centrale, puis déplacement borné. `cooling` ∈ [0, 1].
export function forceStep(
  nodes: GraphNode[],
  edges: readonly GraphEdge[],
  byId: ReadonlyMap<string, GraphNode>,
  options: ForceOptions,
  cooling: number,
): void {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const force = (options.repulsion * 60 * cooling) / (dist * dist);
      a.vx -= (dx / dist) * force;
      a.vy -= (dy / dist) * force;
      b.vx += (dx / dist) * force;
      b.vy += (dy / dist) * force;
    }
  }
  for (const e of edges) {
    const a = byId.get(e.source);
    const b = byId.get(e.target);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.max(1, Math.hypot(dx, dy));
    const force = (dist - options.distance) * options.liaison * 0.1 * cooling;
    a.vx += (dx / dist) * force;
    a.vy += (dy / dist) * force;
    b.vx -= (dx / dist) * force;
    b.vy -= (dy / dist) * force;
  }
  for (const n of nodes) {
    if (n.pinned) {
      n.vx = 0;
      n.vy = 0;
      continue;
    }
    n.vx += -n.x * 0.003 * options.centrale;
    n.vy += -n.y * 0.003 * options.centrale;
    n.x += Math.max(-10, Math.min(10, n.vx * 0.6));
    n.y += Math.max(-10, Math.min(10, n.vy * 0.6));
    n.vx *= 0.85;
    n.vy *= 0.85;
  }
}

// Layout complet d'un coup (tests, petits graphes).
export function runForceLayout(
  nodes: GraphNode[],
  edges: readonly GraphEdge[],
  options: ForceOptions,
  iterations = 250,
): void {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (let iter = 0; iter < iterations; iter++) {
    forceStep(nodes, edges, byId, options, 1 - iter / iterations);
  }
}

export type ForceSimulation = {
  // Fait avancer la simulation pendant au plus `budgetMs` ; renvoie `true`
  // quand elle est refroidie (rien d'autre à calculer jusqu'au prochain
  // réchauffement).
  step: (budgetMs: number) => boolean;
  // De nouveaux liens sont arrivés : redonne de la chaleur (les notes liées
  // se rapprochent) sans repartir de zéro.
  reheat: () => void;
  readonly done: boolean;
  readonly iteration: number;
};

// Simulation par TRANCHES : `nodes` est modifié sur place ; `getEdges` est
// relu à chaque itération (les arêtes arrivent au fil des lectures).
export function createForceSimulation(
  nodes: GraphNode[],
  getEdges: () => readonly GraphEdge[],
  options: ForceOptions,
  iterations = 250,
  now: () => number = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
): ForceSimulation {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  let iter = 0;
  const sim: ForceSimulation = {
    step(budgetMs) {
      const start = now();
      // Au moins UNE itération par appel (progression garantie), puis tant
      // que la tranche n'est pas écoulée.
      do {
        if (iter >= iterations) break;
        forceStep(nodes, getEdges(), byId, options, 1 - iter / iterations);
        iter += 1;
      } while (now() - start < budgetMs);
      return iter >= iterations;
    },
    reheat() {
      // Jamais plus froid que la moitié du refroidissement initial.
      iter = Math.min(iter, Math.round(iterations * 0.5));
    },
    get done() {
      return iter >= iterations;
    },
    get iteration() {
      return iter;
    },
  };
  return sim;
}

//////// 3. Couleur des dossiers ///////////////////////////////////////////

const FOLDER_PALETTE = ['#b3306d', '#c9437f', '#d95f8c', '#a52a5f', '#8f2350', '#e0709b'];

export function folderColor(folder: string): string {
  let hash = 0;
  for (let i = 0; i < folder.length; i++) hash = ((hash << 5) - hash + folder.charCodeAt(i)) | 0;
  return FOLDER_PALETTE[Math.abs(hash) % FOLDER_PALETTE.length];
}
