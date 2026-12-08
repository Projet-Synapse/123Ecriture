import { describe, expect, it } from 'vitest';

import {
  NODE_SHAPES,
  isNodeShape,
  parseNodeShape,
  shapeFromProperties,
  shapeVertices,
  verticesToPoints,
} from './graphShapes';

describe('formes', () => {
  it('chaque forme à sommets tient dans le cercle du rayon demandé', () => {
    for (const shape of NODE_SHAPES) {
      const vertices = shapeVertices(shape, 100, 50, 10);
      if (shape === 'circle') {
        expect(vertices).toBeNull();
        continue;
      }
      expect(vertices && vertices.length).toBeGreaterThanOrEqual(3);
      for (const [x, y] of vertices ?? []) {
        expect(Math.hypot(x - 100, y - 50)).toBeLessThanOrEqual(10 + 1e-9);
        expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
      }
    }
  });

  it('nombre de sommets attendu', () => {
    expect(shapeVertices('square', 0, 0, 5)).toHaveLength(4);
    expect(shapeVertices('diamond', 0, 0, 5)).toHaveLength(4);
    expect(shapeVertices('triangle', 0, 0, 5)).toHaveLength(3);
    expect(shapeVertices('hexagon', 0, 0, 5)).toHaveLength(6);
    expect(shapeVertices('star', 0, 0, 5)).toHaveLength(10);
  });

  it('rayon nul : aucun résultat non fini', () => {
    for (const shape of NODE_SHAPES) {
      for (const [x, y] of shapeVertices(shape, 1, 2, 0) ?? []) {
        expect(x).toBe(1);
        expect(y).toBe(2);
      }
    }
  });

  it('points SVG', () => {
    expect(verticesToPoints([[1, 2], [3.456, 4]])).toBe('1.00,2.00 3.46,4.00');
  });
});

describe('lecture des noms de forme', () => {
  it('français, anglais, accents et casse tolérés', () => {
    expect(parseNodeShape('Carré')).toBe('square');
    expect(parseNodeShape(' ÉTOILE ')).toBe('star');
    expect(parseNodeShape('hexagon')).toBe('hexagon');
    expect(parseNodeShape('Losange')).toBe('diamond');
    expect(parseNodeShape('rond')).toBe('circle');
  });

  it('valeurs inconnues ou de mauvais type : null', () => {
    expect(parseNodeShape('pentagone')).toBeNull();
    expect(parseNodeShape('')).toBeNull();
    expect(parseNodeShape(42)).toBeNull();
    expect(parseNodeShape(undefined)).toBeNull();
    expect(isNodeShape('star')).toBe(true);
    expect(isNodeShape('Star')).toBe(false);
  });

  it('propriété forme ou shape du frontmatter (clé insensible à la casse)', () => {
    expect(shapeFromProperties({ forme: 'triangle' })).toBe('triangle');
    expect(shapeFromProperties({ Shape: 'Star' })).toBe('star');
    expect(shapeFromProperties({ forme: 'zzz', shape: 'square' })).toBe('square');
    expect(shapeFromProperties({ statut: 'x' })).toBeNull();
    expect(shapeFromProperties(undefined)).toBeNull();
  });
});
