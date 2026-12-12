// ✒️ 123ECRITURE — lib/timeline/flexDate.ts — dates SOUPLES de la frise (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Calendrier grégorien classique (proleptique), mais saisie souple :
//   1200 · 1200-05 · 1200-05-14 · 14/05/1200 · 05/1200 · 14 mai 1200 · mai 1200
//   vers 1200 · ~1200 · env. 1200 · circa 1200 · 1200 ? (approximatif)
//   -500 · 500 av. J.-C. · 500 BC (avant notre ère)
//   années 1920 · 1920s (décennie) · XIIe siècle · 12e siècle · IIe millénaire
//   périodes : 1200–1250 · 1200 - 1250 · 1200..1250 · de 1200 à 1250
//
// Représentation : un TEMPS continu en années fractionnaires, numérotation
// ASTRONOMIQUE (1 av. J.-C. = 0, 2 av. J.-C. = -1) : t = année + (jour-1)/
// jours de l'année. Une date a une ÉTENDUE [start, end[ selon sa précision
// (« 1200 » couvre toute l'année 1200).
//
// Invariants : module PUR, ne lève jamais (entrée illisible → null), testé
// dans flexDate.test.ts.
//
// SOMMAIRE :
//   1. Calendrier (bissextiles, conversions)
//   2. Analyse d'une date
//   3. Analyse d'une période
//   4. Mise en forme (libellés, graduations)
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Calendrier ////////////////////////////////////////////////////////

export type DatePrecision = 'millennium' | 'century' | 'decade' | 'year' | 'month' | 'day';
export type FlexDate = { start: number; end: number; precision: DatePrecision; approx: boolean };

const mod = (a: number, n: number) => ((a % n) + n) % n;
export const isLeap = (y: number) => (mod(y, 4) === 0 && mod(y, 100) !== 0) || mod(y, 400) === 0;
export const daysInYear = (y: number) => (isLeap(y) ? 366 : 365);
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const daysInMonth = (y: number, m: number) => (m === 2 && isLeap(y) ? 29 : MONTH_DAYS[m - 1]);

// (année astronomique, mois 1-12, jour 1-31) → temps.
export function ymdToT(y: number, m = 1, d = 1): number {
  let doy = d - 1;
  for (let i = 1; i < m; i++) doy += daysInMonth(y, i);
  return y + doy / daysInYear(y);
}

export function tToYmd(t: number): { y: number; m: number; d: number } {
  const y = Math.floor(t);
  let doy = Math.min(daysInYear(y) - 1, Math.floor((t - y) * daysInYear(y) + 1e-9));
  let m = 1;
  while (m < 12 && doy >= daysInMonth(y, m)) {
    doy -= daysInMonth(y, m);
    m += 1;
  }
  return { y, m, d: doy + 1 };
}

// Année historique saisie (négative ou « av. J.-C. ») → astronomique.
const bcToAstro = (bc: number) => 1 - bc;

//////// 2. Analyse d'une date ///////////////////////////////////////////////

const MONTHS: Record<string, number> = {
  janvier: 1, janv: 1, jan: 1, fevrier: 2, fevr: 2, fev: 2, mars: 3, avril: 4, avr: 4, mai: 5, juin: 6,
  juillet: 7, juil: 7, aout: 8, septembre: 9, sept: 9, sep: 9, octobre: 10, oct: 10, novembre: 11, nov: 11,
  decembre: 12, dec: 12,
};

const APPROX_PREFIX = /^(?:vers|environ|env\.?|circa|ca\.?|c\.|~|≈)\s*/;
const APPROX_SUFFIX = /\s*(?:\?|env\.?|environ)$/;
const BC_SUFFIX = /\s*(?:av(?:ant|\.)?\s*(?:j\.?\s*-?\s*c\.?|notre\s+[eè]re|n\.?\s*[eè]\.?)|b\.?c\.?e?\.?|a\.?c\.?n\.?)$/;
const AD_SUFFIX = /\s*(?:ap(?:r[eè]s|r\.|\.)?\s*j\.?\s*-?\s*c\.?|de\s+notre\s+[eè]re|a\.?d\.?|c\.?e\.?)$/;

