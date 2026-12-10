// ✒️ 123ECRITURE — lib/graph/localGraph.ts — graphe LOCAL d'une note (barre latérale droite)
//////////////////////////////////////////////////////////////////////////////
//
// Le cœur PUR du « Graphe local » de l'éditeur : à partir de l'index des
// liens du coffre (lib/graph/linkIndex.ts), extrait le sous-graphe centré sur
// la note ouverte — ses liens entrants et sortants jusqu'à 3 niveaux, avec
// en option les tags et les pièces jointes — et le place (même simulation de
// forces que la vue graphique, lib/graph/graphModel.ts). Aucun import
// React/RN : testé dans localGraph.test.ts.
//
// Invariants du fichier :
//   • Liens NON orientés (comme la vue graphique : A→B et B→A = une arête) ;
//     parcours en largeur borné par la profondeur (1 à 3, clampDepth du
//     mode focus). La note centrale est toujours incluse, à la distance 0.
//   • Les tags et les pièces jointes sont des FEUILLES : ils ne servent pas
//     à atteindre d'autres notes. Une feuille est à la distance de la
//     première note qui la porte + 1 et n'apparaît que si cette distance
//     tient dans la profondeur ; elle est reliée à TOUTES les notes
//     affichées qui la portent (un tag partagé rapproche donc les notes).
//   • Une pièce jointe n'est pas dans l'arborescence : c'est un embed
//     `![[image.png]]` / `![](image.png)` qui ne mène à aucune note du
//     coffre (voir extractAttachmentTargets, résolu par l'appelant).
//   • BORNÉ : au plus MAX_LOCAL_NOTES notes (les plus connectées d'abord à
//     chaque niveau) et MAX_LOCAL_LEAVES feuilles ; `truncated` le signale.
//   • Mise en page DÉTERMINISTE (positions de départ tirées de l'identifiant,
//     note centrale épinglée au centre) : rouvrir ou recalculer le même
//     sous-graphe donne le même dessin, rien ne « saute ».
//
// SOMMAIRE :
//   1. Réglages (persistés dans graphSettings.localGraph)
//   2. Pièces jointes d'une note
//   3. Sous-graphe centré sur une note
//   4. Mise en page
//
//////////////////////////////////////////////////////////////////////////////

import { clampDepth, MAX_FOCUS_DEPTH, MIN_FOCUS_DEPTH } from './graphFocus';
import { DEFAULT_FORCES, runForceLayout, type GraphNode } from './graphModel';
import { degreeOf, type LinkIndex } from './linkIndex';
import type { NodeShape } from './graphShapes';

//////// 1. Réglages (persistés dans graphSettings.localGraph) ////////////////

// Seules les valeurs qui ne sont PAS celles par défaut sont enregistrées :
// section repliée, profondeur 1, sans tags ni pièces jointes.
export type LocalGraphSettings = {
  open?: true;
  depth?: number;
  tags?: true;
  attachments?: true;
};

export type LocalGraphOptions = { open: boolean; depth: number; tags: boolean; attachments: boolean };

export const DEFAULT_LOCAL_GRAPH_DEPTH = MIN_FOCUS_DEPTH;

export function normalizeLocalGraphSettings(raw: unknown): LocalGraphSettings | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const out: LocalGraphSettings = {};
  if (rec.open === true) out.open = true;
  const depth = clampDepth(rec.depth);
  if (depth !== DEFAULT_LOCAL_GRAPH_DEPTH) out.depth = depth;
  if (rec.tags === true) out.tags = true;
  if (rec.attachments === true) out.attachments = true;
  return Object.keys(out).length > 0 ? out : undefined;
}

export function resolveLocalGraphOptions(settings: LocalGraphSettings | undefined): LocalGraphOptions {
  return {
    open: settings?.open === true,
    depth: clampDepth(settings?.depth),
    tags: settings?.tags === true,
    attachments: settings?.attachments === true,
  };
}

// Applique un changement partiel et renvoie les réglages à enregistrer
// (undefined = tout par défaut, rien à écrire).
export function patchLocalGraphSettings(
  current: LocalGraphSettings | undefined,
  patch: Partial<LocalGraphOptions>,
): LocalGraphSettings | undefined {
  return normalizeLocalGraphSettings({ ...resolveLocalGraphOptions(current), ...patch });
}

export const LOCAL_GRAPH_DEPTHS = Array.from({ length: MAX_FOCUS_DEPTH - MIN_FOCUS_DEPTH + 1 }, (_, i) => MIN_FOCUS_DEPTH + i);

//////// 2. Pièces jointes d'une note /////////////////////////////////////////

// Extensions qui désignent une NOTE (ou un fichier du coffre ouvert dans
// l'éditeur) : jamais une pièce jointe, même si l'embed ne se résout pas.
const NOTE_EXTENSIONS = new Set(['md', 'mdx', 'markdown', 'canvas', 'chart', 'excalidraw']);

