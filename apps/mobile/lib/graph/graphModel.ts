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
//   • Répulsion EXACTE sous BARNES_HUT_MIN_NODES nœuds, Barnes-Hut (quadtree,
//     O(n log n)) au-delà ; la simulation s'arrête d'elle-même une fois
//     stable et ne repart que si on la réchauffe.
//   • La simulation est synchrone PAR TRANCHE et bornée (nombre d'itérations,
//     refroidissement, pas borné) : jamais de boucle infinie, même sur un
//     graphe dégénéré (tous les nœuds au même point, 0 nœud, 1 nœud).
//   • Le layout repart d'une copie FRAÎCHE des positions de base : les
//     curseurs relancent une simulation, ils ne l'ajustent pas à chaud.
//
// SOMMAIRE :
//   1. Modèle (nœuds, arêtes, ajout incrémental des liens)
//   2. Simulation de forces (Barnes-Hut, une itération, tranche, arrêt)
//   3. Couleur des dossiers
//
//////////////////////////////////////////////////////////////////////////////

import { DEFAULT_GROUP_ATTRACTION, enforceGroupBubbles, type GroupForceConfig } from './groupBubbles';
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

// Au-delà de ce nombre de nœuds, la répulsion passe par l'approximation de
// Barnes-Hut (quadtree, O(n log n)) ; en dessous, calcul exact par paires
// (graphe local, petits coffres, tests : résultats inchangés).
export const BARNES_HUT_MIN_NODES = 200;
// θ² : une cellule vue sous un angle plus petit que θ (taille / distance)
// compte comme UN corps placé à son centre de masse. θ = 0,9 comme d3-force.
const THETA2 = 0.81;

// Répulsion EXACTE (toutes les paires) : O(n²).
function repulseExact(nodes: GraphNode[], k: number): void {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const force = k / (dist * dist);
      a.vx -= (dx / dist) * force;
      a.vy -= (dy / dist) * force;
      b.vx += (dx / dist) * force;
      b.vy += (dy / dist) * force;
    }
  }
}

// Répulsion de BARNES-HUT : un quadtree (tableaux plats, aucun objet par
// cellule — moins de travail pour le ramasse-miettes sur un téléphone
// modeste) regroupe les nœuds lointains ; même loi de force que l'exacte.
export function repulseBarnesHut(nodes: GraphNode[], k: number): void {
  const n = nodes.length;
  if (n < 2) return;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of nodes) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  // Cellules : coin (x0, y0), côté, masse, somme des positions, corps
  // (≥ 0 : feuille d'un corps ; -1 : vide ; -2 : interne), 1er enfant.
  const x0: number[] = [];
  const y0: number[] = [];
  const side: number[] = [];
  const mass: number[] = [];
  const sx: number[] = [];
  const sy: number[] = [];
  const body: number[] = [];
  const child: number[] = [];
  const cell = (cx: number, cy: number, size: number) => {
    x0.push(cx);
    y0.push(cy);
    side.push(size);
    mass.push(0);
    sx.push(0);
    sy.push(0);
    body.push(-1);
    child.push(-1);
    return x0.length - 1;
  };
  const quadrant = (c: number, x: number, y: number) => {
    const half = side[c] / 2;
    return child[c] + (x >= x0[c] + half ? 1 : 0) + (y >= y0[c] + half ? 2 : 0);
  };
  cell(minX, minY, Math.max(maxX - minX, maxY - minY) + 1);
  for (let i = 0; i < n; i++) {
    const { x, y } = nodes[i];
    let c = 0;
    for (;;) {
      if (body[c] === -1 && mass[c] === 0) {
        body[c] = i;
        mass[c] = 1;
        sx[c] = x;
        sy[c] = y;
        break;
      }
      if (body[c] >= 0) {
        // Feuille minuscule (nœuds quasi confondus) : on cumule sans diviser
        // — profondeur bornée, jamais de boucle infinie.
        if (side[c] < 0.01) {
          mass[c] += 1;
          sx[c] += x;
          sy[c] += y;
          break;
        }
        const other = body[c];
        const half = side[c] / 2;
        child[c] = x0.length;
        cell(x0[c], y0[c], half);
        cell(x0[c] + half, y0[c], half);
        cell(x0[c], y0[c] + half, half);
        cell(x0[c] + half, y0[c] + half, half);
        body[c] = -2;
        const oc = quadrant(c, nodes[other].x, nodes[other].y);
        body[oc] = other;
        mass[oc] = mass[c];
        sx[oc] = sx[c];
        sy[oc] = sy[c];
      }
      mass[c] += 1;
      sx[c] += x;
      sy[c] += y;
      c = quadrant(c, x, y);
    }
  }
  const stack: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = nodes[i];
    let fx = 0;
    let fy = 0;
    stack.length = 0;
    stack.push(0);
    while (stack.length > 0) {
      const c = stack.pop() as number;
      const m = mass[c];
      if (m === 0 || body[c] === i) continue;
      const dx = sx[c] / m - a.x;
      const dy = sy[c] / m - a.y;
      const d2 = dx * dx + dy * dy;
      if (body[c] >= 0 || side[c] * side[c] < THETA2 * d2) {
        const dist = Math.max(1, Math.sqrt(d2));
        const force = (k * m) / (dist * dist);
        fx -= (dx / dist) * force;
        fy -= (dy / dist) * force;
        continue;
      }
      const first = child[c];
      stack.push(first, first + 1, first + 2, first + 3);
    }
    a.vx += fx;
    a.vy += fy;
  }
}

