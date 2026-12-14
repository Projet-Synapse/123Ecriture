// ✒️ 123ECRITURE — lib/maps/mapFloors.ts — étages d'une carte (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Une carte peut avoir plusieurs ÉTAGES (tableau facultatif « floors » :
// { id, name }, du plus bas au plus haut). Chaque objet (épingle, zone,
// chemin, pièce) porte un champ facultatif « floor » ; sans ce champ, il
// appartient au PREMIER étage. Une carte sans « floors » n'a qu'un étage
// implicite : rien ne change pour les cartes existantes. Les ouvertures
// suivent l'étage de leur pièce. (Atlas : FloorMeta, livesOnFloor.)
//
//////////////////////////////////////////////////////////////////////////////

import type { MapsFile, VaultMap } from './mapsFile';

export type MapFloor = { id: string; name: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function normalizeFloors(v: unknown): MapFloor[] | null {
  if (!Array.isArray(v)) return null;
  const seen = new Set<string>();
  const out: MapFloor[] = [];
  for (const f of v) {
    if (!isObj(f) || typeof f.id !== 'string' || !f.id || seen.has(f.id)) continue;
    seen.add(f.id);
    out.push({ ...(f as Record<string, unknown>), id: f.id, name: typeof f.name === 'string' && f.name.trim() ? f.name : 'Étage' } as MapFloor);
  }
  return out;
}

// Étage d'un objet : son champ floor s'il désigne un étage existant, sinon le premier.
export function floorOf(el: { floor?: string }, floors: readonly MapFloor[] | undefined): string | null {
  if (!floors || !floors.length) return null;
  return el.floor && floors.some((f) => f.id === el.floor) ? el.floor : floors[0].id;
}

export function onFloor<T extends { floor?: string }>(list: readonly T[], floorId: string | null, floors: readonly MapFloor[] | undefined): T[] {
  if (!floors || !floors.length || !floorId) return list.slice();
  return list.filter((el) => floorOf(el, floors) === floorId);
}

// Étage juste en dessous (filigrane), ou null.
export function floorBelow(floors: readonly MapFloor[] | undefined, floorId: string | null): string | null {
  if (!floors || !floorId) return null;
  const i = floors.findIndex((f) => f.id === floorId);
  return i > 0 ? floors[i - 1].id : null;
}

const withMap = (file: MapsFile, mapId: string, fn: (m: VaultMap) => VaultMap, now: string): MapsFile => ({ ...file, maps: file.maps.map((m) => (m.id === mapId ? { ...fn(m), updatedAt: now } : m)) });

// Premier ajout : l'étage implicite devient « Rez-de-chaussée » (id fourni)
// et les objets existants y restent (pas de champ floor = premier étage).
export function addFloor(file: MapsFile, mapId: string, floor: MapFloor, now: string, groundId = 'f-rdc'): MapsFile {
  return withMap(file, mapId, (m) => {
    const cur = m.floors && m.floors.length ? m.floors : [{ id: groundId, name: 'Rez-de-chaussée' }];
    return { ...m, floors: [...cur, floor] };
  }, now);
}

export function renameFloor(file: MapsFile, mapId: string, id: string, name: string, now: string): MapsFile {
  return withMap(file, mapId, (m) => ({ ...m, floors: (m.floors ?? []).map((f) => (f.id === id ? { ...f, name: name.trim() || f.name } : f)) }), now);
}

// Réordonner : les objets sans champ floor appartiennent au premier étage ;
// si le premier étage change, on leur écrit explicitement l'ancien premier.
function pinFirst(m: VaultMap, first: string): VaultMap {
  const fix = <T extends { floor?: string }>(l: T[] | undefined) => l?.map((el) => (el.floor ? el : { ...el, floor: first }));
  return { ...m, pins: fix(m.pins) ?? [], zones: fix(m.zones), paths: fix(m.paths), rooms: fix(m.rooms) };
}

export function moveFloor(file: MapsFile, mapId: string, id: string, dir: -1 | 1, now: string): MapsFile {
  return withMap(file, mapId, (m) => {
    const fl = (m.floors ?? []).slice();
    const i = fl.findIndex((f) => f.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= fl.length) return m;
    const base = pinFirst(m, fl[0].id);
    [fl[i], fl[j]] = [fl[j], fl[i]];
    return { ...base, floors: fl };
  }, now);
}

// Supprimer un étage supprime ses objets (confirmation demandée dans l'UI) ;
// le dernier étage ne peut pas être supprimé.
export function removeFloor(file: MapsFile, mapId: string, id: string, now: string): MapsFile {
  return withMap(file, mapId, (m) => {
    const fl = m.floors ?? [];
    if (fl.length <= 1 || !fl.some((f) => f.id === id)) return m;
    const base = pinFirst(m, fl[0].id);
    const keep = <T extends { floor?: string }>(l: T[] | undefined) => l?.filter((el) => el.floor !== id);
    const rooms = keep(base.rooms);
    const roomIds = new Set((rooms ?? []).map((r) => r.id));
    return { ...base, pins: keep(base.pins) ?? [], zones: keep(base.zones), paths: keep(base.paths), rooms, openings: m.openings?.filter((o) => roomIds.has(o.room)), floors: fl.filter((f) => f.id !== id) };
  }, now);
}

export function countOnFloor(m: VaultMap, floorId: string): number {
  const fl = m.floors;
  return [m.pins, m.zones ?? [], m.paths ?? [], m.rooms ?? []].reduce((n, l) => n + onFloor(l as { floor?: string }[], floorId, fl).length, 0);
}
