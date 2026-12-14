import { describe, expect, it } from 'vitest';

import { addFloor, countOnFloor, floorBelow, floorOf, moveFloor, normalizeFloors, onFloor, removeFloor, renameFloor } from './mapFloors';
import { normalizeMapsFile, serializeMapsFile, type MapsFile } from './mapsFile';

const T = '2026-12-14T10:00:00.000Z';
const base = (): MapsFile => ({ version: 1, maps: [{ id: 'm', name: 'M', image: 'plan:m', plan: { width: 1000, height: 1000 }, pins: [{ id: 'p', x: 0.1, y: 0.1, note: 'a.md' }], rooms: [{ id: 'r', points: [[0, 0], [0.1, 0], [0.1, 0.1]] }], openings: [{ id: 'o', room: 'r', edge: 0, t: 0.5, width: 50, type: 'door' }] }] });

describe('étages', () => {
  it('sans étages : un étage implicite, rien ne change', () => {
    const m = base().maps[0];
    expect(floorOf(m.pins[0], m.floors)).toBeNull();
    expect(onFloor(m.pins, null, m.floors)).toHaveLength(1);
  });

  it('ajouter : l’existant reste au rez-de-chaussée ; filtre par étage ; filigrane', () => {
    const f = addFloor(base(), 'm', { id: 'f1', name: '1er étage' }, T);
    const m = f.maps[0];
    expect(m.floors).toEqual([{ id: 'f-rdc', name: 'Rez-de-chaussée' }, { id: 'f1', name: '1er étage' }]);
    expect(floorOf(m.pins[0], m.floors)).toBe('f-rdc');
    expect(onFloor(m.pins, 'f1', m.floors)).toHaveLength(0);
    expect(floorBelow(m.floors, 'f1')).toBe('f-rdc');
    expect(floorBelow(m.floors, 'f-rdc')).toBeNull();
    expect(normalizeMapsFile(JSON.parse(serializeMapsFile(f)))).toEqual(f);
    expect(renameFloor(f, 'm', 'f1', ' Grenier ', T).maps[0].floors![1].name).toBe('Grenier');
  });

  it('réordonner garde chaque objet à son étage', () => {
    const f = addFloor(base(), 'm', { id: 'f1', name: '1er' }, T);
    const g = moveFloor(f, 'm', 'f1', -1, T);
    const m = g.maps[0];
    expect(m.floors!.map((x) => x.id)).toEqual(['f1', 'f-rdc']);
    expect(floorOf(m.pins[0], m.floors)).toBe('f-rdc');
    expect(countOnFloor(m, 'f1')).toBe(0);
  });

  it('supprimer un étage supprime ses objets et les portes de ses pièces ; jamais le dernier', () => {
    const f = addFloor(base(), 'm', { id: 'f1', name: '1er' }, T);
    const g = removeFloor(f, 'm', 'f-rdc', T).maps[0];
    expect(g.floors).toEqual([{ id: 'f1', name: '1er' }]);
    expect(g.pins).toHaveLength(0);
    expect(g.rooms).toHaveLength(0);
    expect(g.openings).toHaveLength(0);
    const h = removeFloor({ version: 1, maps: [g] }, 'm', 'f1', T).maps[0];
    expect(h.floors).toHaveLength(1);
  });

  it('lecture tolérante', () => {
    expect(normalizeFloors('x')).toBeNull();
    expect(normalizeFloors([{ id: 'a' }, { id: 'a', name: 'b' }, 3])).toEqual([{ id: 'a', name: 'Étage' }]);
  });
});