function extensionOf(target: string): string {
  const name = target.slice(target.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase();
}

function cleanAttachmentTarget(raw: string): string | null {
  const target = raw
    .split('|')[0]
    .split('#')[0]
    .split('?')[0]
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/^\/+/, '');
  if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) return null;
  const ext = extensionOf(target);
  if (!/^[a-z0-9]{1,8}$/.test(ext) || NOTE_EXTENSIONS.has(ext)) return null;
  return target;
}

// Cibles des embeds `![[fichier.ext]]` et des images Markdown `![](fichier.ext)`
// qui ont une extension de fichier (hors notes et hors URL), sans doublon
// (casse ignorée). L'appelant retire ensuite celles qui mènent à une note du
// coffre (un `![[script.js]]` peut être un fichier de code de l'arborescence).
export function extractAttachmentTargets(content: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (raw: string) => {
    const target = cleanAttachmentTarget(raw);
    if (!target) return;
    const key = target.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(target);
  };
  for (const match of content.matchAll(/!\[\[([^\]]+)\]\]/g)) add(match[1]);
  for (const match of content.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) {
    // `<adresse avec espaces>` ou adresse sans espace suivie d'un titre éventuel.
    const inner = match[1].trim();
    let raw = inner.startsWith('<') ? inner.slice(1, Math.max(1, inner.indexOf('>'))) : inner.split(/\s+/)[0];
    try {
      raw = decodeURIComponent(raw);
    } catch {
      // adresse mal encodée : telle quelle
    }
    add(raw);
  }
  return out;
}

//////// 3. Sous-graphe centré sur une note ///////////////////////////////////

export const MAX_LOCAL_NOTES = 120;
export const MAX_LOCAL_LEAVES = 40;

// Ce que le sous-graphe sait de chaque note (extrait UNE fois, à la lecture).
export type LocalNoteMeta = {
  // Tags en minuscules, sans « # ».
  tags: string[];
  // Pièces jointes (cibles) qui ne mènent à aucune note du coffre.
  attachments: string[];
  // Rang du groupe de couleur gagnant (−1 = aucun).
  group: number;
  // Forme demandée par la propriété `forme` / `shape`.
  shape: NodeShape | null;
};

export type LocalGraphData = {
  index: LinkIndex;
  meta: ReadonlyMap<string, LocalNoteMeta>;
  // Notes du coffre non lues (coffre au-delà de la limite de lecture).
  unreadNotes: number;
};

export type LocalNodeType = 'note' | 'tag' | 'attachment';

export type LocalGraphNode = {
  id: string;
  type: LocalNodeType;
  label: string;
  // Distance en liens depuis la note centrale (0 = elle-même).
  depth: number;
  // Voisins distincts (notes : dans tout le coffre ; feuilles : notes affichées).
  degree: number;
  // Notes seulement.
  relPath?: string;
  folder?: string;
  group?: number;
  shape?: NodeShape | null;
};

export type LocalGraphEdge = { source: string; target: string; type: 'link' | 'tag' | 'attachment' };

export type LocalSubgraph = {
  centerId: string;
  nodes: LocalGraphNode[];
  edges: LocalGraphEdge[];
  // Des notes ou des feuilles ont été écartées (limites ci-dessus).
  truncated: boolean;
};

export const tagNodeId = (tag: string) => `tag:${tag}`;
export const attachmentNodeId = (target: string) => `attachment:${target.toLowerCase()}`;

