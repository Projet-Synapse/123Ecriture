// ✒️ 123ECRITURE — lib/graph/groupBubbles.ts — bulles spatiales imbriquées (« hémisphères ») de la vue graphique
//////////////////////////////////////////////////////////////////////////////
//
// Transforme les groupes de la vue graphique en zones visuelles distinctes,
// y compris IMBRIQUÉES (bulles dans des bulles, multi-niveaux, quel que soit
// le type de filtre : path:, tag:, [propriété], file:, ou parentId explicite) :
//   • Placement des ancres (computeGroupAnchors) : calcul des rayons du bas
//     vers le haut puis positionnement du haut vers le bas, en réservant une
//     sous-zone dédiée aux nœuds directs de chaque parent qui possède aussi
//     des sous-groupes, afin que les nœuds parent-seuls et les sous-bulles ne
//     partagent jamais le même centre ni ne se chevauchent entre frères.
//   • Simulation de forces (applyGroupAttraction / enforceGroupBubbles /
//     GroupForceConfig) : chaque nœud est attiré en O(N) vers la zone dédiée
//     de son groupe le plus spécifique, tandis qu'une passe d'exclusion
//     bottom-up maintient chaque nœud non-membre strictement HORS des bulles
//     auxquelles il n'appartient pas et sépare les bulles sœurs.
//   • Enveloppes englobantes (computeGroupBubbles) : calculées de l'intérieur
//     vers l'extérieur (bottom-up) pour que chaque bulle parente englobe avec
//     une marge propre ses propres nœuds ET les bulles de ses enfants, puis
//     renvoyées de l'extérieur vers l'intérieur (top-down) pour le dessin.
//   • Étiquettes sans chevauchement (projectGroupBubbles / resolveBubbleLabels) :
//     les titres de bulles parentes et filles sont placés sans se recouvrir.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN/DOM), compatible Desktop, Web et
//     Mobile ; testé dans groupBubbles.test.ts.
//   • Complexité O(N·G + G²) par itération (G ≤ 30) — aucun gel.
//   • Sans groupe actif (ou tous masqués), aucun effet sur la simulation ni
//     aucun dessin supplémentaire.
//
//////////////////////////////////////////////////////////////////////////////

import { resolveGroupHierarchy, type GraphGroup, type GroupHierarchy } from './graphGroups';
import type { GraphNode } from './graphModel';
import type { ScreenRect } from './graphRender';

export type GroupAnchor = {
  groupIndex: number;
  groupId: string;
  x: number;
  y: number;
  radius: number;
  // Zone dédiée aux nœuds DIRECTS de ce groupe (non inclus dans un enfant).
  // Coïncide avec (x, y, radius) pour une feuille ou un parent sans nœuds
  // directs ; séparée des sous-bulles pour un parent ayant des nœuds propres.
  directX: number;
  directY: number;
  directRadius: number;
  count: number;
  directCount: number;
  color: string;
  label: string;
  depth: number;
  parentGroupId?: string;
};

export type GroupBubble = {
  groupIndex: number;
  groupId: string;
  x: number;
  y: number;
  radius: number;
  count: number;
  color: string;
  label: string;
  depth: number;
  parentGroupId?: string;
};

export type ScreenGroupBubble = {
  groupIndex: number;
  groupId: string;
  sx: number;
  sy: number;
  sr: number;
  color: string;
  label: string;
  count: number;
  fontSize: number;
  depth: number;
  parentGroupId?: string;
  labelX: number;
  labelY: number;
};

export type GroupForceHierarchyEntry = {
  groupIndex: number;
  depth: number;
  parentIndex: number | null;
  childrenIndices: readonly number[];
  anchorX: number;
  anchorY: number;
  directX: number;
  directY: number;
};

export type GroupForceHierarchy = {
  // Groupes actifs triés bottom-up (profondeur décroissante, enfants d'abord).
  bottomUp: readonly GroupForceHierarchyEntry[];
  // Rang du groupe → ensemble { groupe, parent, grand-parent… } (O(1)).
  selfAndAncestorsByGroup: ReadonlyMap<number, ReadonlySet<number>>;
  // Optionnel : appartenance multi-groupes complète (inclut les groupes
  // chevauchants non imbriqués), filtrée aux groupes actifs.
  nodeAllGroupsById?: ReadonlyMap<string, ReadonlySet<number>>;
};

export type GroupForceConfig = {
  // Nœud → rang de son groupe le plus spécifique (seulement pour les groupes visibles actifs).
  nodeGroupById: ReadonlyMap<string, number>;
  // Rang du groupe → point d'ancrage des nœuds directs dans le repère monde.
  anchors: ReadonlyMap<number, { x: number; y: number }>;
  // Force d'attraction douce vers l'ancre (défaut : DEFAULT_GROUP_ATTRACTION).
  strength?: number;
  // Structure hiérarchique utilisée pour l'exclusion des nœuds non-membres et
  // la séparation des bulles sœurs pendant la simulation.
  bubbleHierarchy?: GroupForceHierarchy;
};

export type BubbleCanvasContext = {
  beginPath: () => void;
  arc: (x: number, y: number, radius: number, startAngle: number, endAngle: number) => void;
  fill: () => void;
  stroke: () => void;
  fillText: (text: string, x: number, y: number) => void;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  globalAlpha: number;
  font: string;
  textAlign: 'left' | 'right' | 'center' | 'start' | 'end';
  textBaseline: 'top' | 'hanging' | 'middle' | 'alphabetic' | 'ideographic' | 'bottom';
};

