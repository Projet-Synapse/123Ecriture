import { describe, expect, it } from 'vitest';

import { parseRoomName, polyArea, rectFromCorners, ROOM_SHAPES, roomFontSize, roomShapeFromCorners, snapMove, snapPoint, snapRoomToNeighbors, visualCenter, roomSnapThreshold } from './mapPlan';
import { normalizeRoom, pointInPoly } from './mapShapes';
import { addShape, mergeMapsWithoutBase, normalizeMapsFile, serializeMapsFile, shapesOf, type MapsFile } from './mapsFile';

const T = '2026-12-14T10:00:00.000Z';

describe('pièces', () => {
  it('aimantation : sommet voisin prioritaire, sinon grille', () => {
    expect(snapPoint([103, 198], [[100, 200], [300, 300]], 10, 25)).toEqual([100, 200]);
    expect(snapPoint([140, 160], [[100, 200]], 10, 25)).toEqual([150, 150]);
    expect(snapPoint([141, 162], [], 10, 0)).toEqual([141, 162]);
  });

  it('rectangle depuis deux coins, dans n’importe quel sens', () => {
    expect(rectFromCorners([300, 200], [100, 50])).toEqual([[100, 50], [300, 50], [300, 200], [100, 200]]);
  });

  it('déplacement aimanté : les murs viennent se coller au voisin', () => {
    const room: [number, number][] = [[0, 0], [100, 0], [100, 100], [0, 100]];
    const moved = snapMove(room, 196, 3, [[200, 0], [300, 0]], 12, 25);
    expect(moved[0]).toEqual([200, 0]);
    expect(snapMove(room, 37, 12, [], 12, 25)[0]).toEqual([25, 0]);
  });

  it('centre visuel : toujours dans la pièce, même en L ; taille du nom adaptée', () => {
    const L: [number, number][] = [[0, 0], [100, 0], [100, 20], [20, 20], [20, 100], [0, 100]];
    const c = visualCenter(L);
    expect(pointInPoly(c.x, c.y, L)).toBe(true);
    expect(c.r).toBeGreaterThan(5);
    const sq = visualCenter([[0, 0], [200, 0], [200, 100], [0, 100]]);
    expect(sq.x).toBeCloseTo(100, 0);
    expect(sq.y).toBeCloseTo(50, 0);
    expect(sq.r).toBeCloseTo(50, 0);
    expect(roomFontSize('Salon', sq.r, 200)).toBeLessThanOrEqual(45);
    expect(roomFontSize('Un nom de pièce très très long', sq.r, 200)).toBeLessThan(roomFontSize('Salon', sq.r, 200));
  });

  it('nom en [[lien]] : affiché sans crochets, alias respecté', () => {
    expect(parseRoomName('Cuisine')).toEqual({ label: 'Cuisine', target: null });
    expect(parseRoomName('[[Lieux/Grande salle]]')).toEqual({ label: 'Grande salle', target: 'Lieux/Grande salle' });
    expect(parseRoomName(' [[Bibliothèque|Biblio]] ')).toEqual({ label: 'Biblio', target: 'Bibliothèque' });
    expect(parseRoomName('[[]]').target).toBeNull();
  });

  it('maps.json : pièces facultatives, normalisées et fusionnées par id', () => {
    expect(normalizeRoom({ id: 'r', points: [[0, 0], [1, 0]] })).toBeNull();
    expect(normalizeRoom({ id: 'r', points: [[0, 0], [1, 0], [1, 1]], wallColor: 'noir', wallWidth: 99, color: '#ABCDEF' })).toEqual({ id: 'r', points: [[0, 0], [1, 0], [1, 1]], color: '#abcdef' });
    const base: MapsFile = { version: 1, maps: [{ id: 'm', name: 'M', image: 'plan:m', plan: { width: 1000, height: 1000 }, pins: [] }] };
    const a = addShape(base, 'm', 'rooms', { id: 'r1', points: [[0, 0], [0.1, 0], [0.1, 0.1]], name: '[[Salon]]' }, T);
    expect(shapesOf(a.maps[0], 'rooms')).toHaveLength(1);
    expect(normalizeMapsFile(JSON.parse(serializeMapsFile(a)))).toEqual(a);
    const b = addShape(base, 'm', 'rooms', { id: 'r2', points: [[0.5, 0.5], [0.6, 0.5], [0.6, 0.6]] }, T);
    const merged = normalizeMapsFile(JSON.parse(mergeMapsWithoutBase(serializeMapsFile(a), serializeMapsFile(b), 'local')!));
    expect(shapesOf(merged.maps[0], 'rooms').map((r) => r.id).sort()).toEqual(['r1', 'r2']);
  });

  it('formes de pièces : géométries valides, normalisables et centre visuel intérieur', () => {
    const dragShapes = ROOM_SHAPES.filter((s) => s.drag);
    expect(dragShapes.length).toBeGreaterThanOrEqual(6);
    for (const spec of dragShapes) {
      if (spec.id === 'polygon') continue;
      const pts = roomShapeFromCorners([0.2, 0.3], [0.6, 0.7], spec.id);
      const rev = roomShapeFromCorners([0.6, 0.7], [0.2, 0.3], spec.id);
      expect(pts).toEqual(rev);
      expect(pts.length).toBeGreaterThanOrEqual(3);
      expect(polyArea(pts)).toBeGreaterThan(0.01);
      const norm = normalizeRoom({ id: 'room-' + spec.id, points: pts });
      expect(norm).not.toBeNull();
      expect(norm!.points).toHaveLength(pts.length);
      const vc = visualCenter(pts);
      expect(pointInPoly(vc.x, vc.y, pts)).toBe(true);
    }
  });

  it('aimantation post-tracé : collage bord-à-bord horizontal/vertical, alignement et coin', () => {
    const a: [number, number][] = [[100, 100], [200, 100], [200, 200], [100, 200]];
    // À droite avec léger décalage Y → collage bord gauche sur bord droit + alignement haut
    const right: [number, number][] = [[214, 106], [314, 106], [314, 206], [214, 206]];
    expect(snapRoomToNeighbors(right, [a], 30)).toEqual([[200, 100], [300, 100], [300, 200], [200, 200]]);

    // En dessous avec léger décalage X → collage haut sur bas + alignement gauche
    const below: [number, number][] = [[108, 218], [208, 218], [208, 318], [108, 318]];
    expect(snapRoomToNeighbors(below, [a], 30)).toEqual([[100, 200], [200, 200], [200, 300], [100, 300]]);

    // Coin entre deux pièces voisines (X indépendant de Y)
    const topRight: [number, number][] = [[200, 0], [300, 0], [300, 100], [200, 100]];
    const corner: [number, number][] = [[212, 110], [312, 110], [312, 190], [212, 190]];
    expect(snapRoomToNeighbors(corner, [a, topRight], 30)).toEqual([[200, 100], [300, 100], [300, 180], [200, 180]]);

    // Léger recouvrement involontaire → repoussé proprement bord-à-bord
    const slightOverlap: [number, number][] = [[194, 100], [294, 100], [294, 200], [194, 200]];
    expect(snapRoomToNeighbors(slightOverlap, [a], 30)).toEqual([[200, 100], [300, 100], [300, 200], [200, 200]]);

    // Trop loin → aucune aimantation
    const far: [number, number][] = [[350, 350], [450, 350], [450, 450], [350, 450]];
    expect(snapRoomToNeighbors(far, [a], 30)).toEqual(far);

    // Déjà collée sur un bord (delta = 0) : reste collée au lieu d'être tirée vers un voisin plus loin
    const c: [number, number][] = [[315, 100], [415, 100], [415, 200], [315, 200]];
    const flushLeft: [number, number][] = [[200, 105], [300, 105], [300, 205], [200, 205]];
    expect(snapRoomToNeighbors(flushLeft, [a, c], 30)).toEqual([[200, 100], [300, 100], [300, 200], [200, 200]]);

    // Bornes du plan respectées (ne sort pas du cadre)
    const nearEdge: [number, number][] = [[0, 100], [100, 100], [100, 200], [0, 200]];
    const leftOfEdge: [number, number][] = [[5, 100], [105, 100], [105, 200], [5, 200]];
    const snapped = snapRoomToNeighbors(leftOfEdge, [nearEdge], 30, { width: 1000, height: 1000 });
    expect(Math.min(...snapped.map((p) => p[0]))).toBeGreaterThanOrEqual(0);
  });
});

describe('portée de l’aimantation entre pièces', () => {
  it('un peu moins d’une case, plus large qu’avant (12,5 → 20 pour une grille de 25)', () => {
    expect(roomSnapThreshold(25)).toBe(20);
    expect(roomSnapThreshold(10)).toBe(16);
    expect(roomSnapThreshold(50)).toBe(40);
  });

  it('déplacement : collage bord-à-bord à 18 unités, là où l’ancienne portée (12,5) ne prenait pas', () => {
    const a: [number, number][] = [[100, 100], [200, 100], [200, 200], [100, 200]];
    const moved: [number, number][] = [[218, 130], [318, 130], [318, 230], [218, 230]];
    expect(snapRoomToNeighbors(moved, [a], 12.5)).toEqual(moved);
    expect(snapRoomToNeighbors(moved, [a], roomSnapThreshold(25))).toEqual([[200, 130], [300, 130], [300, 230], [200, 230]]);
    const far: [number, number][] = [[225, 130], [325, 130], [325, 230], [225, 230]];
    expect(snapRoomToNeighbors(far, [a], roomSnapThreshold(25))).toEqual(far);
  });
});
