// ✒️ 123ECRITURE — lib/maps/mapStyle.ts — apparence des objets de carte (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Couleurs, formes, tailles et icônes des épingles (puis zones et chemins).
// Repris d'Atlas (catelyn2332-design/map-interactive, lib/map/types.ts) :
// sanitizeHexColor et mixHex. Les mélanges de couleurs sont CALCULÉS ici
// (pas de color-mix CSS : react-native-svg / Android ne le connaissent pas).
//
//////////////////////////////////////////////////////////////////////////////

export type PinShape = 'pin' | 'dot' | 'diamond' | 'square';
export type PinSize = 's' | 'm' | 'l';
export type LabelMode = 'always' | 'hover' | 'never';

export const PIN_SHAPES: { id: PinShape; label: string; glyph: string }[] = [
  { id: 'pin', label: 'Épingle', glyph: '📍' },
  { id: 'dot', label: 'Rond', glyph: '●' },
  { id: 'diamond', label: 'Losange', glyph: '◆' },
  { id: 'square', label: 'Carré', glyph: '■' },
];
export const PIN_SIZES: { id: PinSize; label: string; px: number }[] = [
  { id: 's', label: 'Petite', px: 12 },
  { id: 'm', label: 'Moyenne', px: 18 },
  { id: 'l', label: 'Grande', px: 26 },
];
export const LABEL_MODES: { id: LabelMode; label: string }[] = [
  { id: 'always', label: 'Toujours' },
  { id: 'hover', label: 'Au survol' },
  { id: 'never', label: 'Jamais' },
];
// Icônes proposées (emoji : rendues partout, aucune police ni dépendance).
export const PIN_ICONS = ['🏰', '🏘️', '🏠', '⛪', '🗼', '⛰️', '🌋', '🌲', '🌊', '🏝️', '⚓', '⚔️', '💀', '⭐', '💎', '🔥', '🕳️', '❓', '📜', '👁️'];
// Palette (couleurs d'Atlas : GROUP_COLORS + teintes vives).
export const MAP_PALETTE = ['#e5484d', '#d97706', '#c4a36a', '#22a06b', '#2f6f6a', '#3b82f6', '#4a6fa5', '#7c6cf0', '#6b4c7a', '#d6409f', '#8a8476', '#2c2a26'];
export const DEFAULT_PIN_COLOR = '#e5484d';

export function sanitizeHexColor(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const v = raw.trim();
  if (/^#([0-9a-f]{3})$/i.test(v)) return ('#' + v[1] + v[1] + v[2] + v[2] + v[3] + v[3]).toLowerCase();
  if (/^#([0-9a-f]{6})$/i.test(v)) return v.toLowerCase();
  return undefined;
}

function parseRgb(hex: string): [number, number, number] | null {
  const v = sanitizeHexColor(hex);
  if (!v) return null;
  return [parseInt(v.slice(1, 3), 16), parseInt(v.slice(3, 5), 16), parseInt(v.slice(5, 7), 16)];
}

// Mélange a → b (t = 0 : a, t = 1 : b) — remplace color-mix().
export function mixHex(a: string, b: string, t: number): string {
  const pa = parseRgb(a);
  const pb = parseRgb(b);
  if (!pa) return sanitizeHexColor(b) ?? '#6a7a58';
  if (!pb) return sanitizeHexColor(a) ?? '#6a7a58';
  const k = Math.max(0, Math.min(1, t));
  const ch = (x: number, y: number) => Math.round(x + (y - x) * k);
  return '#' + [ch(pa[0], pb[0]), ch(pa[1], pb[1]), ch(pa[2], pb[2])].map((n) => n.toString(16).padStart(2, '0')).join('');
}

// Texte lisible sur une couleur (noir ou blanc selon la luminance).
export function inkOn(hex: string): string {
  const p = parseRgb(hex);
  if (!p) return '#ffffff';
  const lum = (0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]) / 255;
  return lum > 0.62 ? '#1f1c17' : '#ffffff';
}

export function pinSizePx(size: PinSize | undefined): number {
  return PIN_SIZES.find((s) => s.id === size)?.px ?? 18;
}

const ONE = <T extends string>(list: { id: T }[], v: unknown): T | undefined => (list.some((x) => x.id === v) ? (v as T) : undefined);
export const sanitizeShape = (v: unknown) => ONE(PIN_SHAPES, v);
export const sanitizeSize = (v: unknown) => ONE(PIN_SIZES, v);
export const sanitizeLabelMode = (v: unknown) => ONE(LABEL_MODES, v);
// Icône : un court texte (emoji ou 1-2 caractères), jamais un long texte.
export function sanitizeIcon(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t && [...t].length <= 4 ? t : undefined;
}
