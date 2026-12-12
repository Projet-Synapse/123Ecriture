// ✒️ 123ECRITURE — lib/timeline/timelineLayout.ts — couloirs, vue, graduations, culling (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Tout ce que la frise calcule À CHAQUE IMAGE est ici, sans React ni
// canvas, pour être testé et mesuré (timelineLayout.test.ts) :
//   1. Vue (début, échelle px/an, défilement vertical) : zoom autour d'un
//      point, déplacement, ajustement, animation douce (interpolation
//      exponentielle en échelle logarithmique, point d'ancrage fixe).
//   2. Couloirs : rangement glouton sans chevauchement (libellé compris),
//      recalculé par PALIER de zoom (puissance de 2) et mis en cache.
//   3. Culling : seuls les éléments visibles sont parcourus (recherche
//      dichotomique sur les débuts triés + maximum courant des fins).
//   4. Graduations : du millénaire au jour, libellés en français.
//
//////////////////////////////////////////////////////////////////////////////

import { formatYear, MONTH_SHORT, tToYmd, ymdToT, daysInMonth } from './flexDate';
import type { TimelineEvent } from './timelineEvents';

//////// 1. Vue ///////////////////////////////////////////////////////////////

export type Viewport = { t0: number; scale: number; y: number };

// De ~120 000 ans à l'écran (millénaires) à ~400 px par jour.
export const MIN_SCALE = 0.01;
export const MAX_SCALE = 150000;
export const LANE_H = 26;
export const AXIS_H = 34;
export const MAX_LANES = 400;

export const clampScale = (s: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));

export function zoomAt(vp: Viewport, factor: number, px: number): Viewport {
  const scale = clampScale(vp.scale * factor);
  const t = vp.t0 + px / vp.scale;
  return { ...vp, scale, t0: t - px / scale };
}

export function panBy(vp: Viewport, dx: number, dy: number, maxY: number): Viewport {
  return { t0: vp.t0 - dx / vp.scale, scale: vp.scale, y: Math.max(0, Math.min(maxY, vp.y - dy)) };
}

export function fitViewport(start: number, end: number, width: number, y = 0): Viewport {
  const span = Math.max(end - start, 1 / 365);
  const pad = span * 0.06;
  const scale = clampScale(width / (span + 2 * pad));
  return { t0: start - pad, scale, y };
}

// Un pas d'animation : se rapproche de « target » en gardant le temps sous
// « anchorPx » cohérent. Renvoie done=true une fois arrivé (< 0,3 px).
export function stepViewport(cur: Viewport, target: Viewport, anchorPx: number, dtMs: number, tauMs = 70): { vp: Viewport; done: boolean } {
  const k = 1 - Math.exp(-Math.max(0, dtMs) / tauMs);
  const ls = Math.log(cur.scale) + (Math.log(target.scale) - Math.log(cur.scale)) * k;
  const scale = Math.exp(ls);
  const aCur = cur.t0 + anchorPx / cur.scale;
  const aTgt = target.t0 + anchorPx / target.scale;
  const a = aCur + (aTgt - aCur) * k;
  const y = cur.y + (target.y - cur.y) * k;
  const vp = { t0: a - anchorPx / scale, scale, y };
  const done = Math.abs(Math.log(target.scale) - ls) < 1e-3 && Math.abs((aTgt - a) * scale) < 0.3 && Math.abs(target.y - y) < 0.3;
  return done ? { vp: target, done } : { vp, done };
}

//////// 2. Couloirs ////////////////////////////////////////////////////////////

export const labelWidth = (e: TimelineEvent) => Math.min(220, 18 + e.title.length * 6.4);

export type TimelineModel = {
  events: TimelineEvent[];
  starts: Float64Array;
  // Maximum courant des fins (événements triés par début) : monotone.
  maxEnd: Float64Array;
  min: number;
  max: number;
  lanesCache: Map<number, { lane: Int32Array; count: number }>;
};

