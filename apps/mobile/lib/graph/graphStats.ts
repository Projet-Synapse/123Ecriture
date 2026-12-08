// ✒️ 123ECRITURE — lib/graph/graphStats.ts — tailles des nœuds et des liens par fonction statistique
//////////////////////////////////////////////////////////////////////////////
//
// La taille d'un nœud peut suivre : le nombre de voisins (historique), les
// liens entrants (rétroliens), les liens sortants, la centralité
// (PageRank ou intermédiarité), la taille du fichier, la date de
// modification — ou être uniforme. L'épaisseur d'un lien peut suivre le
// nombre de liens entre les deux notes.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN), testé dans graphStats.test.ts.
//   • Les calculs lourds (PageRank, intermédiarité) sont ASYNCHRONES et
//     découpés en tranches (createSlicer, abandonnables) : jamais de gel,
//     même sur un grand coffre. GraphView les relance peu (débounce) et garde
//     le résultat tant que les liens ne changent pas.
//   • Échelle BORNÉE : chaque mesure est ramenée à [0, 1] (racine carrée pour
//     tasser les valeurs extrêmes), le rayon reste entre RADIUS_MIN et
//     RADIUS_MAX (× curseur « Taille des nœuds ») et l'épaisseur d'un lien
//     entre 1 et LINK_FACTOR_MAX × le curseur « Épaisseur des liens ».
//   • Une mesure inconnue (note non lue, date absente) vaut le minimum.
//
//////////////////////////////////////////////////////////////////////////////

import { createSlicer, type SliceControl } from '../search/yieldToEventLoop';

export const NODE_SIZE_FUNCTIONS = ['degree', 'backlinks', 'outlinks', 'pagerank', 'betweenness', 'filesize', 'modified', 'uniform'] as const;
export type NodeSizeFunction = (typeof NODE_SIZE_FUNCTIONS)[number];
export const LINK_SIZE_FUNCTIONS = ['uniform', 'count'] as const;
export type LinkSizeFunction = (typeof LINK_SIZE_FUNCTIONS)[number];

export const NODE_SIZE_LABELS: Record<NodeSizeFunction, string> = {
  degree: 'Voisins',
  backlinks: 'Liens entrants',
  outlinks: 'Liens sortants',
  pagerank: 'PageRank',
  betweenness: 'Intermédiarité',
  filesize: 'Taille du fichier',
  modified: 'Modifié récemment',
  uniform: 'Uniforme',
};
export const LINK_SIZE_LABELS: Record<LinkSizeFunction, string> = {
  uniform: 'Uniforme',
  count: 'Nombre de liens',
};

export function isNodeSizeFunction(v: unknown): v is NodeSizeFunction {
  return typeof v === 'string' && (NODE_SIZE_FUNCTIONS as readonly string[]).includes(v);
}
export function isLinkSizeFunction(v: unknown): v is LinkSizeFunction {
  return typeof v === 'string' && (LINK_SIZE_FUNCTIONS as readonly string[]).includes(v);
}

export const RADIUS_MIN = 3;
export const RADIUS_MAX = 12;
export const LINK_FACTOR_MAX = 4;

export type Directed = ReadonlyMap<string, ReadonlyMap<string, number>>;

export type StatsInput = {
  ids: readonly string[];
  directed: Directed;
  // Taille du contenu lu (caractères), date de modification (ms).
  fileSize?: ReadonlyMap<string, number>;
  modifiedAt?: ReadonlyMap<string, number>;
};

//////// 1. Mesures brutes ////////////////////////////////////////////////

function neighbours(ids: readonly string[], directed: Directed): Map<string, Set<string>> {
  const known = new Set(ids);
  const adj = new Map<string, Set<string>>(ids.map((id) => [id, new Set<string>()]));
  for (const [src, targets] of directed) {
    if (!known.has(src)) continue;
    for (const dst of targets.keys()) {
      if (!known.has(dst) || dst === src) continue;
      adj.get(src)?.add(dst);
      adj.get(dst)?.add(src);
    }
  }
  return adj;
}

export function degreeOf(input: StatsInput, kind: 'degree' | 'backlinks' | 'outlinks'): Map<string, number> {
  const out = new Map<string, number>(input.ids.map((id) => [id, 0]));
  if (kind === 'degree') {
    for (const [id, set] of neighbours(input.ids, input.directed)) out.set(id, set.size);
    return out;
  }
  for (const [src, targets] of input.directed) {
    for (const dst of targets.keys()) {
      if (!out.has(src) || !out.has(dst) || src === dst) continue;
      if (kind === 'outlinks') out.set(src, (out.get(src) ?? 0) + 1);
      else out.set(dst, (out.get(dst) ?? 0) + 1);
    }
  }
  return out;
}

