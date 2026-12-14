import { minPoints, normalizePath, normalizeRoom, normalizeZone, type MapPath, type MapRoom, type MapZone, type ShapeKind } from './mapShapes';
import { normalizeFloors, type MapFloor } from './mapFloors';
import { normalizeOpening, normalizePlan, planImageOf, type MapOpening, type MapPlan } from './mapPlan';
import { sanitizeHexColor, sanitizeIcon, sanitizeLabelMode, sanitizeShape, sanitizeSize, type LabelMode, type PinShape, type PinSize } from './mapStyle';

// ✒️ 123ECRITURE — lib/maps/mapsFile.ts — cartes du coffre et leurs épingles (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Une CARTE est une image du coffre (monde imaginaire, pas le monde réel)
// déclarée comme carte ; une ÉPINGLE est un point de cette image qui
// renvoie à une note. Tout est rangé dans `.123ecriture/maps.json`
// (caché, synchronisé, comme supertags.json) :
//
//   { "version": 1, "maps": [ { "id", "name", "image": "Cartes/monde.png",
//       "width", "height", "updatedAt",
//       "pins": [ { "id", "x": 0.42, "y": 0.37, "note": "Lieux/Port.md",
//                   "label"?, "updatedAt" } ] } ] }
//
// Pourquoi un fichier de config et pas le frontmatter : une épingle
// appartient à une CARTE (une note peut être épinglée sur plusieurs cartes,
// ou à plusieurs endroits) ; déplacer une épingle ne réécrit aucune note
// (aucun conflit de synchro sur le texte, aucune date de modification
// changée) ; et la carte s'affiche sans relire le coffre.
// Coordonnées RELATIVES à l'image (0..1) : changer la résolution de
// l'image (même dessin) ne décale pas les épingles.
//
// SOMMAIRE :
//   1. Types et constantes
//   2. Lecture tolérante / écriture stable
//   3. Opérations (cartes, épingles)
//   4. Fusion de synchro sans base commune
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Types et constantes //////////////////////////////////////////////

export const MAPS_PATH = '.123ecriture/maps.json';
export const MAPS_VERSION = 1;

// Apparence (facultative, rétrocompatible) : icon (emoji), color (#hex,
// sinon couleur du supertag), shape, size, labelMode.
// floor (facultatif) : étage de l'objet (lib/maps/mapFloors.ts).
export type MapPin = { floor?: string; id: string; x: number; y: number; note: string; label?: string; icon?: string; color?: string; shape?: PinShape; size?: PinSize; labelMode?: LabelMode; updatedAt?: string };
// plan (facultatif) : carte dessinée sans image (lib/maps/mapPlan.ts) ;
// son image vaut alors « plan:<id> ».
export type VaultMap = { id: string; name: string; image: string; width?: number; height?: number; updatedAt?: string; pins: MapPin[]; zones?: MapZone[]; paths?: MapPath[]; rooms?: MapRoom[]; openings?: MapOpening[]; plan?: MapPlan; floors?: MapFloor[] };
export type MapsFile = { version: number; maps: VaultMap[] };

export const EMPTY_MAPS: MapsFile = { version: MAPS_VERSION, maps: [] };

//////// 2. Lecture tolérante / écriture stable ///////////////////////////////

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