// UNE itération : répulsion (exacte ou Barnes-Hut selon la taille), ressorts
// des arêtes, attraction centrale, puis déplacement borné. `cooling` ∈ [0, 1]
// (l'« alpha » de la simulation). Renvoie le plus grand déplacement (unités
// du monde) : la simulation s'arrête quand il devient négligeable.
export function forceStep(
  nodes: GraphNode[],
  edges: readonly GraphEdge[],
  byId: ReadonlyMap<string, GraphNode>,
  options: ForceOptions,
  cooling: number,
  groupForce?: GroupForceConfig | null,
): number {
  const k = options.repulsion * 60 * cooling;
  if (nodes.length >= BARNES_HUT_MIN_NODES) repulseBarnesHut(nodes, k);
  else repulseExact(nodes, k);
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
  const activeGroupForce = groupForce && groupForce.anchors.size > 0 ? groupForce : null;
  const groupStrength = activeGroupForce
    ? (activeGroupForce.strength ?? DEFAULT_GROUP_ATTRACTION) * Math.max(0.4, options.centrale) * cooling
    : 0;
  let maxMove = 0;
  for (const n of nodes) {
    if (n.pinned) {
      n.vx = 0;
      n.vy = 0;
      continue;
    }
    const groupIdx = activeGroupForce ? activeGroupForce.nodeGroupById.get(n.id) : undefined;
    const anchor = activeGroupForce && groupIdx !== undefined ? activeGroupForce.anchors.get(groupIdx) : undefined;
    if (anchor) {
      n.vx += (anchor.x - n.x) * groupStrength;
      n.vy += (anchor.y - n.y) * groupStrength;
    } else {
      n.vx += -n.x * 0.003 * options.centrale;
      n.vy += -n.y * 0.003 * options.centrale;
    }
    const mx = Math.max(-10, Math.min(10, n.vx * 0.6));
    const my = Math.max(-10, Math.min(10, n.vy * 0.6));
    n.x += mx;
    n.y += my;
    const move = Math.abs(mx) + Math.abs(my);
    if (move > maxMove) maxMove = move;
    n.vx *= 0.85;
    n.vy *= 0.85;
  }
  if (activeGroupForce?.bubbleHierarchy) {
    const push = enforceGroupBubbles(nodes, activeGroupForce, cooling);
    if (push > maxMove) maxMove = push;
  }
  if (nodes.length >= STACK_SEPARATION_MIN_NODES) {
    const push = separateStackedNodes(nodes, cooling);
    if (push > maxMove) maxMove = push;
  }
  return maxMove;
}

// Gros graphes (300 nœuds et plus) : les nœuds très liés finissaient empilés
// au même endroit (répulsion bornée à dist = 1, déplacement borné à 10, et
// direction nulle quand deux nœuds sont exactement superposés). Une passe de
// séparation par grille spatiale (O(n) en pratique) écarte les paires plus
// proches que STACK_MIN_DISTANCE. Deux nœuds exactement superposés partent
// dans une direction déterministe (indices), donc reproductible.
export const STACK_SEPARATION_MIN_NODES = 300;
export const STACK_MIN_DISTANCE = 14;

