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
