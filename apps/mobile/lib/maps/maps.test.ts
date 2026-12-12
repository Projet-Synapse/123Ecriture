import { describe, expect, it } from 'vitest';

import { isHashableRelPath } from '../sync/syncRules';
import { isStructuredConfigFile, mergeConfigJson } from '../sync/configMerge';
import { validateConfigText } from '../sync/configGuard';
import { addMap, addPin, EMPTY_MAPS, MAPS_PATH, mergeMapsWithoutBase, parseMapsText, removeMap, removePin, serializeMapsFile, updatePin, type MapsFile } from './mapsFile';
import { createMapsStore } from './mapsStore';
import { clampView, fitView, panView, pickLevel, scaleBounds, stepView, toRelative, toScreen, zoomViewAt } from './mapViewport';

const T = '2026-12-12T10:00:00.000Z';
const T2 = '2026-12-12T11:00:00.000Z';
const sample = (): MapsFile => addPin(addMap(EMPTY_MAPS, { id: 'm1', name: 'Monde', image: 'Cartes/monde.png', width: 8000, height: 6000 }, T), 'm1', { id: 'p1', x: 0.5, y: 0.25, note: 'Lieux/Port.md' }, T);

describe('maps.json', () => {
  it('lecture tolérante, écriture stable, clés inconnues conservées', () => {
    const f = sample();
    const text = serializeMapsFile(f);
    expect(parseMapsText(text).file).toEqual(f);
    expect(parseMapsText(null)).toEqual({ file: EMPTY_MAPS, ok: true });
    expect(parseMapsText('{cassé').ok).toBe(false);
    const extra = parseMapsText(JSON.stringify({ version: 1, futur: 1, maps: [{ id: 'a', image: 'x.png', pins: [{ id: 'p', x: 2, y: -1, note: 'n.md', z: 3 }, { id: 'bad' }] }] })).file as unknown as { futur: number; maps: { name: string; pins: { x: number; y: number; z: number }[] }[] };
    expect(extra.futur).toBe(1);
    expect(extra.maps[0].name).toBe('x');
    expect(extra.maps[0].pins).toHaveLength(1);
    expect(extra.maps[0].pins[0]).toMatchObject({ x: 1, y: 0, z: 3 });
  });

  it('opérations sur cartes et épingles', () => {
    const f = sample();
    expect(() => addMap(f, { id: 'm2', name: '', image: 'Cartes/monde.png' }, T)).toThrow();
    const moved = updatePin(f, 'm1', 'p1', { x: 0.1, y: 1.4 }, T2);
    expect(moved.maps[0].pins[0]).toMatchObject({ x: 0.1, y: 1, updatedAt: T2 });
    expect(removePin(f, 'm1', 'p1', T2).maps[0].pins).toHaveLength(0);
    expect(removeMap(f, 'm1').maps).toHaveLength(0);
  });

  it('synchro : fichier synchronisé, validé et fusionné structurellement', () => {
    expect(isHashableRelPath(MAPS_PATH)).toBe(true);
    expect(isHashableRelPath(MAPS_PATH + '.corrupt-1')).toBe(false);
    expect(isStructuredConfigFile(MAPS_PATH)).toBe(true);
    expect(validateConfigText(MAPS_PATH, serializeMapsFile(sample())).ok).toBe(true);
    expect(validateConfigText(MAPS_PATH, '[]').ok).toBe(false);
    expect(validateConfigText(MAPS_PATH, '{"maps":[{"id":"a"}]}').ok).toBe(false);
  });

  it('fusion sans base : union des cartes et des épingles, le plus récent gagne', () => {
    const base = sample();
    const local = addPin(base, 'm1', { id: 'p2', x: 0.2, y: 0.2, note: 'A.md' }, T2);
    const remote = updatePin(addMap(base, { id: 'm2', name: 'Île', image: 'ile.png' }, T2), 'm1', 'p1', { x: 0.9 }, T2);
    const merged = parseMapsText(mergeMapsWithoutBase(serializeMapsFile(local), serializeMapsFile(remote), 'remote')).file;
    expect(merged.maps.map((m) => m.id).sort()).toEqual(['m1', 'm2']);
    const m1 = merged.maps.find((m) => m.id === 'm1')!;
    expect(m1.pins.map((p) => p.id).sort()).toEqual(['p1', 'p2']);
    expect(m1.pins.find((p) => p.id === 'p1')!.x).toBe(0.9);
    const r = mergeConfigJson(null, serializeMapsFile(local), serializeMapsFile(remote), 'remote', MAPS_PATH);
    expect(r.kind).toBe('merged');
  });

  it('fusion avec base : par id (épingle ajoutée d’un côté, déplacée de l’autre)', () => {
    const base = sample();
    const local = addPin(base, 'm1', { id: 'p2', x: 0.2, y: 0.2, note: 'A.md' }, T2);
    const remote = updatePin(base, 'm1', 'p1', { x: 0.9 }, T2);
    const r = mergeConfigJson(serializeMapsFile(base), serializeMapsFile(local), serializeMapsFile(remote), 'remote', MAPS_PATH);
    expect(r.kind).toBe('merged');
    if (r.kind !== 'merged') return;
    const pins = parseMapsText(r.text).file.maps[0].pins;
    expect(pins.map((p) => p.id).sort()).toEqual(['p1', 'p2']);
    expect(pins.find((p) => p.id === 'p1')!.x).toBe(0.9);
  });
});