// Attraction douce vers le centre d'hémisphère : assez forte pour rassembler
// les nœuds dans leur bulle, assez souple pour laisser respirer la répulsion
// locale et les liens entre notes.
export const DEFAULT_GROUP_ATTRACTION = 0.036;

// Apparence des bulles (contraste lisible en thème clair comme en thème sombre).
export const BUBBLE_FILL_OPACITY = 0.11;
export const BUBBLE_STROKE_OPACITY = 0.42;
export const BUBBLE_LABEL_OPACITY = 0.92;
export const BUBBLE_STROKE_WIDTH = 1.5;
export const BUBBLE_PADDING = 28;
export const BUBBLE_NESTED_PADDING = 24;
export const BUBBLE_MIN_RADIUS = 36;
export const DEFAULT_ANCHOR_GAP = 90;
export const INNER_ANCHOR_GAP = 56;
export const INNER_ANCHOR_PADDING = 30;
export const BUBBLE_EXCLUSION_MARGIN = 12;
export const BUBBLE_SIBLING_GAP = 40;
const DEFAULT_NODE_RADIUS = 6;

// Opacités ajustées selon la profondeur d'imbrication pour que les sous-bulles
// ressortent clairement par-dessus leur bulle parente.
export function bubbleFillOpacity(depth = 0): number {
  return Math.min(0.24, BUBBLE_FILL_OPACITY + Math.max(0, depth) * 0.035);
}

export function bubbleStrokeOpacity(depth = 0): number {
  return Math.min(0.78, BUBBLE_STROKE_OPACITY + Math.max(0, depth) * 0.11);
}

// Rayon estimé (unités monde) d'un hémisphère contenant `count` nœuds.
export function estimateGroupRadius(count: number): number {
  const n = Math.max(1, count);
  return Math.max(55, 38 + Math.sqrt(n) * 26);
}

// Étiquette affichée en haut d'une bulle (requête nettoyée).
export function formatGroupBubbleLabel(query: string): string {
  return query.trim();
}

//////// 1. Ancres d'hémisphères (hiérarchiques, sans chevauchement) //////

// Place un ensemble de cercles de rayons donnés autour de (0, 0) sans chevauchement.
function packCirclesAroundOrigin(
  radii: readonly number[],
  gap: number,
  minRingRadius = 0,
  startAngle = 0,
): { offsets: { x: number; y: number }[]; boundingRadius: number } {
  const m = radii.length;
  if (m === 0) return { offsets: [], boundingRadius: 0 };
  if (m === 1) {
    return { offsets: [{ x: 0, y: 0 }], boundingRadius: radii[0] };
  }
  if (m === 2) {
    const dist = Math.max(minRingRadius * 2, radii[0] + radii[1] + gap);
    const half = dist / 2;
    const cx = Math.cos(startAngle) * half;
    const cy = Math.sin(startAngle) * half;
    return {
      offsets: [
        { x: cx === 0 ? 0 : -cx, y: cy === 0 ? 0 : -cy },
        { x: cx, y: cy },
      ],
      boundingRadius: half + Math.max(radii[0], radii[1]),
    };
  }
  let ringRadius = minRingRadius;
  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) {
      const step = Math.min(j - i, m - (j - i));
      const sinHalf = Math.sin((Math.PI * step) / m);
      if (sinHalf <= 0) continue;
      const needed = (radii[i] + radii[j] + gap) / (2 * sinHalf);
      if (needed > ringRadius) ringRadius = needed;
    }
  }
  let maxExtent = 0;
  const offsets = radii.map((r, idx) => {
    const angle = -Math.PI / 2 + startAngle + (2 * Math.PI * idx) / m;
    const x = Math.cos(angle) * ringRadius;
    const y = Math.sin(angle) * ringRadius;
    if (ringRadius + r > maxExtent) maxExtent = ringRadius + r;
    return { x, y };
  });
  return { offsets, boundingRadius: maxExtent };
}