// PageRank (amortissement 0,85, 30 itérations au plus), liens orientés.
export async function pageRank(input: StatsInput, control?: SliceControl, iterations = 30): Promise<Map<string, number>> {
  const tick = createSlicer(control);
  const n = input.ids.length;
  const rank = new Map<string, number>(input.ids.map((id) => [id, n ? 1 / n : 0]));
  if (n === 0) return rank;
  const known = new Set(input.ids);
  const outs = new Map<string, string[]>();
  for (const [src, targets] of input.directed) {
    if (!known.has(src)) continue;
    outs.set(src, [...targets.keys()].filter((t) => known.has(t) && t !== src));
  }
  const d = 0.85;
  for (let it = 0; it < iterations; it++) {
    const next = new Map<string, number>(input.ids.map((id) => [id, (1 - d) / n]));
    let dangling = 0;
    for (const id of input.ids) {
      const r = rank.get(id) ?? 0;
      const targets = outs.get(id);
      if (!targets || targets.length === 0) {
        dangling += r;
        continue;
      }
      const share = (d * r) / targets.length;
      for (const t of targets) next.set(t, (next.get(t) ?? 0) + share);
      await tick();
    }
    let delta = 0;
    for (const id of input.ids) {
      const v = (next.get(id) ?? 0) + (d * dangling) / n;
      delta += Math.abs(v - (rank.get(id) ?? 0));
      rank.set(id, v);
    }
    if (delta < 1e-6) break;
  }
  return rank;
}

// Intermédiarité (Brandes, graphe non orienté non pondéré). Les nœuds
// isolés n'y participent pas (0) : le calcul ne porte que sur les nœuds liés.
export async function betweenness(input: StatsInput, control?: SliceControl): Promise<Map<string, number>> {
  const tick = createSlicer(control);
  const adj = neighbours(input.ids, input.directed);
  const linked = input.ids.filter((id) => (adj.get(id)?.size ?? 0) > 0);
  const cb = new Map<string, number>(input.ids.map((id) => [id, 0]));
  for (const s of linked) {
    const stack: string[] = [];
    const pred = new Map<string, string[]>();
    const sigma = new Map<string, number>([[s, 1]]);
    const dist = new Map<string, number>([[s, 0]]);
    const queue: string[] = [s];
    for (let qi = 0; qi < queue.length; qi++) {
      const v = queue[qi];
      stack.push(v);
      for (const w of adj.get(v) ?? []) {
        if (!dist.has(w)) {
          dist.set(w, (dist.get(v) ?? 0) + 1);
          queue.push(w);
        }
        if (dist.get(w) === (dist.get(v) ?? 0) + 1) {
          sigma.set(w, (sigma.get(w) ?? 0) + (sigma.get(v) ?? 0));
          const list = pred.get(w) ?? [];
          list.push(v);
          pred.set(w, list);
        }
      }
    }
    const delta = new Map<string, number>();
    while (stack.length) {
      const w = stack.pop() as string;
      for (const v of pred.get(w) ?? []) {
        const c = ((sigma.get(v) ?? 0) / (sigma.get(w) || 1)) * (1 + (delta.get(w) ?? 0));
        delta.set(v, (delta.get(v) ?? 0) + c);
      }
      if (w !== s) cb.set(w, (cb.get(w) ?? 0) + (delta.get(w) ?? 0));
    }
    await tick();
  }
  // Non orienté : chaque chemin compté dans les deux sens.
  for (const [id, v] of cb) cb.set(id, v / 2);
  return cb;
}

export async function computeNodeMetric(fn: NodeSizeFunction, input: StatsInput, control?: SliceControl): Promise<Map<string, number>> {
  switch (fn) {
    case 'degree':
    case 'backlinks':
    case 'outlinks':
      return degreeOf(input, fn);
    case 'pagerank':
      return pageRank(input, control);
    case 'betweenness':
      return betweenness(input, control);
    case 'filesize':
      return new Map(input.ids.map((id) => [id, input.fileSize?.get(id) ?? 0]));
    case 'modified':
      return new Map(input.ids.map((id) => [id, input.modifiedAt?.get(id) ?? 0]));
    case 'uniform':
      return new Map(input.ids.map((id) => [id, 0]));
  }
}

//////// 2. Échelles bornées //////////////////////////////////////////////

// Mesures → [0, 1] (racine carrée de la position entre min et max). Toutes
// égales (ou vide) : 0 partout. Valeurs non finies → 0.
export function normalizeMetric(values: ReadonlyMap<string, number>): Map<string, number> {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values.values()) {
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const out = new Map<string, number>();
  const span = max - min;
  for (const [id, v] of values) {
    out.set(id, Number.isFinite(v) && span > 0 ? Math.sqrt((v - min) / span) : 0);
  }
  return out;
}

// Rayon de base (avant le curseur « Taille des nœuds ») : RADIUS_MIN…RADIUS_MAX.
export function radiusFromNorm(norm: number | undefined): number {
  const t = Number.isFinite(norm) ? Math.max(0, Math.min(1, norm as number)) : 0;
  return RADIUS_MIN + (RADIUS_MAX - RADIUS_MIN) * t;
}

// Facteur d'épaisseur d'un lien selon son nombre d'occurrences (1 → 1,
// 2 → 2, 4 → 3, 8+ → 4).
export function linkFactor(fn: LinkSizeFunction, count: number): number {
  if (fn === 'uniform' || !Number.isFinite(count) || count <= 1) return 1;
  return Math.min(LINK_FACTOR_MAX, 1 + Math.log2(count));
}

// Nombre de liens entre deux notes, dans les deux sens.
export function pairCount(directed: Directed, a: string, b: string): number {
  return (directed.get(a)?.get(b) ?? 0) + (directed.get(b)?.get(a) ?? 0);
}