export function createModel(events: TimelineEvent[]): TimelineModel {
  const n = events.length;
  const starts = new Float64Array(n);
  const maxEnd = new Float64Array(n);
  let m = -Infinity;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < n; i++) {
    starts[i] = events[i].start;
    m = Math.max(m, events[i].end);
    maxEnd[i] = m;
    min = Math.min(min, events[i].start);
    max = Math.max(max, events[i].end);
  }
  return { events, starts, maxEnd, min: n ? min : 0, max: n ? max : 1, lanesCache: new Map() };
}

export const zoomBucket = (scale: number) => Math.round(Math.log2(scale));

// Couloirs pour un palier de zoom. Un élément occupe [début, max(fin,
// début + libellé)] en pixels à ce palier ; glouton, premier couloir libre.
// Au-delà de MAX_LANES, l'élément va dans le couloir qui se libère le plus
// tôt (chevauchement accepté plutôt qu'une frise de 2000 lignes).
export function lanesFor(model: TimelineModel, bucket: number): { lane: Int32Array; count: number } {
  const hit = model.lanesCache.get(bucket);
  if (hit) return hit;
  const scale = Math.pow(2, bucket);
  const n = model.events.length;
  const lane = new Int32Array(n);
  const ends: number[] = [];
  const GAP = 8;
  for (let i = 0; i < n; i++) {
    const e = model.events[i];
    const x0 = e.start * scale;
    const x1 = Math.max(e.point ? x0 : e.end * scale, x0 + labelWidth(e)) + GAP;
    let chosen = -1;
    for (let l = 0; l < ends.length; l++) {
      if (ends[l] <= x0) {
        chosen = l;
        break;
      }
    }
    if (chosen < 0) {
      if (ends.length < MAX_LANES) {
        chosen = ends.length;
        ends.push(0);
      } else {
        chosen = 0;
        for (let l = 1; l < ends.length; l++) if (ends[l] < ends[chosen]) chosen = l;
      }
    }
    ends[chosen] = x1;
    lane[i] = chosen;
  }
  const out = { lane, count: ends.length };
  if (model.lanesCache.size > 24) model.lanesCache.clear();
  model.lanesCache.set(bucket, out);
  return out;
}

//////// 3. Culling ////////////////////////////////////////////////////////////

export type DrawItem = {
  index: number;
  x0: number;
  x1: number;
  // Étendue (précision) d'un événement ponctuel, en px.
  ex1: number;
  y: number;
  lane: number;
};

function lowerBound(arr: Float64Array, v: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Éléments visibles dans un rectangle width × height (sous l'axe).
export function visibleItems(model: TimelineModel, vp: Viewport, width: number, height: number, out: DrawItem[] = []): DrawItem[] {
  out.length = 0;
  const n = model.events.length;
  if (n === 0) return out;
  const { lane } = lanesFor(model, zoomBucket(vp.scale));
  const tLeft = vp.t0 - 230 / vp.scale; // libellés qui dépassent à gauche
  const tRight = vp.t0 + width / vp.scale;
  const lo = lowerBound(model.maxEnd, tLeft);
  const hi = lowerBound(model.starts, tRight);
  const firstLane = Math.floor(vp.y / LANE_H) - 1;
  const lastLane = Math.ceil((vp.y + height - AXIS_H) / LANE_H) + 1;
  for (let i = lo; i < hi; i++) {
    const l = lane[i];
    if (l < firstLane || l > lastLane) continue;
    const e = model.events[i];
    const x0 = (e.start - vp.t0) * vp.scale;
    const xe = (e.end - vp.t0) * vp.scale;
    const x1 = e.point ? x0 : xe;
    if (Math.max(x1, x0 + labelWidth(e)) < 0) continue;
    out.push({ index: i, x0, x1, ex1: xe, y: AXIS_H + l * LANE_H - vp.y + 4, lane: l });
  }
  return out;
}

export function hitTest(items: readonly DrawItem[], model: TimelineModel, x: number, y: number): DrawItem | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (y < it.y - 2 || y > it.y + LANE_H - 6) continue;
    const e = model.events[it.index];
    const right = Math.max(it.x1, it.x0 + labelWidth(e));
    if (x >= it.x0 - 8 && x <= right) return it;
  }
  return null;
}