export function computeGroupAnchors(
  groups: readonly GraphGroup[],
  counts: readonly number[],
  options?: {
    gap?: number;
    minRingRadius?: number;
    innerGap?: number;
    hierarchy?: GroupHierarchy;
    directCounts?: readonly number[];
  },
): GroupAnchor[] {
  const gap = options?.gap ?? DEFAULT_ANCHOR_GAP;
  const minRingRadius = options?.minRingRadius ?? 0;
  const innerGap = options?.innerGap ?? INNER_ANCHOR_GAP;
  const hierarchy = options?.hierarchy ?? resolveGroupHierarchy(groups);

  // Détermine quels groupes sont actifs (visibles, requête non vide, et ont
  // des nœuds ou un enfant actif).
  const activeSet = new Set<number>();
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    const count = counts[i] ?? 0;
    const label = formatGroupBubbleLabel(group.query);
    if (hierarchy.effectivelyHidden[i] || group.hidden || !label || count <= 0) continue;
    activeSet.add(i);
  }
  // Un parent actif dans la hiérarchie ayant un enfant actif (même avec
  // count propre = 0) participe comme bulle englobante.
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const idx of [...activeSet]) {
      const p = hierarchy.parentByGroup[idx];
      if (p !== null && !activeSet.has(p) && !hierarchy.effectivelyHidden[p] && !groups[p].hidden && formatGroupBubbleLabel(groups[p].query)) {
        activeSet.add(p);
        expanded = true;
      }
    }
  }

  if (activeSet.size === 0) return [];

  // Arbre réduit aux groupes actifs.
  const activeChildren = new Map<number, number[]>();
  const roots: number[] = [];
  for (let i = 0; i < groups.length; i++) {
    if (!activeSet.has(i)) continue;
    const p = hierarchy.parentByGroup[i];
    if (p !== null && activeSet.has(p)) {
      const list = activeChildren.get(p) ?? [];
      list.push(i);
      activeChildren.set(p, list);
    } else {
      roots.push(i);
    }
  }

  // Passe 1 (bottom-up) : rayon hiérarchique, zone dédiée aux nœuds directs
  // du parent et décalages relatifs des enfants.
  const effectiveRadius = new Map<number, number>();
  const directOffsetByGroup = new Map<number, { x: number; y: number }>();
  const directRadiusByGroup = new Map<number, number>();
  const directCountByGroup = new Map<number, number>();
  const childOffsets = new Map<number, Map<number, { x: number; y: number }>>();
  const computed = new Set<number>();

  const computeRadius = (gi: number): number => {
    const hit = effectiveRadius.get(gi);
    if (hit !== undefined) return hit;
    if (computed.has(gi)) return estimateGroupRadius(counts[gi] ?? 1);
    computed.add(gi);
    const kids = activeChildren.get(gi) ?? [];
    const totalCount = Math.max(0, counts[gi] ?? 0);
    let directCount: number;
    if (options?.directCounts) {
      directCount = Math.max(0, options.directCounts[gi] ?? 0);
    } else if (kids.length === 0) {
      directCount = totalCount;
    } else {
      let kidSum = 0;
      for (const k of kids) kidSum += Math.max(0, counts[k] ?? 0);
      directCount = Math.max(0, totalCount - kidSum);
    }
    directCountByGroup.set(gi, directCount);

    if (kids.length === 0) {
      const baseRadius = estimateGroupRadius(Math.max(1, totalCount));
      effectiveRadius.set(gi, baseRadius);
      directOffsetByGroup.set(gi, { x: 0, y: 0 });
      directRadiusByGroup.set(gi, baseRadius);
      return baseRadius;
    }

    const kidRadii = kids.map((k) => computeRadius(k));
    const depth = hierarchy.depthByGroup[gi] ?? 0;
    const startAngle = ((depth % 3) * Math.PI) / 3;
    const offsets = new Map<number, { x: number; y: number }>();

    if (directCount > 0) {
      // Le parent possède ses propres nœuds directs EN PLUS de ses sous-groupes :
      // on réserve un cercle dédié à ses nœuds directs à côté des sous-bulles
      // pour qu'aucun nœud parent-seul ne converge au centre d'un enfant.
      const dRadius = estimateGroupRadius(directCount);
      const packed = packCirclesAroundOrigin([dRadius, ...kidRadii], innerGap, 0, startAngle);
      directOffsetByGroup.set(gi, packed.offsets[0]);
      directRadiusByGroup.set(gi, dRadius);
      for (let k = 0; k < kids.length; k++) {
        offsets.set(kids[k], packed.offsets[k + 1]);
      }
      childOffsets.set(gi, offsets);
      const r = packed.boundingRadius + INNER_ANCHOR_PADDING;
      effectiveRadius.set(gi, r);
      return r;
    }

    // Parent conteneur pur (0 nœud direct) : empile uniquement ses enfants.
    const packed = packCirclesAroundOrigin(kidRadii, innerGap, 0, startAngle);
    for (let k = 0; k < kids.length; k++) {
      offsets.set(kids[k], packed.offsets[k]);
    }
    childOffsets.set(gi, offsets);
    const r = Math.max(estimateGroupRadius(1), packed.boundingRadius + INNER_ANCHOR_PADDING);
    directOffsetByGroup.set(gi, { x: 0, y: 0 });
    directRadiusByGroup.set(gi, Math.max(BUBBLE_MIN_RADIUS, packed.boundingRadius));
    effectiveRadius.set(gi, r);
    return r;
  };

  for (const r of roots) computeRadius(r);

  // Passe 2 (top-down) : placement des racines puis des enfants à l'intérieur de leur parent.
  const rootRadii = roots.map((r) => effectiveRadius.get(r) ?? estimateGroupRadius(counts[r] ?? 1));
  const rootPack = packCirclesAroundOrigin(rootRadii, gap, minRingRadius, 0);

  const byIndex = new Map<number, GroupAnchor>();
  const placeSubtree = (gi: number, x: number, y: number, depth: number, parentGroupId?: string) => {
    const g = groups[gi];
    const radius = effectiveRadius.get(gi) ?? estimateGroupRadius(counts[gi] ?? 1);
    const dOff = directOffsetByGroup.get(gi) ?? { x: 0, y: 0 };
    const dRadius = directRadiusByGroup.get(gi) ?? radius;
    const dCount = directCountByGroup.get(gi) ?? Math.max(0, counts[gi] ?? 0);
    byIndex.set(gi, {
      groupIndex: gi,
      groupId: g.id,
      x,
      y,
      radius,
      directX: x + dOff.x,
      directY: y + dOff.y,
      directRadius: dRadius,
      count: counts[gi] ?? 0,
      directCount: dCount,
      color: g.color,
      label: formatGroupBubbleLabel(g.query),
      depth,
      ...(parentGroupId ? { parentGroupId } : {}),
    });
    const kids = activeChildren.get(gi) ?? [];
    const offsets = childOffsets.get(gi);
    for (const k of kids) {
      const off = offsets?.get(k) ?? { x: 0, y: 0 };
      placeSubtree(k, x + off.x, y + off.y, depth + 1, g.id);
    }
  };

  for (let i = 0; i < roots.length; i++) {
    placeSubtree(roots[i], rootPack.offsets[i].x, rootPack.offsets[i].y, 0);
  }

  // Ordre déterministe : profondeur croissante, puis rang du groupe.
  return [...byIndex.values()].sort((a, b) => (a.depth !== b.depth ? a.depth - b.depth : a.groupIndex - b.groupIndex));
}

