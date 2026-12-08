// ✒️ 123ECRITURE — lib/graph/graphShapes.ts — formes des nœuds de la vue graphique
//////////////////////////////////////////////////////////////////////////////
//
// Les formes disponibles (cercle, carré, losange, triangle, hexagone,
// étoile), leur tracé (liste de sommets, pour `<Polygon>` de
// react-native-svg) et la lecture tolérante d'un nom de forme (français ou
// anglais, accents et casse ignorés) — pour la propriété `forme` / `shape`
// du frontmatter d'une note comme pour les préférences.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN), testé dans graphShapes.test.ts.
//   • Tout tracé tient dans le cercle de rayon `r` centré en (cx, cy) : à
//     rayon égal, toutes les formes occupent à peu près la même place (et le
//     test de survol/appui par distance reste valable pour toutes).
//   • Le cercle n'a pas de sommets : le dessin utilise `<Circle>`.
//
//////////////////////////////////////////////////////////////////////////////

export const NODE_SHAPES = ['circle', 'square', 'diamond', 'triangle', 'hexagon', 'star'] as const;
export type NodeShape = (typeof NODE_SHAPES)[number];

export const DEFAULT_NODE_SHAPE: NodeShape = 'circle';

export const SHAPE_LABELS: Record<NodeShape, string> = {
  circle: 'Cercle',
  square: 'Carré',
  diamond: 'Losange',
  triangle: 'Triangle',
  hexagon: 'Hexagone',
  star: 'Étoile',
};

export const SHAPE_GLYPHS: Record<NodeShape, string> = {
  circle: '●',
  square: '■',
  diamond: '◆',
  triangle: '▲',
  hexagon: '⬢',
  star: '★',
};

export function isNodeShape(value: unknown): value is NodeShape {
  return typeof value === 'string' && (NODE_SHAPES as readonly string[]).includes(value);
}

const ALIASES: Record<string, NodeShape> = {
  circle: 'circle',
  cercle: 'circle',
  rond: 'circle',
  disque: 'circle',
  round: 'circle',
  square: 'square',
  carre: 'square',
  diamond: 'diamond',
  losange: 'diamond',
  rhombus: 'diamond',
  triangle: 'triangle',
  hexagon: 'hexagon',
  hexagone: 'hexagon',
  star: 'star',
  etoile: 'star',
};

// « Carré », « carre », " STAR " → forme ; tout le reste → null.
export function parseNodeShape(value: unknown): NodeShape | null {
  if (typeof value !== 'string') return null;
  const key = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  return ALIASES[key] ?? null;
}

// Propriétés du frontmatter lues pour la forme d'une note.
export const SHAPE_PROPERTY_KEYS = ['forme', 'shape'] as const;

export function shapeFromProperties(properties: Record<string, unknown> | undefined): NodeShape | null {
  if (!properties) return null;
  for (const key of SHAPE_PROPERTY_KEYS) {
    const found = Object.keys(properties).find((k) => k.toLowerCase() === key);
    if (found) {
      const shape = parseNodeShape(properties[found]);
      if (shape) return shape;
    }
  }
  return null;
}

// Sommets d'un polygone régulier (ou en étoile) inscrit dans le cercle de
// rayon r. null pour le cercle.
export function shapeVertices(shape: NodeShape, cx: number, cy: number, r: number): [number, number][] | null {
  const ring = (count: number, startAngle: number, radius = r): [number, number][] =>
    Array.from({ length: count }, (_, i) => {
      const a = startAngle + (i * 2 * Math.PI) / count;
      return [cx + radius * Math.cos(a), cy + radius * Math.sin(a)] as [number, number];
    });
  switch (shape) {
    case 'circle':
      return null;
    case 'square': {
      // Coins sur le cercle : demi-côté = r / √2.
      const h = r * Math.SQRT1_2;
      return [
        [cx - h, cy - h],
        [cx + h, cy - h],
        [cx + h, cy + h],
        [cx - h, cy + h],
      ];
    }
    case 'diamond':
      return ring(4, -Math.PI / 2);
    case 'triangle':
      return ring(3, -Math.PI / 2);
    case 'hexagon':
      return ring(6, 0);
    case 'star': {
      const pts: [number, number][] = [];
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const radius = i % 2 === 0 ? r : r * 0.45;
        pts.push([cx + radius * Math.cos(a), cy + radius * Math.sin(a)]);
      }
      return pts;
    }
  }
}

export function verticesToPoints(vertices: readonly (readonly [number, number])[]): string {
  return vertices.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
}