function normalizePin(v: unknown): MapPin | null {
  if (!isObj(v) || typeof v.id !== 'string' || !v.id || typeof v.note !== 'string') return null;
  const x = Number(v.x);
  const y = Number(v.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  // Clés inconnues conservées (version future de l'app).
  const out: MapPin = { ...(v as Record<string, unknown>), id: v.id, x: clamp01(x), y: clamp01(y), note: v.note } as MapPin;
  if (typeof v.label !== 'string' || !v.label.trim()) delete out.label;
  const style: [keyof MapPin, unknown][] = [['icon', sanitizeIcon(v.icon)], ['color', sanitizeHexColor(v.color)], ['shape', sanitizeShape(v.shape)], ['size', sanitizeSize(v.size)], ['labelMode', sanitizeLabelMode(v.labelMode)]];
  for (const [k, val] of style) {
    if (val === undefined) delete (out as Record<string, unknown>)[k];
    else (out as Record<string, unknown>)[k] = val;
  }
  return out;
}

function normalizeMap(v: unknown): VaultMap | null {
  if (!isObj(v) || typeof v.id !== 'string' || !v.id || typeof v.image !== 'string' || !v.image) return null;
  const pins = Array.isArray(v.pins) ? v.pins.map(normalizePin).filter((p): p is MapPin => p !== null) : [];
  const name = typeof v.name === 'string' && v.name.trim() ? v.name : baseName(v.image);
  const out = { ...(v as Record<string, unknown>), id: v.id, name, image: v.image, pins } as VaultMap;
  // Zones et chemins : facultatifs (absents tant qu'on n'en dessine pas).
  if (Array.isArray(v.zones)) out.zones = v.zones.map(normalizeZone).filter((z): z is MapZone => z !== null);
  else delete out.zones;
  if (Array.isArray(v.paths)) out.paths = v.paths.map(normalizePath).filter((p): p is MapPath => p !== null);
  else delete out.paths;
  if (Array.isArray(v.rooms)) out.rooms = v.rooms.map(normalizeRoom).filter((r): r is MapRoom => r !== null);
  else delete out.rooms;
  if (Array.isArray(v.openings)) out.openings = v.openings.map(normalizeOpening).filter((o): o is MapOpening => o !== null);
  else delete out.openings;
  const floors = normalizeFloors(v.floors);
  if (floors && floors.length) out.floors = floors;
  else delete out.floors;
  const plan = normalizePlan(v.plan);
  if (plan) out.plan = plan;
  else delete out.plan;
  return out;
}

export function normalizeMapsFile(value: unknown): MapsFile {
  if (!isObj(value) || !Array.isArray(value.maps)) return EMPTY_MAPS;
  const seen = new Set<string>();
  const maps: VaultMap[] = [];
  for (const raw of value.maps) {
    const m = normalizeMap(raw);
    if (!m || seen.has(m.id)) continue;
    seen.add(m.id);
    maps.push(m);
  }
  return { ...(value as Record<string, unknown>), version: typeof value.version === 'number' ? value.version : MAPS_VERSION, maps } as MapsFile;
}

export function parseMapsText(text: string | null | undefined): { file: MapsFile; ok: boolean } {
  if (text === null || text === undefined || text.trim() === '') return { file: EMPTY_MAPS, ok: true };
  try {
    const v = JSON.parse(text) as unknown;
    if (!isObj(v) || !Array.isArray(v.maps)) return { file: EMPTY_MAPS, ok: false };
    return { file: normalizeMapsFile(v), ok: true };
  } catch {
    return { file: EMPTY_MAPS, ok: false };
  }
}

export function serializeMapsFile(file: MapsFile): string {
  return JSON.stringify(file, null, 2) + '\n';
}

export function baseName(relPath: string): string {
  const f = relPath.split('/').pop() ?? relPath;
  return f.replace(/\.[^.]+$/, '');
}

//////// 3. Opérations (cartes, épingles) ///////////////////////////////////////

const touch = <T extends { updatedAt?: string }>(o: T, now: string): T => ({ ...o, updatedAt: now });

export function addMap(file: MapsFile, map: { id: string; name: string; image: string; width?: number; height?: number }, now: string): MapsFile {
  if (file.maps.some((m) => m.image === map.image)) throw new Error('Cette image est déjà une carte.');
  const name = map.name.trim() || baseName(map.image);
  return { ...file, maps: [...file.maps, { ...map, name, pins: [], updatedAt: now }] };
}

// Plan vierge : aucune image, une taille logique (unités).
export function addPlanMap(file: MapsFile, map: { id: string; name: string; width: number; height: number }, now: string): MapsFile {
  const plan = normalizePlan({ width: map.width, height: map.height }) as MapPlan;
  return { ...file, maps: [...file.maps, { id: map.id, name: map.name.trim() || 'Plan', image: planImageOf(map.id), plan, pins: [], updatedAt: now }] };
}

export function updateMap(file: MapsFile, id: string, patch: Partial<Pick<VaultMap, 'name' | 'width' | 'height' | 'plan'>>, now: string): MapsFile {
  return { ...file, maps: file.maps.map((m) => (m.id === id ? touch({ ...m, ...patch, name: (patch.name ?? m.name).trim() || m.name }, now) : m)) };
}

// Retirer une carte ne supprime ni l'image ni les notes.
export function removeMap(file: MapsFile, id: string): MapsFile {
  return { ...file, maps: file.maps.filter((m) => m.id !== id) };
}

export function addPin(file: MapsFile, mapId: string, pin: Omit<MapPin, 'updatedAt'>, now: string): MapsFile {
  const p = { ...pin, x: clamp01(pin.x), y: clamp01(pin.y), updatedAt: now };
  return { ...file, maps: file.maps.map((m) => (m.id === mapId ? touch({ ...m, pins: [...m.pins, p] }, now) : m)) };
}

// Un champ facultatif mis à undefined est RETIRÉ (« Auto »).
function dropUndefined<T extends object>(o: T): T {
  for (const k of Object.keys(o)) if ((o as Record<string, unknown>)[k] === undefined) delete (o as Record<string, unknown>)[k];
  return o;
}

export function updatePin(file: MapsFile, mapId: string, pinId: string, patch: Partial<Omit<MapPin, 'id'>>, now: string): MapsFile {
  return {
    ...file,
    maps: file.maps.map((m) =>
      m.id !== mapId
        ? m
        : touch({ ...m, pins: m.pins.map((p) => (p.id === pinId ? touch(dropUndefined({ ...p, ...patch, x: clamp01(patch.x ?? p.x), y: clamp01(patch.y ?? p.y) }), now) : p)) }, now),
    ),
  };
}

export function removePin(file: MapsFile, mapId: string, pinId: string, now: string): MapsFile {
  return { ...file, maps: file.maps.map((m) => (m.id === mapId ? touch({ ...m, pins: m.pins.filter((p) => p.id !== pinId) }, now) : m)) };
}

//////// 4. Fusion de synchro sans base commune ///////////////////////////////

// Pas de base fiable : union par carte, et pour une même carte union des
// épingles par id ; pour un même élément, le plus récemment modifié gagne
// (`updatedAt`), sinon le côté `newer`. Une épingle supprimée sur un
// appareil peut revenir, mais rien n'est perdu (même règle que supertags).
const stamp = (o: { updatedAt?: string }) => (o.updatedAt ? Date.parse(o.updatedAt) : NaN);
function pick<T extends { updatedAt?: string }>(l: T, r: T, newer: 'local' | 'remote'): T {
  const tl = stamp(l);
  const tr = stamp(r);
  if (Number.isFinite(tl) && Number.isFinite(tr) && tl !== tr) return tl > tr ? l : r;
  return newer === 'local' ? l : r;
}
function unionById<T extends { id: string; updatedAt?: string }>(local: T[], remote: T[], newer: 'local' | 'remote', mergeItem?: (l: T, r: T, w: T) => T): T[] {
  const lById = new Map(local.map((x) => [x.id, x]));
  const done = new Set<string>();
  const out: T[] = [];
  for (const r of remote) {
    done.add(r.id);
    const l = lById.get(r.id);
    if (!l) out.push(r);
    else {
      const w = pick(l, r, newer);
      out.push(mergeItem ? mergeItem(l, r, w) : w);
    }
  }
  for (const l of local) if (!done.has(l.id)) out.push(l);
  return out;
}

export function mergeMapsWithoutBase(localText: string, remoteText: string, newer: 'local' | 'remote'): string | null {
  const l = parseMapsText(localText);
  const r = parseMapsText(remoteText);
  if (!l.ok || !r.ok) return null;
  const maps = unionById(l.file.maps, r.file.maps, newer, (lm, rm, w) => {
    const m: VaultMap = { ...w, pins: unionById(lm.pins, rm.pins, newer) };
    if (lm.zones || rm.zones) m.zones = unionById(lm.zones ?? [], rm.zones ?? [], newer);
    if (lm.paths || rm.paths) m.paths = unionById(lm.paths ?? [], rm.paths ?? [], newer);
    if (lm.rooms || rm.rooms) m.rooms = unionById(lm.rooms ?? [], rm.rooms ?? [], newer);
    if (lm.openings || rm.openings) m.openings = unionById(lm.openings ?? [], rm.openings ?? [], newer);
    return m;
  });
  const winner = newer === 'local' ? l.file : r.file;
  return serializeMapsFile({ ...winner, maps });
}

//////// Zones et chemins ////////////////////////////////////////////////////
type Shape<K extends ShapeKind> = K extends 'zones' ? MapZone : K extends 'rooms' ? MapRoom : MapPath;

export function shapesOf<K extends ShapeKind>(m: VaultMap, kind: K): Shape<K>[] {
  return ((kind === 'zones' ? m.zones : kind === 'rooms' ? m.rooms : m.paths) ?? []) as Shape<K>[];
}

function withShapes<K extends ShapeKind>(file: MapsFile, mapId: string, kind: K, fn: (list: Shape<K>[]) => Shape<K>[], now: string): MapsFile {
  return { ...file, maps: file.maps.map((m) => (m.id === mapId ? touch({ ...m, [kind]: fn(shapesOf(m, kind)) }, now) : m)) };
}

export function addShape<K extends ShapeKind>(file: MapsFile, mapId: string, kind: K, shape: Shape<K>, now: string): MapsFile {
  if (shape.points.length < minPoints(kind)) return file;
  return withShapes(file, mapId, kind, (l) => [...l.filter((x) => x.id !== shape.id), touch(shape, now)], now);
}

export function updateShape<K extends ShapeKind>(file: MapsFile, mapId: string, kind: K, id: string, patch: Partial<Omit<Shape<K>, 'id'>>, now: string): MapsFile {
  return withShapes(
    file,
    mapId,
    kind,
    (l) =>
      l.map((x) => {
        if (x.id !== id) return x;
        const next = dropUndefined({ ...x, ...patch } as Shape<K>);
        if (next.points.length < minPoints(kind)) return x;
        next.points = next.points.map(([px, py]) => [clamp01(px), clamp01(py)]);
        return touch(next, now);
      }),
    now,
  );
}

export function removeShape(file: MapsFile, mapId: string, kind: ShapeKind, id: string, now: string): MapsFile {
  return withShapes(file, mapId, kind, (l) => l.filter((x) => x.id !== id), now);
}

//////// Ouvertures (portes, fenêtres) /////////////////////////////////////////
export function setOpenings(file: MapsFile, mapId: string, fn: (list: MapOpening[]) => MapOpening[], now: string): MapsFile {
  return { ...file, maps: file.maps.map((m) => (m.id === mapId ? touch({ ...m, openings: fn(m.openings ?? []) }, now) : m)) };
}
export function addOpening(file: MapsFile, mapId: string, op: MapOpening, now: string): MapsFile {
  return setOpenings(file, mapId, (l) => [...l.filter((o) => o.id !== op.id), touch(op, now)], now);
}
export function updateOpening(file: MapsFile, mapId: string, id: string, patch: Partial<Omit<MapOpening, 'id'>>, now: string): MapsFile {
  return setOpenings(file, mapId, (l) => l.map((o) => (o.id === id ? touch(dropUndefined({ ...o, ...patch, t: Math.min(1, Math.max(0, patch.t ?? o.t)) }), now) : o)), now);
}
export function removeOpening(file: MapsFile, mapId: string, id: string, now: string): MapsFile {
  return setOpenings(file, mapId, (l) => l.filter((o) => o.id !== id), now);
}
// Supprimer une pièce retire aussi les portes et fenêtres de ses murs.
export function removeShapeWithOpenings(file: MapsFile, mapId: string, roomId: string, now: string): MapsFile {
  return setOpenings(removeShape(file, mapId, 'rooms', roomId, now), mapId, (l) => l.filter((o) => o.room !== roomId), now);
}