export function buildGroupForceConfig(
  groups: readonly GraphGroup[],
  counts: readonly number[],
  groupIndexByPath: ReadonlyMap<string, number>,
  strength = DEFAULT_GROUP_ATTRACTION,
  hierarchy?: GroupHierarchy,
  groupIndicesByPath?: ReadonlyMap<string, readonly number[]>,
): GroupForceConfig | null {
  const resolvedHierarchy = hierarchy ?? resolveGroupHierarchy(groups);
  const directCounts = new Array<number>(groups.length).fill(0);
  for (const groupIndex of groupIndexByPath.values()) {
    if (groupIndex >= 0 && groupIndex < groups.length) directCounts[groupIndex] += 1;
  }

  const anchorList = computeGroupAnchors(groups, counts, {
    hierarchy: resolvedHierarchy,
    directCounts,
  });
  if (anchorList.length === 0) return null;

  const anchors = new Map<number, { x: number; y: number }>();
  const activeSet = new Set<number>();
  for (const a of anchorList) {
    anchors.set(a.groupIndex, { x: a.directX, y: a.directY });
    activeSet.add(a.groupIndex);
  }

  const nodeGroupById = new Map<string, number>();
  for (const [relPath, groupIndex] of groupIndexByPath) {
    if (activeSet.has(groupIndex)) nodeGroupById.set(relPath, groupIndex);
  }
  if (nodeGroupById.size === 0) return null;

  const selfAndAncestorsByGroup = new Map<number, Set<number>>();
  for (const a of anchorList) {
    const chain = new Set<number>([a.groupIndex]);
    let cursor = resolvedHierarchy.parentByGroup[a.groupIndex] ?? null;
    while (cursor !== null && !chain.has(cursor)) {
      if (activeSet.has(cursor)) chain.add(cursor);
      cursor = resolvedHierarchy.parentByGroup[cursor] ?? null;
    }
    selfAndAncestorsByGroup.set(a.groupIndex, chain);
  }

  const bottomUp: GroupForceHierarchyEntry[] = anchorList
    .map((a) => {
      const rawParent = resolvedHierarchy.parentByGroup[a.groupIndex] ?? null;
      const parentIndex = rawParent !== null && activeSet.has(rawParent) ? rawParent : null;
      const childrenIndices = (resolvedHierarchy.childrenByGroup[a.groupIndex] ?? []).filter((c) => activeSet.has(c));
      return {
        groupIndex: a.groupIndex,
        depth: a.depth,
        parentIndex,
        childrenIndices,
        anchorX: a.x,
        anchorY: a.y,
        directX: a.directX,
        directY: a.directY,
      };
    })
    .sort((a, b) => (a.depth !== b.depth ? b.depth - a.depth : a.groupIndex - b.groupIndex));

  let nodeAllGroupsById: Map<string, Set<number>> | undefined;
  if (groupIndicesByPath) {
    nodeAllGroupsById = new Map<string, Set<number>>();
    for (const [relPath, indices] of groupIndicesByPath) {
      const set = new Set<number>();
      for (const gi of indices) {
        if (!activeSet.has(gi)) continue;
        const chain = selfAndAncestorsByGroup.get(gi);
        if (chain) {
          for (const anc of chain) set.add(anc);
        } else {
          set.add(gi);
        }
      }
      if (set.size > 0) nodeAllGroupsById.set(relPath, set);
    }
  }

  return {
    nodeGroupById,
    anchors,
    strength,
    bubbleHierarchy: {
      bottomUp,
      selfAndAncestorsByGroup,
      ...(nodeAllGroupsById ? { nodeAllGroupsById } : {}),
    },
  };
}

// Attraction douce O(N) utilisable seule (tests) ou intégrée à forceStep.
export function applyGroupAttraction(
  nodes: readonly GraphNode[],
  groupForce: GroupForceConfig,
  cooling: number,
  centralScale = 1,
): void {
  const strength = (groupForce.strength ?? DEFAULT_GROUP_ATTRACTION) * Math.max(0.4, centralScale) * cooling;
  if (strength <= 0) return;
  for (const n of nodes) {
    if (n.pinned) continue;
    const gi = groupForce.nodeGroupById.get(n.id);
    if (gi === undefined) continue;
    const anchor = groupForce.anchors.get(gi);
    if (!anchor) continue;
    n.vx += (anchor.x - n.x) * strength;
    n.vy += (anchor.y - n.y) * strength;
  }
}

