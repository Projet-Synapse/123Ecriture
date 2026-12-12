import { describe, expect, it } from 'vitest';

import { centroid, distToPolyline, midpointAlong, normalizePath, normalizeZone, pointInPoly, toSvgPath } from './mapShapes';
import { addShape, mergeMapsWithoutBase, normalizeMapsFile, removeShape, serializeMapsFile, updateShape, type MapsFile } from './mapsFile';

const base = (): MapsFile => ({ version: 1, maps: [{ id: 'm', name: 'M', image: 'a.png', pins: [] }] });
const sq: [number, number][] = [[0.1, 0.1], [0.5, 0.1], [0.5, 0.5], [0.1, 0.5]];

describe('zones et chemins', () => {
  it('normalise : sommets bornés, champs invalides retirés, trop peu de sommets = ignoré', () => {
    expect(normalizeZone({ id: 'z', points: [[0, 0], [1, 0]] })).toBeNull();
    const z = normalizeZone({ id: 'z', points: [[-1, 0], [2, 0], [0.5, 0.5], ['x', 1]], color: 'bleu', opacity: 3, name: ' ' });
    expect(z).toEqual({ id: 'z', points: [[0, 0], [1, 0], [0.5, 0.5]] });
    const p = normalizePath({ id: 'p', points: [[0, 0], [1, 1]], width: 5, dash: 'dot', color: '#ABCDEF', note: 'Route.md' });
    expect(p).toMatchObject({ width: 5, dash: 'dot', color: '#abcdef', note: 'Route.md' });
    expect(normalizePath({ id: 'p', points: [[0, 0], [1, 1]], width: 99, dash: 'zigzag' })).toEqual({ id: 'p', points: [[0, 0], [1, 1]] });
  });
  it('rétrocompatible : pas de tableau zones/paths ajouté aux anciennes cartes', () => {
    const f = normalizeMapsFile(base());
    expect('zones' in f.maps[0]).toBe(false);
    expect(serializeMapsFile(f)).not.toContain('zones');
  });
  it('ajoute, modifie (sans descendre sous le minimum) et supprime', () => {
    let f = addShape(base(), 'm', 'zones', { id: 'z', points: sq }, 'T1');
    expect(f.maps[0].zones?.length).toBe(1);
    f = updateShape(f, 'm', 'zones', 'z', { name: 'Royaume', points: sq.slice(0, 2) }, 'T2');
    expect(f.maps[0].zones?.[0].points.length).toBe(4);
    f = updateShape(f, 'm', 'zones', 'z', { name: 'Royaume' }, 'T3');
    expect(f.maps[0].zones?.[0]).toMatchObject({ name: 'Royaume', updatedAt: 'T3' });
    f = updateShape(f, 'm', 'zones', 'z', { name: undefined }, 'T4');
    expect('name' in (f.maps[0].zones?.[0] ?? {})).toBe(false);
    expect(addShape(f, 'm', 'paths', { id: 'p', points: [[0, 0]] }, 'T').maps[0].paths).toBeUndefined();
    f = removeShape(f, 'm', 'zones', 'z', 'T5');
    expect(f.maps[0].zones).toEqual([]);
  });
  it('fusion sans base : union des zones et chemins par id', () => {
    const l = addShape(base(), 'm', 'zones', { id: 'z1', points: sq }, '2026-01-01');
    const r = addShape(addShape(base(), 'm', 'zones', { id: 'z2', points: sq }, '2026-01-02'), 'm', 'paths', { id: 'p1', points: [[0, 0], [1, 1]] }, '2026-01-02');
    const merged = normalizeMapsFile(JSON.parse(mergeMapsWithoutBase(serializeMapsFile(l), serializeMapsFile(r), 'remote') ?? 'null'));
    expect(merged.maps[0].zones?.map((z) => z.id).sort()).toEqual(['z1', 'z2']);
    expect(merged.maps[0].paths?.map((p) => p.id)).toEqual(['p1']);
  });
  it('géométrie (Atlas) : point dans le polygone, distance, centroïde, milieu, tracé SVG', () => {
    expect(pointInPoly(0.3, 0.3, sq)).toBe(true);
    expect(pointInPoly(0.6, 0.3, sq)).toBe(false);
    expect(distToPolyline(0.3, 0.2, [[0, 0], [1, 0]])).toBeCloseTo(0.2);
    const c = centroid(sq);
    expect(c[0]).toBeCloseTo(0.3);
    expect(c[1]).toBeCloseTo(0.3);
    expect(midpointAlong([[0, 0], [1, 0], [1, 1]])).toEqual([1, 0]);
    expect(toSvgPath([[0, 0], [0.5, 1]], 100, 10, true)).toBe('M0.0 0.0L50.0 10.0Z');
  });
});
