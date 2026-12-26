// ✒️ 123ECRITURE — lib/maps/mapPlan.ts — plans dessinés soi-même (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Un PLAN est une carte sans image : un fond neutre de taille LOGIQUE
// (unités, 1000 × 1000 par défaut), une grille facultative et l'aimantation
// à la grille. Logique reprise de l'Atlas (catelyn2332-design/map-interactive,
// lib/map/geometry.ts : SNAP, snapToPoints, axisAlign).
//
// Rétrocompatibilité de .123ecriture/maps.json : un plan reste une carte
// ordinaire avec un champ FACULTATIF « plan » ; son champ « image » vaut
// « plan:<id> » (jamais vide), si bien qu'une ancienne version de l'app
// garde la carte (elle affiche seulement « image introuvable ») au lieu
// de la supprimer en réécrivant le fichier.
//
// Coordonnées : comme les épingles, tout est rangé en RELATIF (0..1) ; les
// calculs d'aimantation se font en unités du plan (relatif × taille).
//
//////////////////////////////////////////////////////////////////////////////

import type { Pt } from './mapShapes';

const isObjP = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export type MapPlan = { width: number; height: number; grid?: number; showGrid?: boolean; snap?: boolean; background?: string };

export const PLAN_IMAGE_PREFIX = 'plan:';
export const DEFAULT_PLAN_SIZE = 1000;
export const DEFAULT_GRID = 25;
export const DEFAULT_PLAN_BG = '#f4f1ea';
export const PLAN_SIZES: { id: string; label: string; width: number; height: number }[] = [
  { id: 'carre', label: 'Carré 1000 × 1000', width: 1000, height: 1000 },
  { id: 'large', label: 'Large 1600 × 1000', width: 1600, height: 1000 },
  { id: 'haut', label: 'Haut 1000 × 1600', width: 1000, height: 1600 },
  { id: 'grand', label: 'Grand 2000 × 2000', width: 2000, height: 2000 },
];
export const GRID_STEPS = [10, 25, 50, 100];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const HEX = /^#[0-9a-f]{6}$/i;

export function planImageOf(mapId: string): string {
  return PLAN_IMAGE_PREFIX + mapId;
}

export function isPlanImage(image: string | undefined | null): boolean {
  return typeof image === 'string' && image.startsWith(PLAN_IMAGE_PREFIX);
}

// Lecture tolérante : taille bornée (50..20000), grille 2..500, booléens,
// fond #hex ; une valeur invalide est retirée (valeur par défaut).
export function normalizePlan(v: unknown): MapPlan | null {
  if (!isObj(v)) return null;
  const w = Number(v.width);
  const h = Number(v.height);
  const size = (n: number) => (Number.isFinite(n) && n >= 50 && n <= 20000 ? Math.round(n) : DEFAULT_PLAN_SIZE);
  const out: Record<string, unknown> = { ...v, width: size(w), height: size(h) };
  if (!(typeof v.grid === 'number' && v.grid >= 2 && v.grid <= 500)) delete out.grid;
  for (const k of ['showGrid', 'snap'] as const) if (typeof v[k] !== 'boolean') delete out[k];
  if (!(typeof v.background === 'string' && HEX.test(v.background))) delete out.background;
  else out.background = (v.background as string).toLowerCase();
  return out as MapPlan;
}

export const gridOf = (p: MapPlan) => p.grid ?? DEFAULT_GRID;
export const gridShown = (p: MapPlan) => p.showGrid !== false;
// Aimantation à la grille : toujours active depuis le 26/12/2026 (le bouton
// « 🧲 Aimant » a été retiré). Une ancienne valeur enregistrée
// « snap: false » est conservée dans le fichier mais ignorée, pour qu'aucune
// carte ne reste sans aimantation à la grille faute de bouton pour la réactiver.
export const snapOn = (_p: MapPlan) => true;

//////// Aimantation ///////////////////////////////////////////////////////////

export function snapValue(v: number, step: number): number {
  return step > 0 ? Math.round(v / step) * step : v;
}

// Point en unités → point aimanté à la grille.
export function snapToGrid(p: Pt, step: number): Pt {
  return [snapValue(p[0], step), snapValue(p[1], step)];
}

// Point RELATIF (0..1) d'un plan → point relatif aimanté (si activé).
export function snapRelative(plan: MapPlan | null | undefined, rx: number, ry: number): [number, number] {
  if (!plan || !snapOn(plan)) return [rx, ry];
  const g = gridOf(plan);
  const x = Math.min(plan.width, Math.max(0, snapValue(rx * plan.width, g)));
  const y = Math.min(plan.height, Math.max(0, snapValue(ry * plan.height, g)));
  return [x / plan.width, y / plan.height];
}

