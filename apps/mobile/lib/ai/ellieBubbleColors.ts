// ✒️ 123ECRITURE — lib/ai/ellieBubbleColors.ts — couleurs de la bulle « Toi » de l'Assistant
//////////////////////////////////////////////////////////////////////////////
//
// La bulle de l'utilisatrice doit être nettement plus foncée que celle de
// l'assistant, tout en restant dans la famille de l'accent (couleur des
// boutons, réglable dans Personnalisation) et lisible (WCAG AA ≥ 4,5:1).
//
// - Thème clair : l'accent mélangé au fond à ~38 % (avant : 8 %).
// - Thème sombre : le fond est déjà très sombre ; on garde la TEINTE de
//   l'accent, saturée, avec une clarté basse, en veillant à ce que la bulle
//   soit plus sombre que l'ancienne teinte à 8 % et, si possible, que le fond.
// - Texte : celui du thème s'il passe AA, sinon noir ou blanc ; l'étiquette
//   « Toi » (texte secondaire) est renforcée de la même façon si besoin.
// - Bordure : teinte de l'accent, visible sur la bulle et sur le fond.
//
// Fonctions pures, sans dépendance React Native.
//
//////////////////////////////////////////////////////////////////////////////

export type BubbleThemeLike = {
  background: string;
  accent: string;
  text: string;
  textMuted: string;
  border: string;
};

export type UserBubbleColors = {
  background: string;
  border: string;
  text: string;
  muted: string;
};

type Rgb = [number, number, number];

const TEXT_MIN = 4.5;
// Opacité de l'ancienne teinte `${accent}14`.
const LEGACY_ALPHA = 0x14 / 255;
const LIGHT_MIX = 0.38;

function parse(input: string | null | undefined): Rgb | null {
  if (!input) return null;
  const s = input.trim();
  let m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) return m[1].split('').map((c) => parseInt(c + c, 16)) as Rgb;
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s);
  if (m) {
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  m = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i.exec(s);
  if (m) return [Math.min(255, +m[1]), Math.min(255, +m[2]), Math.min(255, +m[3])];
  return null;
}

const hex = (c: Rgb) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
// Mélange : part `t` de `a`, le reste de `b`.
const mix = (a: Rgb, b: Rgb, t: number): Rgb => a.map((v, i) => v * t + b[i] * (1 - t)) as Rgb;

export function relativeLuminance(c: Rgb): number {
  const f = (v: number) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}

export function contrastRatio(a: string, b: string): number {
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return 1;
  const la = relativeLuminance(pa);
  const lb = relativeLuminance(pb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function toHsl([r0, g0, b0]: Rgb): [number, number, number] {
  const r = r0 / 255;
  const g = g0 / 255;
  const b = b0 / 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h /= 6;
  return [h, s, l];
}

function fromHsl([h, s, l]: [number, number, number]): Rgb {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
}

const lumOf = (c: Rgb) => relativeLuminance(c);
const ratio = (a: Rgb, b: Rgb) => {
  const la = lumOf(a);
  const lb = lumOf(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

// Couleur de texte lisible sur `bg` : `preferred` si AA, sinon noir ou blanc.
function readable(preferred: Rgb, bg: Rgb): Rgb {
  if (ratio(preferred, bg) >= TEXT_MIN) return preferred;
  const black: Rgb = [17, 17, 20];
  const white: Rgb = [255, 255, 255];
  return ratio(black, bg) >= ratio(white, bg) ? black : white;
}

export function userBubbleColors(theme: BubbleThemeLike): UserBubbleColors {
  const bg = parse(theme.background);
  const accent = parse(theme.accent);
  const text = parse(theme.text);
  const muted = parse(theme.textMuted);
  if (!bg || !accent || !text || !muted) {
    // Couleur illisible (format inattendu) : ancien rendu.
    return { background: `${theme.accent}14`, border: theme.border, text: theme.text, muted: theme.textMuted };
  }
  const legacy = mix(accent, bg, LEGACY_ALPHA);
  const dark = lumOf(bg) < 0.18;
  let bubble: Rgb;
  if (!dark) {
    bubble = mix(accent, bg, LIGHT_MIX);
    // Accent très clair (jaune pâle…) : on fonce vers le noir jusqu'à être
    // nettement plus sombre que le fond.
    let guard = 0;
    while (ratio(bubble, bg) < 1.3 && guard++ < 20) bubble = mix([0, 0, 0], bubble, 0.08);
  } else {
    const [h, s] = toHsl(accent);
    const sat = Math.min(1, Math.max(0.45, s * 1.15));
    // Plus sombre que le fond ET que l'ancienne teinte, tant que c'est possible.
    const ceiling = Math.min(lumOf(bg), lumOf(legacy)) * 0.8;
    let l = 0.16;
    bubble = fromHsl([h, sat, l]);
    while (lumOf(bubble) > ceiling && l > 0.02) {
      l -= 0.01;
      bubble = fromHsl([h, sat, l]);
    }
    // Fond quasi noir : impossible d'être nettement plus sombre ; on garde une
    // bulle très sombre teintée, distinguée par sa bordure d'accent.
    if (lumOf(bubble) >= lumOf(bg) && lumOf(bg) < 0.004) bubble = fromHsl([h, sat, 0.07]);
  }
  // Bordure : accent, ajusté pour se voir sur la bulle.
  let border = accent;
  let guard = 0;
  while (ratio(border, bubble) < 1.6 && guard++ < 20) border = mix(dark ? [255, 255, 255] : [0, 0, 0], border, 0.1);
  const textColor = readable(text, bubble);
  const mutedColor = ratio(muted, bubble) >= TEXT_MIN ? muted : textColor;
  return { background: hex(bubble), border: hex(border), text: hex(textColor), muted: hex(mutedColor) };
}