function deterministicUnitVector(id: string): { ux: number; uy: number } {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) {
    hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  }
  const angle = ((hash >>> 0) % 3600) * ((Math.PI * 2) / 3600);
  return { ux: Math.cos(angle), uy: Math.sin(angle) };
}

type LiveBubble = {
  entry: GroupForceHierarchyEntry;
  x: number;
  y: number;
  radius: number;
  members: GraphNode[];
  memberIds: Set<string>;
};

// Passe d'exclusion bottom-up et séparation des bulles sœurs pendant la
// simulation : garantit qu'à la convergence chaque nœud non-membre d'une bulle
// reste strictement à l'extérieur de son rayon (y compris les nœuds directs
// d'un parent vis-à-vis de ses sous-bulles et les nœuds non groupés), et que
// les bulles sœurs disjointes ne se chevauchent pas.
export function enforceGroupBubbles(
  nodes: GraphNode[],
  groupForce: GroupForceConfig,
  cooling: number,
): number {
  const bh = groupForce.bubbleHierarchy;
  if (!bh || bh.bottomUp.length === 0 || nodes.length === 0) return 0;

  const { bottomUp, selfAndAncestorsByGroup, nodeAllGroupsById } = bh;

  // Collecte des nœuds directement affectés à chaque groupe actif.
  const directNodesByGroup = new Map<number, GraphNode[]>();
  for (const n of nodes) {
    if (nodeAllGroupsById) {
      const groups = nodeAllGroupsById.get(n.id);
      if (groups) {
        for (const gi of groups) {
          let list = directNodesByGroup.get(gi);
          if (!list) {
            list = [];
            directNodesByGroup.set(gi, list);
          }
          list.push(n);
        }
      }
      continue;
    }
    const gi = groupForce.nodeGroupById.get(n.id);
    if (gi === undefined) continue;
    let list = directNodesByGroup.get(gi);
    if (!list) {
      list = [];
      directNodesByGroup.set(gi, list);
    }
    list.push(n);
  }

  const nodeBelongsTo = (nodeId: string, targetGroupIndex: number): boolean => {
    if (nodeAllGroupsById) {
      return nodeAllGroupsById.get(nodeId)?.has(targetGroupIndex) ?? false;
    }
    const nodeGi = groupForce.nodeGroupById.get(nodeId);
    if (nodeGi === undefined) return false;
    const chain = selfAndAncestorsByGroup.get(nodeGi);
    return chain ? chain.has(targetGroupIndex) : nodeGi === targetGroupIndex;
  };

  // Regroupe les entrées par profondeur (ordre décroissant : feuilles → racines).
  const byDepth = new Map<number, GroupForceHierarchyEntry[]>();
  const depths: number[] = [];
  for (const entry of bottomUp) {
    let list = byDepth.get(entry.depth);
    if (!list) {
      list = [];
      byDepth.set(entry.depth, list);
      depths.push(entry.depth);
    }
    list.push(entry);
  }

  const liveBubbles = new Map<number, LiveBubble>();
  const settling = cooling <= 0.25;
  let maxPush = 0;

  const computeLiveBubble = (entry: GroupForceHierarchyEntry): LiveBubble | null => {
    const childBubbles: LiveBubble[] = [];
    for (const childIdx of entry.childrenIndices) {
      const cb = liveBubbles.get(childIdx);
      if (cb) childBubbles.push(cb);
    }

    const memberIds = new Set<string>();
    const members: GraphNode[] = [];
    for (const n of directNodesByGroup.get(entry.groupIndex) ?? []) {
      if (!memberIds.has(n.id)) {
        memberIds.add(n.id);
        members.push(n);
      }
    }
    for (const cb of childBubbles) {
      for (const n of cb.members) {
        if (!memberIds.has(n.id)) {
          memberIds.add(n.id);
          members.push(n);
        }
      }
    }

    if (members.length === 0 && childBubbles.length === 0) return null;

    let cx = 0;
    let cy = 0;
    if (members.length > 0) {
      for (const n of members) {
        cx += n.x;
        cy += n.y;
      }
      cx /= members.length;
      cy /= members.length;
    } else {
      for (const cb of childBubbles) {
        cx += cb.x;
        cy += cb.y;
      }
      cx /= childBubbles.length;
      cy /= childBubbles.length;
    }

    let radius = BUBBLE_MIN_RADIUS;
    for (const n of members) {
      const d = Math.hypot(n.x - cx, n.y - cy) + DEFAULT_NODE_RADIUS + BUBBLE_PADDING;
      if (d > radius) radius = d;
    }
    for (const cb of childBubbles) {
      const d = Math.hypot(cb.x - cx, cb.y - cy) + cb.radius + BUBBLE_NESTED_PADDING;
      if (d > radius) radius = d;
    }

    const bubble: LiveBubble = { entry, x: cx, y: cy, radius, members, memberIds };
    liveBubbles.set(entry.groupIndex, bubble);
    return bubble;
  };

  const shiftSubtreeCache = (groupIndex: number, dx: number, dy: number) => {
    const b = liveBubbles.get(groupIndex);
    if (!b) return;
    b.x += dx;
    b.y += dy;
    for (const childIdx of b.entry.childrenIndices) {
      shiftSubtreeCache(childIdx, dx, dy);
    }
  };

  const bubblesShareMember = (a: LiveBubble, b: LiveBubble): boolean => {
    const [small, large] = a.memberIds.size <= b.memberIds.size ? [a.memberIds, b.memberIds] : [b.memberIds, a.memberIds];
    for (const id of small) {
      if (large.has(id)) return true;
    }
    return false;
  };

  for (const depth of depths) {
    const entries = byDepth.get(depth) ?? [];
    const levelBubbles: LiveBubble[] = [];
    for (const entry of entries) {
      const b = computeLiveBubble(entry);
      if (b) levelBubbles.push(b);
    }
    if (levelBubbles.length === 0) continue;

    // 1. Séparation des bulles disjointes de même profondeur (frères / racines).
    if (levelBubbles.length > 1) {
      const sepPasses = settling ? 2 : 1;
      for (let pass = 0; pass < sepPasses; pass++) {
        for (let i = 0; i < levelBubbles.length; i++) {
          for (let j = i + 1; j < levelBubbles.length; j++) {
            const a = levelBubbles[i];
            const b = levelBubbles[j];
            if (bubblesShareMember(a, b)) continue;
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const dist = Math.hypot(dx, dy);
            const minDist = a.radius + b.radius + BUBBLE_SIBLING_GAP;
            if (dist >= minDist) continue;

            let ux: number;
            let uy: number;
            if (dist > 1e-4) {
              ux = dx / dist;
              uy = dy / dist;
            } else {
              const adx = b.entry.anchorX - a.entry.anchorX;
              const ady = b.entry.anchorY - a.entry.anchorY;
              const adist = Math.hypot(adx, ady);
              if (adist > 1e-4) {
                ux = adx / adist;
                uy = ady / adist;
              } else {
                ux = 1;
                uy = 0;
              }
            }

            const overlap = minDist - dist;
            const halfShift = settling ? overlap * 0.52 : Math.min(14, overlap * 0.35);
            for (const n of a.members) {
              if (n.pinned) continue;
              n.x -= ux * halfShift;
              n.y -= uy * halfShift;
            }
            for (const n of b.members) {
              if (n.pinned) continue;
              n.x += ux * halfShift;
              n.y += uy * halfShift;
            }
            shiftSubtreeCache(a.entry.groupIndex, -ux * halfShift, -uy * halfShift);
            shiftSubtreeCache(b.entry.groupIndex, ux * halfShift, uy * halfShift);
            if (halfShift > maxPush) maxPush = halfShift;
          }
        }
      }
    }

    // 2. Exclusion des nœuds non-membres hors de chaque bulle de ce niveau.
    const exclPasses = settling && levelBubbles.length > 1 ? 2 : 1;
    for (let pass = 0; pass < exclPasses; pass++) {
      for (const b of levelBubbles) {
        const gi = b.entry.groupIndex;
        const minDist = b.radius + DEFAULT_NODE_RADIUS + BUBBLE_EXCLUSION_MARGIN;
        for (const n of nodes) {
          if (n.pinned) continue;
          if (nodeBelongsTo(n.id, gi)) continue;
          const dx = n.x - b.x;
          const dy = n.y - b.y;
          const dist = Math.hypot(dx, dy);
          if (dist >= minDist) continue;

          let ux: number;
          let uy: number;
          if (dist > 1e-4) {
            ux = dx / dist;
            uy = dy / dist;
          } else {
            const nodeGi = groupForce.nodeGroupById.get(n.id);
            const anchor = nodeGi !== undefined ? groupForce.anchors.get(nodeGi) : undefined;
            const adx = anchor ? anchor.x - b.x : 0;
            const ady = anchor ? anchor.y - b.y : 0;
            const adist = Math.hypot(adx, ady);
            if (adist > 1e-4) {
              ux = adx / adist;
              uy = ady / adist;
            } else {
              const fallback = deterministicUnitVector(n.id);
              ux = fallback.ux;
              uy = fallback.uy;
            }
          }

          const deficit = minDist - dist;
          const push = settling ? deficit : Math.min(deficit, Math.max(12, deficit * 0.65));
          n.x += ux * push;
          n.y += uy * push;
          const vDot = n.vx * ux + n.vy * uy;
          if (vDot < 0) {
            n.vx -= vDot * ux;
            n.vy -= vDot * uy;
          }
          if (push > maxPush) maxPush = push;
        }
      }
    }
  }

  return maxPush;
}