// Lignes de grille visibles (unités) : la grille fine disparaît quand ses
// cases font moins de minPx pixels à l'écran (lisibilité et fluidité) ;
// une ligne sur 4 est « majeure ».
export function gridLines(plan: MapPlan, scale: number, minPx = 6): { step: number; major: number } | null {
  const g = gridOf(plan);
  let step = g;
  while (step * scale < minPx && step < Math.max(plan.width, plan.height)) step *= 4;
  if (step >= Math.max(plan.width, plan.height)) return null;
  return { step, major: step * 4 };
}

//////// Pièces : aimantation aux sommets voisins, centre visuel, liens ///////

// Portée (unités du plan) de l'aimantation ENTRE pièces : comportement
// naturel, toujours actif, indépendant de l'aimantation à la grille
// (plan.snap). Avant le 26/12/2026 : max(8, grille × 0,5) = 12,5 pour une
// grille de 25 ; désormais max(16, grille × 0,8) = 20 (un peu moins d'une case).
export function roomSnapThreshold(grid: number): number {
  return Math.max(16, grid * 0.8);
}

// Aimante un point (unités) au sommet voisin le plus proche (murs qui se
// touchent, cf. Atlas snapToPoints), sinon à la grille (si step > 0).
export function snapPoint(p: Pt, vertices: readonly Pt[], thresh: number, step: number): Pt {
  let best: Pt | null = null;
  let d0 = thresh;
  for (const q of vertices) {
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d <= d0) {
      d0 = d;
      best = q;
    }
  }
  if (best) return [best[0], best[1]];
  return step > 0 ? snapToGrid(p, step) : p;
}

export type RoomShape = 'rect' | 'l' | 't' | 'u' | 'circle' | 'hex' | 'oct' | 'triangle' | 'polygon';
export const ROOM_SHAPES: { id: RoomShape; label: string; icon: string; drag: boolean }[] = [
  { id: 'rect', label: 'Rectangle', icon: '▭', drag: true },
  { id: 'l', label: 'En L', icon: '┗', drag: true },
  { id: 't', label: 'En T', icon: '┳', drag: true },
  { id: 'u', label: 'En U', icon: '⊔', drag: true },
  { id: 'circle', label: 'Ronde', icon: '◯', drag: true },
  { id: 'hex', label: 'Hexagone', icon: '⬡', drag: true },
  { id: 'oct', label: 'Octogone', icon: '⬣', drag: true },
  { id: 'triangle', label: 'Triangle', icon: '△', drag: true },
  { id: 'polygon', label: 'Polygone', icon: '✎', drag: false },
];

// Rectangle (4 sommets, sens horaire à l'écran) à partir de deux coins.
export function rectFromCorners(a: Pt, b: Pt): Pt[] {
  const x0 = Math.min(a[0], b[0]);
  const x1 = Math.max(a[0], b[0]);
  const y0 = Math.min(a[1], b[1]);
  const y1 = Math.max(a[1], b[1]);
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

// Forme de pièce (polygone fermé, sens horaire à l'écran) inscrite dans
// le rectangle défini par deux coins. Compatible avec déplacement,
// redimensionnement, édition des sommets et ouvertures.
export function roomShapeFromCorners(a: Pt, b: Pt, shape: Exclude<RoomShape, 'polygon'> = 'rect'): Pt[] {
  const x0 = Math.min(a[0], b[0]);
  const x1 = Math.max(a[0], b[0]);
  const y0 = Math.min(a[1], b[1]);
  const y1 = Math.max(a[1], b[1]);
  const w = x1 - x0;
  const h = y1 - y0;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  switch (shape) {
    case 'rect':
      return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    case 'l':
      return [[x0, y0], [cx, y0], [cx, cy], [x1, cy], [x1, y1], [x0, y1]];
    case 't': {
      const xL = x0 + w * 0.3;
      const xR = x0 + w * 0.7;
      const yM = y0 + h * 0.45;
      return [[x0, y0], [x1, y0], [x1, yM], [xR, yM], [xR, y1], [xL, y1], [xL, yM], [x0, yM]];
    }
    case 'u': {
      const xL = x0 + w * 0.3;
      const xR = x0 + w * 0.7;
      const yM = y0 + h * 0.6;
      return [[x0, y0], [xL, y0], [xL, yM], [xR, yM], [xR, y0], [x1, y0], [x1, y1], [x0, y1]];
    }
    case 'circle': {
      const N = 24;
      const rx = w / 2;
      const ry = h / 2;
      const pts: Pt[] = [];
      for (let i = 0; i < N; i++) {
        const ang = -Math.PI / 2 + (i * 2 * Math.PI) / N;
        pts.push([cx + rx * Math.cos(ang), cy + ry * Math.sin(ang)]);
      }
      return pts;
    }
    case 'hex':
      return [[x0 + w * 0.25, y0], [x0 + w * 0.75, y0], [x1, cy], [x0 + w * 0.75, y1], [x0 + w * 0.25, y1], [x0, cy]];
    case 'oct': {
      const k = 1 / (2 + Math.SQRT2);
      return [
        [x0 + w * k, y0], [x1 - w * k, y0],
        [x1, y0 + h * k], [x1, y1 - h * k],
        [x1 - w * k, y1], [x0 + w * k, y1],
        [x0, y1 - h * k], [x0, y0 + h * k],
      ];
    }
    case 'triangle':
      return [[cx, y0], [x1, y1], [x0, y1]];
  }
}

function inside(x: number, y: number, pts: readonly Pt[]): boolean {
  let r = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-12) + xi) r = !r;
  }
  return r;
}
function edgeDist(x: number, y: number, pts: readonly Pt[]): number {
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[j];
    const b = pts[i];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy)));
  }
  return best;
}