function baseNameOf(relPath: string): string {
  const name = relPath.slice(relPath.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

function sortedDistinctNeighbors(index: LinkIndex, relPath: string): string[] {
  const out = index.out.get(relPath) ?? [];
  const inn = index.in.get(relPath) ?? [];
  if (inn.length === 0) return out as string[];
  return [...new Set([...out, ...inn])];
}

export function computeLocalSubgraph(
  data: LocalGraphData,
  centerId: string,
  options: { depth: number; tags: boolean; attachments: boolean; maxNotes?: number; maxLeaves?: number },
): LocalSubgraph | null {
  const { index } = data;
  const center = index.notes.get(centerId);
  if (!center) return null;
  const depth = clampDepth(options.depth);
  const maxNotes = Math.max(1, options.maxNotes ?? MAX_LOCAL_NOTES);
  const maxLeaves = Math.max(0, options.maxLeaves ?? MAX_LOCAL_LEAVES);
  let truncated = false;

  // 1. Notes : parcours en largeur, niveau par niveau ; dans un niveau, les
  //    plus connectées d'abord (puis l'ordre alphabétique) si on doit couper.
  const dist = new Map<string, number>([[centerId, 0]]);
  const degrees = new Map<string, number>();
  const degree = (relPath: string) => {
    let d = degrees.get(relPath);
    if (d === undefined) {
      d = degreeOf(index, relPath);
      degrees.set(relPath, d);
    }
    return d;
  };
  let frontier = [centerId];
  for (let level = 1; level <= depth && frontier.length > 0; level += 1) {
    const found = new Set<string>();
    for (const from of frontier) {
      for (const to of sortedDistinctNeighbors(index, from)) {
        if (!dist.has(to) && index.notes.has(to)) found.add(to);
      }
    }
    const ordered = [...found].sort((a, b) => degree(b) - degree(a) || a.localeCompare(b));
    const room = maxNotes - dist.size;
    if (ordered.length > room) truncated = true;
    const kept = ordered.slice(0, Math.max(0, room));
    for (const relPath of kept) dist.set(relPath, level);
    frontier = kept;
  }

  const nodes: LocalGraphNode[] = [];
  for (const [relPath, level] of dist) {
    const note = index.notes.get(relPath);
    if (!note) continue;
    const meta = data.meta.get(relPath);
    nodes.push({
      id: relPath,
      type: 'note',
      label: baseNameOf(note.name || relPath),
      depth: level,
      degree: degree(relPath),
      relPath,
      folder: note.folder,
      group: meta?.group ?? -1,
      shape: meta?.shape ?? null,
    });
  }

  // 2. Liens entre notes affichées (une arête par paire, quel que soit le sens).
  const edges: LocalGraphEdge[] = [];
  const seen = new Set<string>();
  for (const from of dist.keys()) {
    for (const to of index.out.get(from) ?? []) {
      if (!dist.has(to) || to === from) continue;
      const key = from < to ? `${from}\u0000${to}` : `${to}\u0000${from}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ source: from, target: to, type: 'link' });
    }
  }

  // 3. Feuilles : tags et pièces jointes des notes affichées.
  const addLeaves = (
    type: 'tag' | 'attachment',
    valuesOf: (meta: LocalNoteMeta) => readonly string[],
    idOf: (value: string) => string,
    labelOf: (value: string) => string,
  ) => {
    const leaves = new Map<string, { value: string; depth: number; notes: string[] }>();
    for (const [relPath, level] of dist) {
      const meta = data.meta.get(relPath);
      if (!meta) continue;
      for (const value of valuesOf(meta)) {
        const id = idOf(value);
        const leaf = leaves.get(id) ?? { value, depth: Infinity, notes: [] };
        leaf.depth = Math.min(leaf.depth, level + 1);
        leaf.notes.push(relPath);
        leaves.set(id, leaf);
      }
    }
    const reachable = [...leaves.entries()]
      .filter(([, leaf]) => leaf.depth <= depth)
      .sort((a, b) => b[1].notes.length - a[1].notes.length || a[0].localeCompare(b[0]));
    if (reachable.length > maxLeaves) truncated = true;
    for (const [id, leaf] of reachable.slice(0, maxLeaves)) {
      nodes.push({ id, type, label: labelOf(leaf.value), depth: leaf.depth, degree: leaf.notes.length });
      for (const relPath of leaf.notes) edges.push({ source: relPath, target: id, type });
    }
  };
  if (options.tags) addLeaves('tag', (m) => m.tags, tagNodeId, (t) => `#${t}`);
  if (options.attachments) {
    addLeaves('attachment', (m) => m.attachments, attachmentNodeId, (a) => a.slice(a.lastIndexOf('/') + 1));
  }

  return { centerId, nodes, edges, truncated };
}

//////// 4. Mise en page //////////////////////////////////////////////////////

// Nombre pseudo-aléatoire stable dans [0, 1) tiré d'un texte (FNV-1a).
function unitHash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

export type LocalLayout = {
  positions: Map<string, { x: number; y: number }>;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
};

// Mêmes forces que la vue graphique (DEFAULT_FORCES), distance un peu plus
// courte (panneau étroit). La note centrale est épinglée en (0, 0).
export const LOCAL_LAYOUT_ITERATIONS = 220;

export function layoutLocalGraph(sub: LocalSubgraph): LocalLayout {
  const simNodes: GraphNode[] = sub.nodes.map((n) => {
    const isCenter = n.id === sub.centerId;
    const angle = unitHash(`a:${n.id}`) * Math.PI * 2;
    const radius = isCenter ? 0 : 50 * Math.max(1, n.depth) + unitHash(`r:${n.id}`) * 20;
    return {
      id: n.id,
      name: n.label,
      folder: n.folder ?? '',
      // Les feuilles (tags, pièces jointes) ne sont pas des notes : `kind`
      // n'est lu que par le dessin des notes, jamais par la simulation.
      kind: 'markdown',
      links: n.degree,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      vx: 0,
      vy: 0,
      ...(isCenter ? { pinned: true } : {}),
    };
  });
  runForceLayout(simNodes, sub.edges, { ...DEFAULT_FORCES, distance: 60 }, LOCAL_LAYOUT_ITERATIONS);
  const positions = new Map<string, { x: number; y: number }>();
  let minX = 0;
  let minY = 0;
  let maxX = 0;
  let maxY = 0;
  for (const n of simNodes) {
    positions.set(n.id, { x: n.x + 0, y: n.y + 0 }); // « + 0 » : -0 devient 0
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x);
    maxY = Math.max(maxY, n.y);
  }
  return { positions, bounds: { minX, minY, maxX, maxY } };
}