//////// 2. Bulles englobantes (calcul bottom-up, rendu top-down) /////////

export function computeGroupBubbles(
  nodes: readonly GraphNode[],
  groups: readonly GraphGroup[],
  groupMembership: ReadonlyMap<string, number> | ReadonlyMap<string, readonly number[]>,
  options?: {
    padding?: number;
    nestedPadding?: number;
    minRadius?: number;
    nodeRadius?: (node: GraphNode) => number;
    hierarchy?: GroupHierarchy;
  },
): GroupBubble[] {
  if (nodes.length === 0 || groups.length === 0 || groupMembership.size === 0) return [];
  const padding = options?.padding ?? BUBBLE_PADDING;
  const nestedPadding = options?.nestedPadding ?? BUBBLE_NESTED_PADDING;
  const minRadius = options?.minRadius ?? BUBBLE_MIN_RADIUS;
  const nodeRadius = options?.nodeRadius;
  const hierarchy = options?.hierarchy ?? resolveGroupHierarchy(groups);

  const groupCount = groups.length;
  const directNodes = new Map<number, GraphNode[]>();

  // Passe 1 : collecte des nœuds par groupe visible (supporte 1 groupe ou multi-groupes).
  for (const n of nodes) {
    const entry = groupMembership.get(n.id);
    if (entry === undefined) continue;
    const indices = typeof entry === 'number' ? [entry] : entry;
    for (const gi of indices) {
      if (gi < 0 || gi >= groupCount) continue;
      if (groups[gi].hidden || hierarchy.effectivelyHidden[gi]) continue;
      if (!formatGroupBubbleLabel(groups[gi].query)) continue;
      let list = directNodes.get(gi);
      if (!list) {
        list = [];
        directNodes.set(gi, list);
      }
      list.push(n);
    }
  }

  // Groupes qui ont au moins un nœud ou un descendant avec des nœuds.
  const activeGroups = new Set<number>(directNodes.keys());
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const gi of [...activeGroups]) {
      const p = hierarchy.parentByGroup[gi];
      if (
        p !== null &&
        !activeGroups.has(p) &&
        !groups[p].hidden &&
        !hierarchy.effectivelyHidden[p] &&
        formatGroupBubbleLabel(groups[p].query)
      ) {
        activeGroups.add(p);
        expanded = true;
      }
    }
  }
  if (activeGroups.size === 0) return [];

  // Ordre bottom-up : profondeur décroissante (enfants d'abord, parents ensuite).
  const bottomUpOrder = [...activeGroups].sort((a, b) => {
    const da = hierarchy.depthByGroup[a] ?? 0;
    const db = hierarchy.depthByGroup[b] ?? 0;
    return da !== db ? db - da : a - b;
  });

  const bubbleByIndex = new Map<number, GroupBubble>();
  const allNodesByGroup = new Map<number, Map<string, GraphNode>>();

  for (const gi of bottomUpOrder) {
    const g = groups[gi];
    const label = formatGroupBubbleLabel(g.query);
    if (!label) continue;

    // Enfants directs déjà calculés (bottom-up).
    const childBubbles: GroupBubble[] = [];
    for (const childIdx of hierarchy.childrenByGroup[gi] ?? []) {
      const cb = bubbleByIndex.get(childIdx);
      if (cb) childBubbles.push(cb);
    }

    // Ensemble unique de tous les nœuds couverts par ce groupe (propres + enfants).
    const memberMap = new Map<string, GraphNode>();
    for (const n of directNodes.get(gi) ?? []) memberMap.set(n.id, n);
    for (const childIdx of hierarchy.childrenByGroup[gi] ?? []) {
      const childMap = allNodesByGroup.get(childIdx);
      if (childMap) {
        for (const [id, n] of childMap) memberMap.set(id, n);
      }
    }
    allNodesByGroup.set(gi, memberMap);

    if (memberMap.size === 0 && childBubbles.length === 0) continue;

    // Centroïde sur les nœuds couverts (ou moyenne des bulles filles si aucun nœud direct).
    let cx = 0;
    let cy = 0;
    if (memberMap.size > 0) {
      for (const n of memberMap.values()) {
        cx += n.x;
        cy += n.y;
      }
      cx /= memberMap.size;
      cy /= memberMap.size;
    } else {
      for (const cb of childBubbles) {
        cx += cb.x;
        cy += cb.y;
      }
      cx /= childBubbles.length;
      cy /= childBubbles.length;
    }

    // Rayon englobant TOUS les nœuds du groupe + marge ET TOUTES les bulles
    // filles + marge d'imbrication.
    let radius = minRadius;
    for (const n of memberMap.values()) {
      const nr = nodeRadius ? nodeRadius(n) : DEFAULT_NODE_RADIUS;
      const d = Math.hypot(n.x - cx, n.y - cy) + nr + padding;
      if (d > radius) radius = d;
    }
    for (const cb of childBubbles) {
      const d = Math.hypot(cb.x - cx, cb.y - cy) + cb.radius + nestedPadding;
      if (d > radius) radius = d;
    }

    const parentIdx = hierarchy.parentByGroup[gi];
    const parentGroupId = parentIdx !== null && activeGroups.has(parentIdx) ? groups[parentIdx].id : undefined;

    bubbleByIndex.set(gi, {
      groupIndex: gi,
      groupId: g.id,
      x: cx,
      y: cy,
      radius,
      count: memberMap.size,
      color: g.color,
      label,
      depth: hierarchy.depthByGroup[gi] ?? 0,
      ...(parentGroupId ? { parentGroupId } : {}),
    });
  }

  // Renvoi top-down : grande bulle parente en fond (depth 0), sous-bulles par-dessus (depth 1, 2…).
  return [...bubbleByIndex.values()].sort((a, b) => (a.depth !== b.depth ? a.depth - b.depth : a.groupIndex - b.groupIndex));
}