// Centre VISUEL d'une pièce (pôle d'inaccessibilité approché : le point
// intérieur le plus éloigné des murs) et rayon du plus grand cercle
// inscrit. Pour une pièce en L, le centroïde peut tomber hors de la pièce ;
// ce point-là reste toujours dedans. Recherche en grille raffinée (O(n·k²)).
export function visualCenter(pts: readonly Pt[]): { x: number; y: number; r: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  let best = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, r: -1 };
  if (inside(best.x, best.y, pts)) best.r = edgeDist(best.x, best.y, pts);
  let cx = best.x, cy = best.y, hw = (x1 - x0) / 2, hh = (y1 - y0) / 2;
  const K = 8;
  for (let pass = 0; pass < 5; pass++) {
    for (let i = 0; i <= K; i++)
      for (let j = 0; j <= K; j++) {
        const x = cx - hw + (2 * hw * i) / K;
        const y = cy - hh + (2 * hh * j) / K;
        if (!inside(x, y, pts)) continue;
        const d = edgeDist(x, y, pts);
        if (d > best.r) best = { x, y, r: d };
      }
    cx = best.x; cy = best.y; hw /= 3; hh /= 3;
  }
  if (best.r < 0) best.r = 0;
  return best;
}

// Taille de police (unités) pour que le nom tienne dans la pièce.
export function roomFontSize(text: string, r: number, width: number): number {
  const byWidth = (width * 0.85) / Math.max(1, text.length * 0.58);
  return Math.max(4, Math.min(r * 0.9, byWidth, 48));
}

