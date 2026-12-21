// ✒️ 123ECRITURE — lib/graph/groupBubbles.ts — bulles spatiales de groupes (« hémisphères ») de la vue graphique
//////////////////////////////////////////////////////////////////////////////
//
// Transforme les groupes de la vue graphique en zones visuelles distinctes
// (façon neurones regroupés dans des hémisphères) :
//   • Chaque groupe actif et visible reçoit un point d'ancrage bien espacé
//     autour de l'origine (computeGroupAnchors), dimensionné selon le nombre
//     de nœuds pour éviter tout chevauchement entre bulles.
//   • La simulation de forces applique une attraction douce en O(N) vers
//     l'ancre de son groupe (applyGroupAttraction / GroupForceConfig) tout en
//     conservant la répulsion locale et les ressorts des liens.
//   • À chaque rendu, les bulles englobantes (centroïde + rayon englobant
//     tous les nœuds du groupe + marge) sont calculées en O(N) dans le même
//     repère monde que les nœuds (computeGroupBubbles), projetées à l'écran
//     (projectGroupBubbles) et dessinées derrière les liens et les nœuds.
//   • Les groupes masqués (`hidden: true`) sont ignorés pour les ancres et
//     les bulles ; leurs nœuds et liens incidents sont filtrés côté vue.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN/DOM), compatible Desktop, Web et
//     Mobile ; testé dans groupBubbles.test.ts.
//   • Complexité strictement O(N) par tick et par rendu — aucun gel.
//   • Sans groupe actif (ou tous masqués), aucun effet sur la simulation ni
//     aucun dessin supplémentaire.
//
//////////////////////////////////////////////////////////////////////////////

import type { GraphGroup } from './graphGroups';
import type { GraphNode } from './graphModel';
import type { ScreenRect } from './graphRender';

export type GroupAnchor = {
  groupIndex: number;
  groupId: string;
  x: number;
  y: number;
  radius: number;
  count: number;
  color: string;
  label: string;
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
};

export type GroupForceConfig = {
  // Nœud → rang du premier groupe gagnant (seulement pour les groupes visibles actifs).
  nodeGroupById: ReadonlyMap<string, number>;
  // Rang du groupe → point d'ancrage dans le repère monde.
  anchors: ReadonlyMap<number, { x: number; y: number }>;
  // Force d'attraction douce vers l'ancre (défaut : DEFAULT_GROUP_ATTRACTION).
  strength?: number;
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
export const BUBBLE_MIN_RADIUS = 36;
export const DEFAULT_ANCHOR_GAP = 90;

// Rayon estimé (unités monde) d'un hémisphère contenant `count` nœuds.
export function estimateGroupRadius(count: number): number {
  const n = Math.max(1, count);
  return Math.max(55, 38 + Math.sqrt(n) * 26);
}

// Étiquette affichée en haut d'une bulle (requête nettoyée).
export function formatGroupBubbleLabel(query: string): string {
  return query.trim();
}

//////// 1. Ancres d'hémisphères (placement sans chevauchement) ////////////

export function computeGroupAnchors(
  groups: readonly GraphGroup[],
  counts: readonly number[],
  options?: { gap?: number; minRingRadius?: number },
): GroupAnchor[] {
  const gap = options?.gap ?? DEFAULT_ANCHOR_GAP;
  const minRingRadius = options?.minRingRadius ?? 0;

  const active: { groupIndex: number; group: GraphGroup; count: number; radius: number; label: string }[] = [];
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    const count = counts[i] ?? 0;
    const label = formatGroupBubbleLabel(group.query);
    if (group.hidden || count <= 0 || !label) continue;
    active.push({ groupIndex: i, group, count, radius: estimateGroupRadius(count), label });
  }

  const m = active.length;
  if (m === 0) return [];

  if (m === 1) {
    const a = active[0];
    return [
      {
        groupIndex: a.groupIndex,
        groupId: a.group.id,
        x: 0,
        y: 0,
        radius: a.radius,
        count: a.count,
        color: a.group.color,
        label: a.label,
      },
    ];
  }

  if (m === 2) {
    const [left, right] = active;
    const dist = Math.max(minRingRadius * 2, left.radius + right.radius + gap);
    const half = dist / 2;
    return [
      {
        groupIndex: left.groupIndex,
        groupId: left.group.id,
        x: -half,
        y: 0,
        radius: left.radius,
        count: left.count,
        color: left.group.color,
        label: left.label,
      },
      {
        groupIndex: right.groupIndex,
        groupId: right.group.id,
        x: half,
        y: 0,
        radius: right.radius,
        count: right.count,
        color: right.group.color,
        label: right.label,
      },
    ];
  }

  // M >= 3 : répartition régulière sur un anneau autour de (0, 0).
  // Pour toute paire (i, j) sur le cercle, la corde vaut 2·R·sin(π·d/M).
  // On garantit qu'aucune paire (même non adjacente, si les tailles varient)
  // ne peut se chevaucher.
  let ringRadius = minRingRadius;
  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) {
      const step = Math.min(j - i, m - (j - i));
      const sinHalf = Math.sin((Math.PI * step) / m);
      if (sinHalf <= 0) continue;
      const needed = (active[i].radius + active[j].radius + gap) / (2 * sinHalf);
      if (needed > ringRadius) ringRadius = needed;
    }
  }

  return active.map((a, idx) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * idx) / m;
    return {
      groupIndex: a.groupIndex,
      groupId: a.group.id,
      x: Math.cos(angle) * ringRadius,
      y: Math.sin(angle) * ringRadius,
      radius: a.radius,
      count: a.count,
      color: a.group.color,
      label: a.label,
    };
  });
}

