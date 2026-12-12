import { describe, expect, it } from 'vitest';
import { contrastRatio, userBubbleColors } from './ellieBubbleColors';

const lum = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
};
const legacy = (accent: string, bg: string) => {
  const a = parseInt(accent.slice(1), 16);
  const b = parseInt(bg.slice(1), 16);
  const t = 0x14 / 255;
  return (
    '#' +
    [16, 8, 0]
      .map((sh) => Math.round(((a >> sh) & 255) * t + ((b >> sh) & 255) * (1 - t)).toString(16).padStart(2, '0'))
      .join('')
  );
};

const cases = [
  { name: 'clair défaut', background: '#ffffff', accent: '#4f46e5', text: '#111114', textMuted: '#6b7280', border: '#e5e7eb' },
  { name: 'clair vert d’eau', background: '#ffffff', accent: '#2a9d8f', text: '#1f4f4a', textMuted: '#3d7a72', border: '#e5e7eb' },
  { name: 'clair jaune pâle', background: '#ffffff', accent: '#fde047', text: '#111114', textMuted: '#6b7280', border: '#e5e7eb' },
  { name: 'clair papier', background: '#faf7f0', accent: '#5fb89a', text: '#111114', textMuted: '#6b7280', border: '#e5e7eb' },
  { name: 'sombre défaut', background: '#111114', accent: '#818cf8', text: '#f5f5f7', textMuted: '#9ca3af', border: '#2a2a33' },
  { name: 'sombre vert d’eau', background: '#111114', accent: '#2dd4bf', text: '#d9f5f0', textMuted: '#7fb8ae', border: '#2a2a33' },
  { name: 'sombre gris', background: '#2b3038', accent: '#5fb89a', text: '#f5f5f7', textMuted: '#9ca3af', border: '#3a3f48' },
];

describe('userBubbleColors', () => {
  for (const c of cases) {
    it(`${c.name} : plus foncée que l'ancienne teinte et texte AA`, () => {
      const u = userBubbleColors(c);
      expect(lum(u.background)).toBeLessThan(lum(legacy(c.accent, c.background)));
      expect(contrastRatio(u.text, u.background)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(u.muted, u.background)).toBeGreaterThanOrEqual(4.5);
    });
  }
  it('clair : nettement plus foncée que la bulle de l’assistant', () => {
    for (const c of cases.slice(0, 4)) {
      expect(contrastRatio(userBubbleColors(c).background, c.background)).toBeGreaterThanOrEqual(1.3);
    }
  });
  it('suit l’accent : deux accents donnent deux teintes', () => {
    expect(userBubbleColors(cases[0]).background).not.toBe(userBubbleColors(cases[1]).background);
    expect(userBubbleColors(cases[4]).background).not.toBe(userBubbleColors(cases[5]).background);
  });
  it('couleur illisible : ancien rendu', () => {
    const u = userBubbleColors({ background: '#fff', accent: 'bleu', text: '#000', textMuted: '#333', border: '#ccc' });
    expect(u.background).toBe('bleu14');
  });
});