// Nom de pièce « [[Note]] » ou « [[Note|Alias]] » : texte affiché sans
// crochets et cible du lien (null si le nom n'est pas un lien).
export function parseRoomName(name: string | undefined): { label: string; target: string | null } {
  const t = (name ?? '').trim();
  const m = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/.exec(t);
  if (!m) return { label: t, target: null };
  const target = m[1].trim();
  const alias = m[2]?.trim();
  return { label: alias || target.split('/').pop()!.replace(/#.*$/, ''), target };
}

// Déplace un polygone (unités) en l'aimantant : le décalage est corrigé
// pour qu'un de ses sommets tombe sur un sommet voisin, sinon sur la grille.
export function snapMove(pts: readonly Pt[], dx: number, dy: number, others: readonly Pt[], thresh: number, step: number): Pt[] {
  let bx = dx, by = dy, bestD = thresh;
  let hit = false;
  for (const p of pts) {
    const q: Pt = [p[0] + dx, p[1] + dy];
    for (const o of others) {
      const d = Math.hypot(q[0] - o[0], q[1] - o[1]);
      if (d <= bestD) { bestD = d; bx = dx + o[0] - q[0]; by = dy + o[1] - q[1]; hit = true; }
    }
  }
  if (!hit && step > 0 && pts.length) {
    const s = snapToGrid([pts[0][0] + dx, pts[0][1] + dy], step);
    bx = s[0] - pts[0][0]; by = s[1] - pts[0][1];
  }
  return pts.map(([x, y]) => [x + bx, y + by] as Pt);
}

type Box = { x0: number; y0: number; x1: number; y1: number };
function ptsBox(pts: readonly Pt[]): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
}
function boxOverlapArea(a: Box, b: Box): number {
  const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  if (ox <= 0) return 0;
  const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return oy > 0 ? ox * oy : 0;
}

// Aimante naturellement une pièce fraîchement tracée (unités du plan) aux
// pièces voisines du même étage : collage bord-à-bord (X et Y indépendants)
// et alignement des arêtes parallèles proches, sans créer de recouvrement.
export function snapRoomToNeighbors(
  pts: readonly Pt[],
  neighbors: readonly (readonly Pt[])[],
  thresh: number,
  bounds?: { width: number; height: number },
): Pt[] {
  if (!pts.length || !neighbors.length || thresh <= 0) return pts.map(([x, y]) => [x, y] as Pt);
  const b = ptsBox(pts);
  const nBoxes = neighbors.filter((n) => n.length >= 3).map(ptsBox);
  if (!nBoxes.length) return pts.map(([x, y]) => [x, y] as Pt);

  type Cand = { delta: number; butt: boolean };
  const xMap = new Map<number, boolean>();
  const yMap = new Map<number, boolean>();
  const addCand = (m: Map<number, boolean>, delta: number, butt: boolean) => {
    if (Math.abs(delta) > thresh) return;
    const key = Math.round(delta * 1000) / 1000;
    const prev = m.get(key);
    if (prev === undefined || (butt && !prev)) m.set(key, butt);
  };

  for (const nb of nBoxes) {
    const yNear = b.y0 <= nb.y1 + thresh && b.y1 >= nb.y0 - thresh;
    const xNear = b.x0 <= nb.x1 + thresh && b.x1 >= nb.x0 - thresh;
    if (yNear) {
      // Collage bord-à-bord horizontal (gauche ↔ droite)
      addCand(xMap, nb.x1 - b.x0, true);
      addCand(xMap, nb.x0 - b.x1, true);
      // Alignement d'arêtes verticales parallèles (quand proche en Y)
      addCand(xMap, nb.x0 - b.x0, false);
      addCand(xMap, nb.x1 - b.x1, false);
    }
    if (xNear) {
      // Collage bord-à-bord vertical (haut ↔ bas)
      addCand(yMap, nb.y1 - b.y0, true);
      addCand(yMap, nb.y0 - b.y1, true);
      // Alignement d'arêtes horizontales parallèles (quand proche en X)
      addCand(yMap, nb.y0 - b.y0, false);
      addCand(yMap, nb.y1 - b.y1, false);
    }
  }

  const toOpts = (m: Map<number, boolean>): (Cand & { snapped: boolean })[] => {
    const out: (Cand & { snapped: boolean })[] = [...m.entries()].map(([delta, butt]) => ({ delta, butt, snapped: true }));
    if (!m.has(0)) out.unshift({ delta: 0, butt: false, snapped: false });
    return out;
  };
  const xOpts = toOpts(xMap);
  const yOpts = toOpts(yMap);

  const overlapAt = (dx: number, dy: number) => {
    const moved: Box = { x0: b.x0 + dx, y0: b.y0 + dy, x1: b.x1 + dx, y1: b.y1 + dy };
    let area = 0;
    for (const nb of nBoxes) area += boxOverlapArea(moved, nb);
    return area;
  };
  const inBounds = (dx: number, dy: number) =>
    !bounds || (b.x0 + dx >= -1e-6 && b.y0 + dy >= -1e-6 && b.x1 + dx <= bounds.width + 1e-6 && b.y1 + dy <= bounds.height + 1e-6);

  const baseOverlap = overlapAt(0, 0);
  let bestDx = 0;
  let bestDy = 0;
  let bestOverlap = baseOverlap;
  let bestScore = -1;
  let bestDist = Infinity;

  for (const xc of xOpts) {
    for (const yc of yOpts) {
      const dx = xc.delta;
      const dy = yc.delta;
      if (!inBounds(dx, dy)) continue;
      const ov = overlapAt(dx, dy);
      if (ov > baseOverlap + 1e-6) continue;
      // Score : collage bord-à-bord (3 pts) prioritaire sur l'alignement (1 pt).
      const score = (xc.snapped ? (xc.butt ? 3 : 1) : 0) + (yc.snapped ? (yc.butt ? 3 : 1) : 0);
      const dist = Math.abs(dx) + Math.abs(dy);
      const better =
        ov < bestOverlap - 1e-6 ||
        (Math.abs(ov - bestOverlap) <= 1e-6 &&
          (score > bestScore || (score === bestScore && dist < bestDist - 1e-6)));
      if (better) {
        bestDx = dx;
        bestDy = dy;
        bestOverlap = ov;
        bestScore = score;
        bestDist = dist;
      }
    }
  }

  if (bestDx === 0 && bestDy === 0) return pts.map(([x, y]) => [x, y] as Pt);
  return pts.map(([x, y]) => [x + bestDx, y + bestDy] as Pt);
}

//////// Ouvertures et portes (rattachées à un mur) ////////////////////////////
//
// Une ouverture appartient à un MUR : la pièce (room), l'index du côté
// (edge : du sommet edge au sommet edge+1) et la position de son centre le
// long du côté (t, 0..1). Sa largeur est en unités. Elle suit donc le mur
// quand la pièce bouge, est redimensionnée ou que ses sommets changent.
// (L'Atlas pose des portes libres aimantées au mur : snap.ts, poseOnWall ;
// ici le rattachement est stocké pour ne jamais décrocher.)

export type OpeningType = 'door' | 'opening' | 'window';
export type MapOpening = { id: string; room: string; edge: number; t: number; width: number; type: OpeningType; flip?: boolean; hinge?: 'left' | 'right'; updatedAt?: string };
export const OPENING_TYPES: { id: OpeningType; label: string; icon: string; width: number }[] = [
  { id: 'door', label: 'Porte', icon: '🚪', width: 80 },
  { id: 'opening', label: 'Ouverture', icon: '▯', width: 100 },
  { id: 'window', label: 'Fenêtre', icon: '🪟', width: 90 },
];

export function normalizeOpening(v: unknown): MapOpening | null {
  if (!isObjP(v) || typeof v.id !== 'string' || !v.id || typeof v.room !== 'string' || !v.room) return null;
  const edge = Number(v.edge);
  const t = Number(v.t);
  const width = Number(v.width);
  if (!Number.isInteger(edge) || edge < 0 || !Number.isFinite(t) || !Number.isFinite(width) || width <= 0) return null;
  const type = OPENING_TYPES.some((o) => o.id === v.type) ? (v.type as OpeningType) : 'door';
  const out: Record<string, unknown> = { ...v, edge, t: Math.min(1, Math.max(0, t)), width: Math.min(2000, width), type };
  if (typeof v.flip !== 'boolean') delete out.flip;
  if (v.hinge !== 'left' && v.hinge !== 'right') delete out.hinge;
  return out as MapOpening;
}

// Côté le plus proche d'un point (unités), parmi les pièces données.
export function nearestEdge(p: Pt, rooms: readonly { id: string; points: readonly Pt[] }[], maxDist: number): { room: string; edge: number; t: number; dist: number; length: number } | null {
  let best: { room: string; edge: number; t: number; dist: number; length: number } | null = null;
  for (const r of rooms) {
    const n = r.points.length;
    for (let i = 0; i < n; i++) {
      const a = r.points[i];
      const b = r.points[(i + 1) % n];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const l2 = dx * dx + dy * dy;
      if (!l2) continue;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
      const d = Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
      if (d <= maxDist && (!best || d < best.dist)) best = { room: r.id, edge: i, t, dist: d, length: Math.sqrt(l2) };
    }
  }
  return best;
}

// Géométrie d'une ouverture sur son mur (unités) : extrémités a→b, centre,
// direction du mur (u) et normale (n, côté gauche du sens a→b). La largeur
// est réduite au côté si besoin, et le centre glissé pour rester sur le côté.
export function openingGeom(room: readonly Pt[], op: Pick<MapOpening, 'edge' | 't' | 'width'>): { a: Pt; b: Pt; c: Pt; u: Pt; n: Pt; width: number } | null {
  const n = room.length;
  if (op.edge >= n || n < 2) return null;
  const p = room[op.edge];
  const q = room[(op.edge + 1) % n];
  const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
  if (len < 1e-6) return null;
  const u: Pt = [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
  const width = Math.min(op.width, len);
  const half = width / 2;
  const s = Math.min(len - half, Math.max(half, op.t * len));
  const c: Pt = [p[0] + u[0] * s, p[1] + u[1] * s];
  return { a: [c[0] - u[0] * half, c[1] - u[1] * half], b: [c[0] + u[0] * half, c[1] + u[1] * half], c, u, n: [-u[1], u[0]], width };
}

// Battant d'une porte : charnière, extrémité du vantail ouvert et arc SVG
// (quart de cercle) — d'après doorHandles de l'Atlas.
export function doorSwingPath(g: { a: Pt; b: Pt; n: Pt; width: number }, flip?: boolean, hinge?: 'left' | 'right'): string {
  const h = hinge === 'right' ? g.b : g.a;
  const other = hinge === 'right' ? g.a : g.b;
  const side = flip ? -1 : 1;
  const leaf: Pt = [h[0] + g.n[0] * g.width * side, h[1] + g.n[1] * g.width * side];
  const cross = (leaf[0] - h[0]) * (other[1] - h[1]) - (leaf[1] - h[1]) * (other[0] - h[0]);
  const f = (v: number) => v.toFixed(1);
  return 'M' + f(h[0]) + ' ' + f(h[1]) + 'L' + f(leaf[0]) + ' ' + f(leaf[1]) + 'A' + f(g.width) + ' ' + f(g.width) + ' 0 0 ' + (cross > 0 ? 1 : 0) + ' ' + f(other[0]) + ' ' + f(other[1]);
}

// Sommets modifiés : les ouvertures restent sur le bon morceau de mur.
// Insertion d'un sommet à l'index i (entre i-1 et i) : le côté i-1 est coupé
// en deux au milieu (t réparti), les côtés suivants sont décalés.
export function remapOpeningsOnInsert(ops: readonly MapOpening[], room: string, i: number, n: number): MapOpening[] {
  const cut = (i - 1 + n) % n;
  return ops.map((o) => {
    if (o.room !== room) return o;
    if (o.edge === cut) return o.t < 0.5 ? { ...o, t: o.t * 2 } : { ...o, edge: cut + 1, t: (o.t - 0.5) * 2 };
    if (o.edge > cut) return { ...o, edge: o.edge + 1 };
    return o;
  });
}

// Retrait du sommet i : les côtés i-1 et i fusionnent (index i-1), les
// suivants reculent d'un cran. Les ouvertures des deux côtés fusionnés
// sont gardées, posées sur le nouveau côté (t approché).
export function remapOpeningsOnRemove(ops: readonly MapOpening[], room: string, i: number, n: number): MapOpening[] {
  const before = (i - 1 + n) % n;
  return ops.map((o) => {
    if (o.room !== room) return o;
    if (i === 0) {
      if (o.edge === 0) return { ...o, edge: n - 2, t: 0.5 + o.t / 2 };
      if (o.edge === n - 1) return { ...o, edge: n - 2, t: o.t / 2 };
      return { ...o, edge: o.edge - 1 };
    }
    if (o.edge === before) return { ...o, t: o.t / 2 };
    if (o.edge === i) return { ...o, edge: before, t: 0.5 + o.t / 2 };
    if (o.edge > i) return { ...o, edge: o.edge - 1 };
    return o;
  });
}

//////// Lasso (zones à main levée) ///////////////////////////////////////////

// Ramer-Douglas-Peucker : garde les sommets qui s'écartent de plus de eps
// de la corde ; un tracé à main levée de centaines de points devient un
// polygone de quelques sommets. Itératif (pas de récursion profonde).
export function simplifyRDP(pts: readonly Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const a = pts[s];
    const b = pts[e];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    let idx = -1;
    let dmax = eps;
    for (let i = s + 1; i < e; i++) {
      const p = pts[i];
      const d = len ? Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / len : Math.hypot(p[0] - a[0], p[1] - a[1]);
      if (d > dmax) {
        dmax = d;
        idx = i;
      }
    }
    if (idx >= 0) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

export function polyArea(pts: readonly Pt[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return Math.abs(a) / 2;
}

// Tracé du lasso (unités) → polygone fermé simplifié, ou null si le geste
// est trop petit (moins de 3 sommets ou aire < minArea). Le dernier point
// est retiré s'il revient sur le premier (boucle fermée à la main).
export function lassoPolygon(raw: readonly Pt[], eps: number, minArea: number): Pt[] | null {
  if (raw.length < 3) return null;
  let s = simplifyRDP(raw, eps);
  if (s.length > 3 && Math.hypot(s[0][0] - s[s.length - 1][0], s[0][1] - s[s.length - 1][1]) <= eps * 2) s = s.slice(0, -1);
  if (s.length < 3 || polyArea(s) < minArea) return null;
  return s;
}
