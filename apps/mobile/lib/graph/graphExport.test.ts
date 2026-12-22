import { describe, expect, it } from 'vitest';

import { buildGraphSvg, escapeXml, EXPORT_MARGIN, exportFileName } from './graphExport';

describe('buildGraphSvg', () => {
  const base = { background: '#ffffff', textColor: '#111111' };

  it('graphe vide : SVG valide', () => {
    const { svg, width, height } = buildGraphSvg({ ...base, nodes: [], edges: [] });
    expect(svg.startsWith('<?xml')).toBe(true);
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg.trim().endsWith('</svg>')).toBe(true);
    expect(width).toBe(2 * EXPORT_MARGIN);
    expect(height).toBe(2 * EXPORT_MARGIN);
  });

  it('cadre recalé sur le contenu (coordonnées négatives comprises)', () => {
    const { svg, width } = buildGraphSvg({
      ...base,
      nodes: [
        { x: -100, y: -50, r: 5, shape: 'circle', fill: '#f00' },
        { x: 100, y: 50, r: 5, shape: 'circle', fill: '#0f0' },
      ],
      edges: [{ x1: -100, y1: -50, x2: 100, y2: 50, width: 1, opacity: 0.5, color: '#c98a9a' }],
    });
    expect(width).toBe(200 + 10 + 2 * EXPORT_MARGIN);
    const cx = [...svg.matchAll(/<circle cx="([-\d.]+)"/g)].map((m) => Number(m[1]));
    expect(Math.min(...cx)).toBe(EXPORT_MARGIN + 5);
    expect(svg).toContain('<line x1="29"');
  });

  it('formes, opacité, contour, épingle, étiquette en gras', () => {
    const { svg } = buildGraphSvg({
      ...base,
      edges: [],
      nodes: [{ x: 0, y: 0, r: 10, shape: 'star', fill: '#00f', opacity: 0.15, label: 'Étoile', bold: true, pinned: true, stroke: '#ff0', strokeWidth: 3 }],
    });
    expect(svg).toMatch(/<polygon points="[^"]+" fill="#00f" stroke="#ff0" stroke-width="3" opacity="0.15"\/>/);
    expect((svg.match(/<polygon points="([^"]+)"/)?.[1] ?? '').split(' ')).toHaveLength(10);
    expect(svg).toContain('📌');
    expect(svg).toContain('font-weight="bold"');
    expect(svg).toContain('>Étoile</text>');
  });

  it('échappe les noms de notes', () => {
    const { svg } = buildGraphSvg({ ...base, edges: [], nodes: [{ x: 0, y: 0, r: 3, shape: 'circle', fill: '#000', label: 'A < B & "C"' }] });
    expect(svg).toContain('A &lt; B &amp; &quot;C&quot;');
    expect(escapeXml("l'été")).toBe('l&apos;été');
  });
});

describe('exportFileName', () => {
  it('date et heure locales', () => {
    expect(exportFileName(new Date(2026, 11, 8, 9, 5), 'svg')).toBe('graphe-2026-12-08-09h05.svg');
    expect(exportFileName(new Date(2026, 0, 1, 23, 59), 'png')).toBe('graphe-2026-01-01-23h59.png');
  });
});


describe('export SVG avec noms de liens', () => {
  it('dessine une pilule lisible et échappée XML au milieu d’un lien nommé', () => {
    const { svg } = buildGraphSvg({
      background: '#ffffff',
      textColor: '#111111',
      nodes: [
        { x: 0, y: 0, r: 6, shape: 'circle', fill: '#e5484d', label: 'A' },
        { x: 100, y: 0, r: 6, shape: 'circle', fill: '#3e8fd6', label: 'B' },
      ],
      edges: [
        { x1: 0, y1: 0, x2: 100, y2: 0, width: 1.5, opacity: 0.55, color: '#c98a9a', label: 'frère & allié' },
      ],
    });
    expect(svg).toContain('frère &amp; allié');
    expect(svg).toContain('<rect ');
  });
});
