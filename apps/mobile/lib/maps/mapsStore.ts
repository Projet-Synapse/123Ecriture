// ✒️ 123ECRITURE — lib/maps/mapsStore.ts — état partagé des cartes du coffre actif
//////////////////////////////////////////////////////////////////////////////
//
// Même modèle que supertagsStore.ts : module sans React, chaque
// modification RELIT le disque avant d'appliquer le changement (une synchro
// a pu le modifier), n'écrit que si le texte change, modifications
// sérialisées. Fichier absent : rien n'est créé tant qu'aucune carte n'est
// ajoutée. JSON illisible : copie `.corrupt-*` avant d'écrire par-dessus.
//
//////////////////////////////////////////////////////////////////////////////

import { EMPTY_MAPS, MAPS_PATH, normalizeMapsFile, parseMapsText, serializeMapsFile, type MapsFile } from './mapsFile';

export type MapsIo = {
  readText: (relPath: string) => Promise<string>;
  writeText: (relPath: string, content: string) => Promise<void>;
};

export type MapsSnapshot = { vaultKey: string | null; file: MapsFile; loaded: boolean };

export function createMapsStore(io: MapsIo) {
  let snapshot: MapsSnapshot = { vaultKey: null, file: EMPTY_MAPS, loaded: false };
  const listeners = new Set<() => void>();
  let queue: Promise<unknown> = Promise.resolve();
  let generation = 0;

  const publish = (next: Partial<MapsSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    for (const fn of [...listeners]) fn();
  };

  const readDisk = async () => {
    let text: string | null = null;
    try {
      text = await io.readText(MAPS_PATH);
    } catch {
      text = null; // absent
    }
    return { text, ...parseMapsText(text) };
  };

  const refresh = async (gen: number, key: string | null) => {
    const { file } = await readDisk();
    if (gen !== generation || key !== snapshot.vaultKey) return;
    if (snapshot.loaded && serializeMapsFile(file) === serializeMapsFile(snapshot.file)) return;
    publish({ file, loaded: true });
  };

  return {
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getSnapshot(): MapsSnapshot {
      return snapshot;
    },
    async load(vaultKey: string | null): Promise<void> {
      generation += 1;
      const gen = generation;
      if (vaultKey !== snapshot.vaultKey) publish({ vaultKey, file: EMPTY_MAPS, loaded: false });
      if (!vaultKey) return;
      await refresh(gen, vaultKey);
    },
    reload(): Promise<void> {
      generation += 1;
      return snapshot.vaultKey ? refresh(generation, snapshot.vaultKey) : Promise.resolve();
    },
    update(change: (file: MapsFile) => MapsFile): Promise<MapsFile> {
      const key = snapshot.vaultKey;
      const run = async (): Promise<MapsFile> => {
        if (!key) throw new Error('Aucun coffre ouvert.');
        const disk = await readDisk();
        const next = normalizeMapsFile(change(disk.file));
        const text = serializeMapsFile(next);
        if (disk.text !== null && disk.text.trim() !== '' && !disk.ok) await io.writeText(MAPS_PATH + '.corrupt-' + Date.now(), disk.text);
        const untouched = disk.text === null && next.maps.length === 0;
        if (text !== disk.text && !untouched) await io.writeText(MAPS_PATH, text);
        if (key === snapshot.vaultKey) publish({ file: next, loaded: true });
        return next;
      };
      const p = queue.then(run, run);
      queue = p.catch(() => undefined);
      return p;
    },
  };
}

export type MapsStore = ReturnType<typeof createMapsStore>;