//////// 4. Graduations ////////////////////////////////////////////////////////

export type Tick = { t: number; x: number; label: string; major: boolean };

const YEAR_STEPS = [100000, 50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1];
const MONTH_STEPS = [6, 3, 1];
const DAY_STEPS = [14, 7, 2, 1];
const MIN_TICK_PX = 80;

export function ticksFor(vp: Viewport, width: number): Tick[] {
  const out: Tick[] = [];
  const tL = vp.t0;
  const tR = vp.t0 + width / vp.scale;
  const pxPerYear = vp.scale;
  let yearStep = 0;
  for (const s of YEAR_STEPS) if (s * pxPerYear >= MIN_TICK_PX) yearStep = s;
  if (yearStep > 0 && !(yearStep === 1 && pxPerYear >= MIN_TICK_PX * 6)) {
    // Avant notre ère : graduations sur des années HISTORIQUES rondes
    // (« 500 av. J.-C. » = astronomique -499), pas « 501 av. J.-C. ».
    const nMax = Math.floor((1 - tL) / yearStep);
    for (let n = nMax; n >= 1 && out.length < 200; n--) {
      const y = 1 - n * yearStep;
      if (y <= tR) out.push({ t: y, x: (y - vp.t0) * vp.scale, label: formatYear(y), major: n % 5 === 0 });
    }
    const first = Math.max(yearStep, Math.ceil(tL / yearStep) * yearStep);
    for (let y = first; y <= tR && out.length < 200; y += yearStep) out.push({ t: y, x: (y - vp.t0) * vp.scale, label: formatYear(y), major: y % (yearStep * 5) === 0 });
    return out;
  }
  const pxPerMonth = pxPerYear / 12;
  const monthStep = [...MONTH_STEPS].reverse().find((s) => s * pxPerMonth >= MIN_TICK_PX);
  if (monthStep && pxPerMonth * 1 < MIN_TICK_PX * 1.5) {
    const s = tToYmd(tL);
    let y = s.y;
    let m = Math.floor((s.m - 1) / monthStep) * monthStep + 1;
    for (let guard = 0; guard < 400; guard++) {
      const t = ymdToT(y, m, 1);
      if (t > tR) break;
      if (t >= tL) out.push({ t, x: (t - vp.t0) * vp.scale, label: m === 1 ? formatYear(y) : `${MONTH_SHORT[m - 1]} ${formatYear(y)}`, major: m === 1 });
      m += monthStep;
      if (m > 12) { m -= 12; y += 1; }
    }
    return out;
  }
  const pxPerDay = pxPerYear / 365.25;
  const dayStep = [...DAY_STEPS].reverse().find((s) => s * pxPerDay >= MIN_TICK_PX) ?? 14;
  const s = tToYmd(tL);
  let y = s.y;
  let m = s.m;
  let d = 1;
  for (let guard = 0; guard < 2000 && out.length < 200; guard++) {
    const t = ymdToT(y, m, d);
    if (t > tR) break;
    if (t >= tL && (d - 1) % dayStep === 0 && (dayStep === 1 || d + dayStep - 1 <= daysInMonth(y, m) || d === 1)) {
      out.push({ t, x: (t - vp.t0) * vp.scale, label: d === 1 ? `1er ${MONTH_SHORT[m - 1]} ${formatYear(y)}` : `${d} ${MONTH_SHORT[m - 1]}`, major: d === 1 });
    }
    d += 1;
    if (d > daysInMonth(y, m)) { d = 1; m += 1; if (m > 12) { m = 1; y += 1; } }
  }
  return out;
}