//////// 3. Projection écran, étiquettes sans chevauchement et Canvas 2D //

type LabelRect = { left: number; right: number; top: number; bottom: number };

function rectsOverlap(a: LabelRect, b: LabelRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

// Calcule des positions (labelX, labelY) sans chevauchement pour des bulles
// triées top-down (les bulles parentes gardent leur titre au sommet, les
// sous-bulles glissent proprement à l'intérieur de leur bord supérieur si
// nécessaire).
export function resolveBubbleLabelPositions(
  bubbles: readonly { sx: number; sy: number; sr: number; label: string; fontSize: number; depth?: number }[],
): { labelX: number; labelY: number }[] {
  const placed: LabelRect[] = [];
  const padX = 6;
  const padY = 2;

  return bubbles.map((b) => {
    const labelX = b.sx;
    let labelY = b.sy - b.sr - 6;
    if (!b.label) return { labelX, labelY };

    const halfW = (b.label.length * b.fontSize * 0.58) / 2 + padX;
    const h = b.fontSize + padY * 2;
    const makeRect = (y: number): LabelRect => ({
      left: labelX - halfW,
      right: labelX + halfW,
      top: y - h,
      bottom: y,
    });

    const collides = (r: LabelRect) => placed.some((p) => rectsOverlap(r, p));

    // 1. Position par défaut : juste au-dessus du bord supérieur de la bulle.
    if (collides(makeRect(labelY))) {
      // 2. Repli : juste à l'intérieur du bord supérieur de la bulle (très lisible pour les sous-bulles).
      const insideTop = b.sy - b.sr + b.fontSize + 6;
      if (!collides(makeRect(insideTop))) {
        labelY = insideTop;
      } else {
        // 3. Décalage progressif vers le bas à l'intérieur, ou vers le haut pour une racine.
        const step = h + 3;
        const dir = (b.depth ?? 0) > 0 ? 1 : -1;
        let candidate = dir > 0 ? insideTop + step : labelY - step;
        for (let attempt = 0; attempt < 8; attempt++) {
          if (!collides(makeRect(candidate))) break;
          candidate += dir * step;
        }
        labelY = candidate;
      }
    }

    placed.push(makeRect(labelY));
    return { labelX, labelY };
  });
}

export function projectGroupBubbles(
  bubbles: readonly GroupBubble[],
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
  scale: number,
  zoom: number,
): ScreenGroupBubble[] {
  if (bubbles.length === 0) return [];
  const baseFont = Math.round(Math.max(11, Math.min(15, 11 + Math.log2(Math.max(0.5, zoom) + 0.5) * 1.6)));
  const raw = bubbles.map((b) => ({
    groupIndex: b.groupIndex,
    groupId: b.groupId,
    sx: toScreenX(b.x),
    sy: toScreenY(b.y),
    sr: Math.max(16, b.radius * scale),
    color: b.color,
    label: b.label,
    count: b.count,
    fontSize: Math.max(10, baseFont - Math.min(2, b.depth)),
    depth: b.depth,
    ...(b.parentGroupId ? { parentGroupId: b.parentGroupId } : {}),
  }));
  const labelPositions = resolveBubbleLabelPositions(raw);
  return raw.map((b, i) => ({
    ...b,
    labelX: labelPositions[i].labelX,
    labelY: labelPositions[i].labelY,
  }));
}

export function bubbleInRect(b: Pick<ScreenGroupBubble, 'sx' | 'sy' | 'sr'>, r: ScreenRect): boolean {
  return b.sx + b.sr >= r.minX && b.sx - b.sr <= r.maxX && b.sy + b.sr >= r.minY && b.sy - b.sr - 24 <= r.maxY;
}

export function drawGroupBubbles(
  ctx: BubbleCanvasContext,
  bubbles: readonly ScreenGroupBubble[],
  rect: ScreenRect | null,
): number {
  let drawn = 0;
  for (const b of bubbles) {
    if (rect && !bubbleInRect(b, rect)) continue;
    ctx.beginPath();
    ctx.arc(b.sx, b.sy, b.sr, 0, Math.PI * 2);
    ctx.fillStyle = b.color;
    ctx.globalAlpha = bubbleFillOpacity(b.depth);
    ctx.fill();
    ctx.strokeStyle = b.color;
    ctx.lineWidth = BUBBLE_STROKE_WIDTH;
    ctx.globalAlpha = bubbleStrokeOpacity(b.depth);
    ctx.stroke();

    if (b.label) {
      ctx.fillStyle = b.color;
      ctx.globalAlpha = BUBBLE_LABEL_OPACITY;
      ctx.font = `600 ${b.fontSize}px system-ui, -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(b.label, b.labelX, b.labelY);
    }
    drawn += 1;
  }
  ctx.globalAlpha = 1;
  return drawn;
}

// Signature déterministe de l'affectation des groupes visibles et de leur
// hiérarchie : permet de ne réchauffer la simulation que si la composition,
// la visibilité ou l'imbrication des groupes change (pas quand on change
// simplement la couleur ou la forme).
export function groupAssignmentSignature(
  groups: readonly GraphGroup[],
  groupIndexByPath: ReadonlyMap<string, number>,
  hierarchy?: GroupHierarchy,
): string {
  const parts: string[] = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (g.hidden || hierarchy?.effectivelyHidden[i]) continue;
    const q = g.query.trim();
    if (!q) continue;
    const p = hierarchy ? hierarchy.parentByGroup[i] : g.parentId ?? null;
    parts.push(`${i}:${g.id}:${q}:${p ?? ''}`);
  }
  if (parts.length === 0) return '';
  let assigned = 0;
  let hash = 2166136261;
  for (const [path, gi] of groupIndexByPath) {
    const g = groups[gi];
    if (!g || g.hidden || hierarchy?.effectivelyHidden[gi]) continue;
    assigned += 1;
    for (let k = 0; k < path.length; k++) {
      hash = Math.imul(hash ^ path.charCodeAt(k), 16777619);
    }
    hash = Math.imul(hash ^ (gi + 1), 16777619);
  }
  return `${parts.join('|')}#${assigned}#${hash >>> 0}`;
}