export function buildGroupForceConfig(
  groups: readonly GraphGroup[],
  counts: readonly number[],
  groupIndexByPath: ReadonlyMap<string, number>,
  strength = DEFAULT_GROUP_ATTRACTION,
): GroupForceConfig | null {
  const anchorList = computeGroupAnchors(groups, counts);
  if (anchorList.length === 0) return null;
  const anchors = new Map<number, { x: number; y: number }>();
  for (const a of anchorList) anchors.set(a.groupIndex, { x: a.x, y: a.y });
  const nodeGroupById = new Map<string, number>();
  for (const [relPath, groupIndex] of groupIndexByPath) {
    if (anchors.has(groupIndex)) nodeGroupById.set(relPath, groupIndex);
  }
  if (nodeGroupById.size === 0) return null;
  return { nodeGroupById, anchors, strength };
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

//////// 2. Bulles englobantes (calcul O(N) en coordonnées monde) //////////

export function computeGroupBubbles(
  nodes: readonly GraphNode[],
  groups: readonly GraphGroup[],
  groupIndexByPath: ReadonlyMap<string, number>,
  options?: { padding?: number; minRadius?: number; nodeRadius?: (node: GraphNode) => number },
): GroupBubble[] {
  if (nodes.length === 0 || groups.length === 0 || groupIndexByPath.size === 0) return [];
  const padding = options?.padding ?? BUBBLE_PADDING;
  const minRadius = options?.minRadius ?? BUBBLE_MIN_RADIUS;
  const nodeRadius = options?.nodeRadius;

  const groupCount = groups.length;
  const sumX = new Float64Array(groupCount);
  const sumY = new Float64Array(groupCount);
  const counts = new Int32Array(groupCount);

  // Passe 1 : centroïde par groupe visible.
  for (const n of nodes) {
    const gi = groupIndexByPath.get(n.id);
    if (gi === undefined || gi < 0 || gi >= groupCount) continue;
    if (groups[gi].hidden) continue;
    sumX[gi] += n.x;
    sumY[gi] += n.y;
    counts[gi] += 1;
  }

  const cx = new Float64Array(groupCount);
  const cy = new Float64Array(groupCount);
  let activeGroups = 0;
  for (let i = 0; i < groupCount; i++) {
    if (counts[i] > 0) {
      cx[i] = sumX[i] / counts[i];
      cy[i] = sumY[i] / counts[i];
      activeGroups += 1;
    }
  }
  if (activeGroups === 0) return [];

  // Passe 2 : rayon englobant tous les nœuds du groupe + marge.
  const maxDist = new Float64Array(groupCount);
  for (const n of nodes) {
    const gi = groupIndexByPath.get(n.id);
    if (gi === undefined || gi < 0 || gi >= groupCount || counts[gi] === 0) continue;
    const nr = nodeRadius ? nodeRadius(n) : 6;
    const d = Math.hypot(n.x - cx[gi], n.y - cy[gi]) + nr;
    if (d > maxDist[gi]) maxDist[gi] = d;
  }

  const bubbles: GroupBubble[] = [];
  for (let i = 0; i < groupCount; i++) {
    if (counts[i] === 0) continue;
    const g = groups[i];
    const label = formatGroupBubbleLabel(g.query);
    if (g.hidden || !label) continue;
    bubbles.push({
      groupIndex: i,
      groupId: g.id,
      x: cx[i],
      y: cy[i],
      radius: Math.max(minRadius, maxDist[i] + padding),
      count: counts[i],
      color: g.color,
      label,
    });
  }
  return bubbles;
}

//////// 3. Projection écran, culling et dessin Canvas 2D //////////////////

export function projectGroupBubbles(
  bubbles: readonly GroupBubble[],
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
  scale: number,
  zoom: number,
): ScreenGroupBubble[] {
  if (bubbles.length === 0) return [];
  const fontSize = Math.round(Math.max(11, Math.min(15, 11 + Math.log2(Math.max(0.5, zoom) + 0.5) * 1.6)));
  return bubbles.map((b) => ({
    groupIndex: b.groupIndex,
    groupId: b.groupId,
    sx: toScreenX(b.x),
    sy: toScreenY(b.y),
    sr: Math.max(16, b.radius * scale),
    color: b.color,
    label: b.label,
    count: b.count,
    fontSize,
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
    ctx.globalAlpha = BUBBLE_FILL_OPACITY;
    ctx.fill();
    ctx.strokeStyle = b.color;
    ctx.lineWidth = BUBBLE_STROKE_WIDTH;
    ctx.globalAlpha = BUBBLE_STROKE_OPACITY;
    ctx.stroke();

    if (b.label) {
      ctx.fillStyle = b.color;
      ctx.globalAlpha = BUBBLE_LABEL_OPACITY;
      ctx.font = `600 ${b.fontSize}px system-ui, -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(b.label, b.sx, b.sy - b.sr - 6);
    }
    drawn += 1;
  }
  ctx.globalAlpha = 1;
  return drawn;
}

// Signature déterministe de l'affectation des groupes visibles : permet de
// ne réchauffer la simulation que si la composition ou la visibilité des
// groupes change (pas quand on change simplement la couleur ou la forme).
export function groupAssignmentSignature(
  groups: readonly GraphGroup[],
  groupIndexByPath: ReadonlyMap<string, number>,
): string {
  const parts: string[] = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (g.hidden) continue;
    const q = g.query.trim();
    if (!q) continue;
    parts.push(`${i}:${g.id}:${q}`);
  }
  if (parts.length === 0) return '';
  let assigned = 0;
  let hash = 2166136261;
  for (const [path, gi] of groupIndexByPath) {
    const g = groups[gi];
    if (!g || g.hidden) continue;
    assigned += 1;
    for (let k = 0; k < path.length; k++) {
      hash = Math.imul(hash ^ path.charCodeAt(k), 16777619);
    }
    hash = Math.imul(hash ^ (gi + 1), 16777619);
  }
  return `${parts.join('|')}#${assigned}#${hash >>> 0}`;
}
