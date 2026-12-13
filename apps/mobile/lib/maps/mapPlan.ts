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
export const snapOn = (p: MapPlan) => p.snap !== false;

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

// Rectangle (4 sommets, sens horaire à l'écran) à partir de deux coins.
export function rectFromCorners(a: Pt, b: Pt): Pt[] {
  const x0 = Math.min(a[0], b[0]);
  const x1 = Math.max(a[0], b[0]);
  const y0 = Math.min(a[1], b[1]);
  const y1 = Math.max(a[1], b[1]);
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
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