describe('magasin des cartes', () => {
  const memIo = (files: Record<string, string>) => ({
    files,
    readText: async (p: string) => {
      if (!(p in files)) throw new Error('absent');
      return files[p];
    },
    writeText: async (p: string, c: string) => {
      files[p] = c;
    },
  });
  it('rien n’est créé sans carte ; relit le disque avant d’écrire ; JSON cassé sauvegardé', async () => {
    const m = memIo({});
    const s = createMapsStore(m);
    await s.load('v');
    await s.update((f) => f);
    expect(Object.keys(m.files)).toHaveLength(0);
    await s.update((f) => addMap(f, { id: 'm1', name: 'Monde', image: 'monde.png' }, T));
    m.files[MAPS_PATH] = serializeMapsFile(addMap(parseMapsText(m.files[MAPS_PATH]).file, { id: 'm2', name: 'Île', image: 'ile.png' }, T));
    await s.update((f) => addPin(f, 'm1', { id: 'p', x: 0.5, y: 0.5, note: 'n.md' }, T));
    expect(parseMapsText(m.files[MAPS_PATH]).file.maps.map((x) => x.id)).toEqual(['m1', 'm2']);
    const broken = memIo({ [MAPS_PATH]: '{abîmé' });
    const s2 = createMapsStore(broken);
    await s2.load('v');
    await s2.update((f) => addMap(f, { id: 'm1', name: 'M', image: 'm.png' }, T));
    expect(Object.keys(broken.files).some((k) => k.startsWith(MAPS_PATH + '.corrupt-'))).toBe(true);
  });
});

describe('vue de la carte', () => {
  it('tout voir centre l’image, zoom autour du curseur, coordonnées relatives', () => {
    const v = fitView(8000, 6000, 1000, 800, 0);
    expect(v.s).toBeCloseTo(0.125);
    expect(v.ty).toBeCloseTo(25);
    const b = scaleBounds(8000, 6000, 1000, 800);
    const z = zoomViewAt(v, 2, 300, 200, b);
    const before = toRelative(v, 8000, 6000, 300, 200);
    const after = toRelative(z, 8000, 6000, 300, 200);
    expect(after.rx).toBeCloseTo(before.rx);
    expect(after.ry).toBeCloseTo(before.ry);
    const p = toScreen(z, 8000, 6000, after.rx, after.ry);
    expect(p.x).toBeCloseTo(300);
    expect(zoomViewAt(v, 1e6, 0, 0, b).s).toBe(b.max);
    expect(zoomViewAt(v, 1e-6, 0, 0, b).s).toBeCloseTo(b.min);
  });
  it('déplacement borné, animation qui converge, choix du niveau de détail', () => {
    const v = fitView(1000, 1000, 500, 500, 0);
    const far = clampView(panView(v, 99999, -99999), 1000, 1000, 500, 500);
    expect(far.tx).toBeLessThanOrEqual(500);
    expect(far.ty).toBeGreaterThanOrEqual(-500);
    let cur = v;
    const target = { tx: 10, ty: 20, s: 2 };
    let done = false;
    for (let i = 0; i < 200 && !done; i++) ({ view: cur, done } = stepView(cur, target, 16));
    expect(done).toBe(true);
    const levels = [{ scale: 1 }, { scale: 0.25 }, { scale: 0.0625 }];
    expect(pickLevel(levels, 0.05, 1)).toBe(2);
    expect(pickLevel(levels, 0.2, 1)).toBe(1);
    expect(pickLevel(levels, 0.2, 2)).toBe(0);
    expect(pickLevel(levels, 3, 1)).toBe(0);
  });
  it('calcul par image indépendant de la taille de l’image', () => {
    const b = scaleBounds(8000, 8000, 1300, 800);
    let v = fitView(8000, 8000, 1300, 800);
    const t0 = performance.now();
    for (let i = 0; i < 100000; i++) v = clampView(zoomViewAt(v, i % 2 ? 1.01 : 0.99, 400, 300, b), 8000, 8000, 1300, 800);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});
