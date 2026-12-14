// ✒️ 123ECRITURE — lib/maps/mapShapes.ts — zones et chemins dessinés (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Zones = polygones (≥ 3 sommets), chemins = polylignes (≥ 2 sommets),
// en coordonnées RELATIVES (0..1) à l'image, comme les épingles. Tout est
// facultatif et rétrocompatible dans .123ecriture/maps.json (tableaux
// « zones » et « paths » de la carte, objets à id fusionnés par id).
// Géométrie reprise d'Atlas (lib/map/geometry.ts) : pointInPoly,
// distToSegment, polyToPath, centroïde.
//
//////////////////////////////////////////////////////////////////////////////

import { sanitizeHexColor } from './mapStyle';

export type Pt = [number, number];
export type PathDash = 'solid' | 'dash' | 'dot';
export type MapZone = { floor?: string; id: string; points: Pt[]; name?: string; color?: string; opacity?: number; note?: string; updatedAt?: string };
export type MapPath = { floor?: string; id: string; points: Pt[]; name?: string; color?: string; width?: number; dash?: PathDash; note?: string; updatedAt?: string };
// Pièce d'un plan (polygone ≥ 3 sommets) : remplissage (color), murs
// (wallColor, wallWidth en unités du plan), nom affiché au centre ; un nom
// « [[Note]] » / « [[Note|Alias]] » mène à la note (lib/maps/mapPlan.ts).
export type MapRoom = { floor?: string; id: string; points: Pt[]; name?: string; color?: string; wallColor?: string; wallWidth?: number; note?: string; updatedAt?: string };
export type ShapeKind = 'zones' | 'paths' | 'rooms';
export const DEFAULT_ROOM_FILL = '#fbf7ee';
export const DEFAULT_WALL_COLOR = '#3b3a36';
export const DEFAULT_WALL_WIDTH = 6;
export const WALL_WIDTHS = [3, 6, 10, 16];
export const ROOM_FILLS = ['#fbf7ee', '#e8f0e3', '#e3ecf5', '#f5e6dc', '#efe3f3', '#ece9e1', '#fff4c9'];

export const DEFAULT_ZONE_COLOR = '#3b82f6';
export const DEFAULT_PATH_COLOR = '#8a5a2b';
export const DEFAULT_ZONE_OPACITY = 0.3;
export const DEFAULT_PATH_WIDTH = 3;
export const PATH_WIDTHS = [2, 3, 5, 8];
export const ZONE_OPACITIES = [0.15, 0.3, 0.5];
export const PATH_DASHES: { id: PathDash; label: string }[] = [
  { id: 'solid', label: 'Plein' },
  { id: 'dash', label: 'Tirets' },
  { id: 'dot', label: 'Pointillés' },
];
export const minPoints = (kind: ShapeKind) => (kind === 'paths' ? 2 : 3);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

function normalizePoints(v: unknown): Pt[] {
  if (!Array.isArray(v)) return [];
  const out: Pt[] = [];
  for (const p of v) if (Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number' && Number.isFinite(p[0]) && Number.isFinite(p[1])) out.push([clamp01(p[0]), clamp01(p[1])]);
  return out;
}

function commonFields(v: Record<string, unknown>, out: Record<string, unknown>) {
  for (const k of ['name', 'note'] as const) if (typeof v[k] !== 'string' || !(v[k] as string).trim()) delete out[k];
  const c = sanitizeHexColor(v.color);
  if (c) out.color = c;
  else delete out.color;
}

export function normalizeZone(v: unknown): MapZone | null {
  if (!isObj(v) || typeof v.id !== 'string' || !v.id) return null;
  const points = normalizePoints(v.points);
  if (points.length < 3) return null;
  const out: Record<string, unknown> = { ...v, points };
  commonFields(v, out);
  if (typeof v.opacity === 'number' && v.opacity > 0 && v.opacity <= 1) out.opacity = v.opacity;
  else delete out.opacity;
  return out as MapZone;
}

export function normalizeRoom(v: unknown): MapRoom | null {
  if (!isObj(v) || typeof v.id !== 'string' || !v.id) return null;
  const points = normalizePoints(v.points);
  if (points.length < 3) return null;
  const out: Record<string, unknown> = { ...v, points };
  commonFields(v, out);
  const wc = sanitizeHexColor(v.wallColor);
  if (wc) out.wallColor = wc;
  else delete out.wallColor;
  if (typeof v.wallWidth === 'number' && v.wallWidth >= 1 && v.wallWidth <= 40) out.wallWidth = v.wallWidth;
  else delete out.wallWidth;
  return out as MapRoom;
}

export function normalizePath(v: unknown): MapPath | null {
  if (!isObj(v) || typeof v.id !== 'string' || !v.id) return null;
  const points = normalizePoints(v.points);
  if (points.length < 2) return null;
  const out: Record<string, unknown> = { ...v, points };
  commonFields(v, out);
  if (typeof v.width === 'number' && v.width >= 1 && v.width <= 24) out.width = v.width;
  else delete out.width;
  if (!PATH_DASHES.some((d) => d.id === v.dash)) delete out.dash;
  return out as MapPath;
}

//////// Géométrie (coordonnées quelconques, cohérentes entre elles) /////////

export function pointInPoly(x: number, y: number, pts: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-12) + xi) inside = !inside;
  }
  return inside;
}

export function distToSegment(px: number, py: number, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len2)) : 0;
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}

export function distToPolyline(px: number, py: number, pts: readonly Pt[], closed = false): number {
  let best = Infinity;
  const n = pts.length;
  for (let i = 0; i < n - 1 + (closed ? 1 : 0); i++) best = Math.min(best, distToSegment(px, py, pts[i], pts[(i + 1) % n]));
  return best;
}

// Centroïde d'aire (repli : moyenne des sommets si aire nulle).
export function centroid(pts: readonly Pt[]): Pt {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const f = pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    a += f;
    cx += (pts[j][0] + pts[i][0]) * f;
    cy += (pts[j][1] + pts[i][1]) * f;
  }
  if (Math.abs(a) < 1e-12) return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  return [cx / (3 * a), cy / (3 * a)];
}

// Point situé à mi-longueur d'une polyligne (étiquette d'un chemin).
export function midpointAlong(pts: readonly Pt[]): Pt {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  let left = total / 2;
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (l >= left && l > 0) return [pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * left) / l, pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * left) / l];
    left -= l;
  }
  return pts[0];
}

// Chemin SVG en pixels d'image (sx, sy = largeur, hauteur de l'image).
export function toSvgPath(pts: readonly Pt[], sx: number, sy: number, closed: boolean): string {
  if (!pts.length) return '';
  let d = 'M' + (pts[0][0] * sx).toFixed(1) + ' ' + (pts[0][1] * sy).toFixed(1);
  for (let i = 1; i < pts.length; i++) d += 'L' + (pts[i][0] * sx).toFixed(1) + ' ' + (pts[i][1] * sy).toFixed(1);
  return closed ? d + 'Z' : d;
}

export function bboxOf(pts: readonly Pt[]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
}