function fold(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function romanToInt(r: string): number | null {
  const map: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
  let total = 0;
  for (let i = 0; i < r.length; i++) {
    const v = map[r[i]];
    const next = map[r[i + 1]] ?? 0;
    if (!v) return null;
    total += v < next ? -v : v;
  }
  return total > 0 ? total : null;
}

function validYmd(y: number, m: number, d: number): boolean {
  return Number.isInteger(y) && Math.abs(y) <= 999999 && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

function make(y: number, m: number | null, d: number | null, approx: boolean): FlexDate | null {
  if (m !== null && d !== null) {
    if (!validYmd(y, m, d)) return null;
    const start = ymdToT(y, m, d);
    const end = d < daysInMonth(y, m) ? ymdToT(y, m, d + 1) : m < 12 ? ymdToT(y, m + 1, 1) : y + 1;
    return { start, end, precision: 'day', approx };
  }
  if (m !== null) {
    if (!validYmd(y, m, 1)) return null;
    return { start: ymdToT(y, m, 1), end: m < 12 ? ymdToT(y, m + 1, 1) : y + 1, precision: 'month', approx };
  }
  if (!Number.isInteger(y) || Math.abs(y) > 999999) return null;
  return { start: y, end: y + 1, precision: 'year', approx };
}

// Analyse UNE date (pas une période). Valeurs acceptées : nombre (année),
// Date (frontmatter YAML non quoté), texte.
export function parseFlexDate(value: unknown): FlexDate | null {
  if (value instanceof Date) {
    const ms = value.getTime();
    if (!Number.isFinite(ms)) return null;
    return make(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate(), false);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const y = Math.trunc(value);
    return make(y < 0 ? bcToAstro(-y) : y, null, null, false);
  }
  if (typeof value !== 'string') return null;
  let s = fold(value);
  if (!s) return null;
  let approx = false;
  if (APPROX_PREFIX.test(s)) {
    approx = true;
    s = s.replace(APPROX_PREFIX, '');
  }
  if (APPROX_SUFFIX.test(s)) {
    approx = true;
    s = s.replace(APPROX_SUFFIX, '');
  }
  let bc = false;
  if (BC_SUFFIX.test(s)) {
    bc = true;
    s = s.replace(BC_SUFFIX, '');
  } else if (AD_SUFFIX.test(s)) s = s.replace(AD_SUFFIX, '');
  s = s.replace(/^(?:en |l'an |an )/, '').trim();
  if (APPROX_PREFIX.test(s)) {
    approx = true;
    s = s.replace(APPROX_PREFIX, '');
  }
  const year = (raw: string): number => {
    const n = Number(raw);
    if (bc) return bcToAstro(Math.abs(n));
    return n < 0 ? bcToAstro(-n) : n;
  };
  let m: RegExpExecArray | null;
  // ISO : 1200 / 1200-05 / 1200-05-14 / 1200-05-14T10:00:00.000Z / -500
  if ((m = /^(-?\d{1,6})(?:-(\d{1,2})(?:-(\d{1,2}))?)?(?:t[\d:.]+z?)?$/.exec(s))) {
    return make(year(m[1]), m[2] ? Number(m[2]) : null, m[3] ? Number(m[3]) : null, approx);
  }
  // Français : 14/05/1200 · 14.05.1200 · 05/1200
  if ((m = /^(\d{1,2})[/.](\d{1,2})[/.](-?\d{1,6})$/.exec(s))) return make(year(m[3]), Number(m[2]), Number(m[1]), approx);
  if ((m = /^(\d{1,2})[/.](-?\d{3,6})$/.exec(s))) return make(year(m[2]), Number(m[1]), null, approx);
  // 14 mai 1200 · 1er mai 1200 · mai 1200
  if ((m = /^(?:(\d{1,2})(?:er)? )?([a-z]+)\.? (-?\d{1,6})$/.exec(s)) && MONTHS[m[2]]) {
    return make(year(m[3]), MONTHS[m[2]], m[1] ? Number(m[1]) : null, approx);
  }
  // Décennie : années 1920 · 1920s
  if ((m = /^(?:annees )?(-?\d{1,5}0)s?$/.exec(s)) && (s.startsWith('annees') || s.endsWith('s'))) {
    const y0 = Number(m[1]);
    if (bc) return { start: bcToAstro(y0 + 9), end: bcToAstro(y0) + 1, precision: 'decade', approx };
    return { start: y0, end: y0 + 10, precision: 'decade', approx };
  }
  // Siècle / millénaire : XIIe siècle · 12e siècle · 1er siècle
  if ((m = /^([ivxlcdm]+|\d{1,3})\s*(?:er|re|e|eme|ieme|°)?\s+(siecle|millenaire)$/.exec(s))) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : romanToInt(m[1]);
    if (!n) return null;
    const size = m[2] === 'siecle' ? 100 : 1000;
    const precision: DatePrecision = size === 100 ? 'century' : 'millennium';
    if (bc) return { start: bcToAstro(n * size), end: bcToAstro((n - 1) * size + 1) + 1, precision, approx };
    return { start: (n - 1) * size + 1, end: n * size + 1, precision, approx };
  }
  return null;
}

//////// 3. Analyse d'une période ////////////////////////////////////////////

export type FlexRange = { from: FlexDate; to: FlexDate | null };

const RANGE_SEP = /\s*(?:–|—|\.\.\.?|\s-\s|\bjusqu'?(?:a|en)\b|\ba\b|\bau\b)\s*/;

// Une date OU une période (« 1200–1250 », « de 1200 à 1250 »). Une ère
// écrite seulement à la fin s'applique aux deux bornes (« 500 - 400 av. J.-C. »).
export function parseFlexRange(value: unknown): FlexRange | null {
  if (typeof value !== 'string') {
    const d = parseFlexDate(value);
    return d ? { from: d, to: null } : null;
  }
  const s = fold(value).replace(/^(?:de |du |depuis )/, '');
  const compact = /^(~?-?\d{1,6})-(\d{3,6})(.*)$/.exec(s);
  const parts = compact ? [compact[1], compact[2] + compact[3]] : s.split(RANGE_SEP).filter(Boolean);
  if (parts.length === 2) {
    let a = parts[0];
    const b = parts[1];
    if (BC_SUFFIX.test(b) && !BC_SUFFIX.test(a) && !AD_SUFFIX.test(a)) a = a + ' av. j.-c.';
    const from = parseFlexDate(a);
    const to = parseFlexDate(b);
    if (from && to && to.end > from.start) return { from, to };
  }
  const single = parseFlexDate(value);
  return single ? { from: single, to: null } : null;
}

//////// 4. Mise en forme ////////////////////////////////////////////////////

export const MONTH_NAMES = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export const MONTH_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

const ROMAN: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
export function toRoman(n: number): string {
  let out = '';
  for (const [v, r] of ROMAN) while (n >= v) { out += r; n -= v; }
  return out;
}

// Année astronomique → libellé (« 500 av. J.-C. »).
export function formatYear(y: number): string {
  return y <= 0 ? `${1 - y} av. J.-C.` : String(y);
}

export function formatFlexDate(d: FlexDate): string {
  const { y, m, d: day } = tToYmd(d.start + 1e-9);
  let text: string;
  switch (d.precision) {
    case 'day': text = `${day === 1 ? '1er' : day} ${MONTH_NAMES[m - 1]} ${formatYear(y)}`; break;
    case 'month': text = `${MONTH_NAMES[m - 1]} ${formatYear(y)}`; break;
    case 'decade': text = y > 0 ? `années ${y}` : `années ${-y + 1 - 9} av. J.-C.`; break;
    case 'century':
    case 'millennium': {
      const size = d.precision === 'century' ? 100 : 1000;
      const word = size === 100 ? 'siècle' : 'millénaire';
      if (y > 0) { const n = Math.floor((y - 1) / size) + 1; text = `${toRoman(n)}${n === 1 ? 'er' : 'e'} ${word}`; }
      else { const n = Math.floor((1 - y - 1) / size) + 1; text = `${toRoman(n)}${n === 1 ? 'er' : 'e'} ${word} av. J.-C.`; }
      break;
    }
    case 'year':
      text = formatYear(y);
      break;
  }
  return d.approx ? `vers ${text}` : text;
}
