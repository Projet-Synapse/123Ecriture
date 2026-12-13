import { describe, expect, it } from 'vitest';

import { parseRoomName, rectFromCorners, roomFontSize, snapMove, snapPoint, visualCenter } from './mapPlan';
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
});