export function separateStackedNodes(nodes: GraphNode[], cooling: number): number {
  const cell = STACK_MIN_DISTANCE;
  const grid = new Map<number, number[]>();
  const key = (cx: number, cy: number) => (cx + 32768) * 65536 + (cy + 32768);
  for (let i = 0; i < nodes.length; i++) {
    const k = key(Math.floor(nodes[i].x / cell), Math.floor(nodes[i].y / cell));
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  }
  const strength = 0.5 * Math.max(0.2, cooling);
  let maxPush = 0;
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    const cx = Math.floor(a.x / cell);
    const cy = Math.floor(a.y / cell);
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gy = cy - 1; gy <= cy + 1; gy++) {
        const list = grid.get(key(gx, gy));
        if (!list) continue;
        for (const j of list) {
          if (j <= i) continue;
          const b = nodes[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let dist = Math.hypot(dx, dy);
          if (dist >= STACK_MIN_DISTANCE) continue;
          if (dist < 1e-6) {
            const angle = ((i * 7919 + j * 104729) % 360) * (Math.PI / 180);
            dx = Math.cos(angle);
            dy = Math.sin(angle);
            dist = 1;
          }
          const push = ((STACK_MIN_DISTANCE - Math.min(dist, STACK_MIN_DISTANCE)) * strength) / 2;
          const ux = dx / dist;
          const uy = dy / dist;
          if (!a.pinned) {
            a.x -= ux * push;
            a.y -= uy * push;
          }
          if (!b.pinned) {
            b.x += ux * push;
            b.y += uy * push;
          }
          if (push > maxPush) maxPush = push;
        }
      }
    }
  }
  return maxPush;
}

// Layout complet d'un coup (tests, petits graphes).
export function runForceLayout(
  nodes: GraphNode[],
  edges: readonly GraphEdge[],
  options: ForceOptions,
  iterations = 250,
  groupForce?: GroupForceConfig | null,
): void {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (let iter = 0; iter < iterations; iter++) {
    forceStep(nodes, edges, byId, options, 1 - iter / iterations, groupForce);
  }
}

export type ForceSimulation = {
  // Fait avancer la simulation pendant au plus `budgetMs` ; renvoie `true`
  // quand elle est refroidie (rien d'autre à calculer jusqu'au prochain
  // réchauffement).
  step: (budgetMs: number) => boolean;
  // De nouveaux liens sont arrivés : redonne de la chaleur (les notes liées
  // se rapprochent) sans repartir de zéro.
  // `heat` ∈ ]0, 1] (0,5 par défaut) : un graphe repris du cache ne reçoit
  // qu'un léger réchauffement (sinon il se « reforme » sous les yeux).
  reheat: (heat?: number) => void;
  readonly done: boolean;
  readonly iteration: number;
};

// Simulation par TRANCHES : `nodes` est modifié sur place ; `getEdges` est
// relu à chaque itération (les arêtes arrivent au fil des lectures).
// Arrêt anticipé : plus aucun nœud ne bouge de plus de STABLE_MOVE (unités
// du monde) pendant STABLE_STEPS itérations de suite → la simulation est
// stable, elle s'arrête (plus aucun calcul ni dessin) jusqu'à la prochaine
// interaction (glisser, épingle, nouveaux liens, curseurs de forces).
const STABLE_MOVE = 0.05;
const STABLE_STEPS = 5;

export function createForceSimulation(
  nodes: GraphNode[],
  getEdges: () => readonly GraphEdge[],
  options: ForceOptions,
  iterations = 250,
  now: () => number = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  // Chaleur de départ ∈ ]0, 1] : < 1 quand les positions viennent du cache
  // (graphe déjà placé, il ne faut que l'ajuster).
  startHeat = 1,
  getGroupForce?: () => GroupForceConfig | null,
): ForceSimulation {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  let iter = Math.round(iterations * (1 - Math.max(0.05, Math.min(1, startHeat))));
  let calm = 0;
  const sim: ForceSimulation = {
    step(budgetMs) {
      const start = now();
      // Au moins UNE itération par appel (progression garantie), puis tant
      // que la tranche n'est pas écoulée.
      do {
        if (iter >= iterations) break;
        const moved = forceStep(nodes, getEdges(), byId, options, 1 - iter / iterations, getGroupForce?.() ?? null);
        iter += 1;
        calm = moved < STABLE_MOVE ? calm + 1 : 0;
        if (calm >= STABLE_STEPS) iter = iterations;
      } while (now() - start < budgetMs);
      return iter >= iterations;
    },
    reheat(heat = 0.5) {
      // Jamais plus froid que `heat` (la moitié du refroidissement initial
      // par défaut).
      iter = Math.min(iter, Math.round(iterations * (1 - Math.max(0.01, Math.min(1, heat)))));
      calm = 0;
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
