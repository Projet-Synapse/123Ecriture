// ✒️ 123ECRITURE — lib/supertags/supertagsStore.ts — état partagé des supertags du coffre actif
//////////////////////////////////////////////////////////////////////////////
//
// UNE instance par app (comme l'index des liens) : le panneau Propriétés,
// la section « Supertags » et l'éditeur lisent le même état.
//
// Invariants du fichier :
//   • Module sans React (abonnement façon useSyncExternalStore), testé avec
//     des E/S en mémoire (supertagsStore.test.ts).
//   • Chaque modification RELIT le fichier sur le disque avant d'appliquer
//     le changement (une synchro a pu le modifier entre-temps) et n'écrit
//     que si le texte change (jamais de réécriture identique → pas de
//     conflit de synchro inutile). Les modifications sont sérialisées.
//   • Fichier absent : rien n'est créé tant que l'utilisatrice ne crée pas
//     de supertag. JSON illisible : copie `.corrupt-*` avant d'écrire par-
//     dessus (jamais de perte silencieuse), aucune écriture à la lecture.
//
//////////////////////////////////////////////////////////////////////////////

import { EMPTY_SUPERTAGS, parseSupertagsText, serializeSupertags, SUPERTAGS_PATH, type SupertagsFile } from './supertags';

export type SupertagsIo = {
  readText: (relPath: string) => Promise<string>;
  writeText: (relPath: string, content: string) => Promise<void>;
};

export type SupertagsSnapshot = { vaultKey: string | null; file: SupertagsFile; loaded: boolean; error: string | null };

export function createSupertagsStore(io: SupertagsIo) {
  let snapshot: SupertagsSnapshot = { vaultKey: null, file: EMPTY_SUPERTAGS, loaded: false, error: null };
  const listeners = new Set<() => void>();
  let queue: Promise<unknown> = Promise.resolve();
  let generation = 0;

  const publish = (next: Partial<SupertagsSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    for (const fn of [...listeners]) fn();
  };

  const readDisk = async (): Promise<{ text: string | null; file: SupertagsFile; ok: boolean }> => {
    let text: string | null = null;
    try {
      text = await io.readText(SUPERTAGS_PATH);
    } catch {
      text = null; // absent
    }
    const { file, ok } = parseSupertagsText(text);
    return { text, file, ok };
  };

  const api = {
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getSnapshot(): SupertagsSnapshot {
      return snapshot;
    },
    // (Re)charge le fichier du coffre `vaultKey` (changement de coffre,
    // fin de synchro). Ne publie que si le contenu a changé.
    async load(vaultKey: string | null): Promise<void> {
      generation += 1;
      const gen = generation;
      if (vaultKey !== snapshot.vaultKey) publish({ vaultKey, file: EMPTY_SUPERTAGS, loaded: false, error: null });
      if (!vaultKey) return;
      const { file } = await readDisk();
      if (gen !== generation) return;
      if (snapshot.loaded && serializeSupertags(file) === serializeSupertags(snapshot.file)) return;
      publish({ file, loaded: true });
    },
    reload(): Promise<void> {
      const key = snapshot.vaultKey;
      generation += 1;
      const gen = generation;
      if (!key) return Promise.resolve();
      return readDisk().then(({ file }) => {
        if (gen !== generation || key !== snapshot.vaultKey) return;
        if (snapshot.loaded && serializeSupertags(file) === serializeSupertags(snapshot.file)) return;
        publish({ file, loaded: true });
      });
    },
    // Applique `change` au contenu ACTUEL du disque puis écrit si différent.
    // Rejette avec le message de `change` (nom invalide, cycle…).
    update(change: (file: SupertagsFile) => SupertagsFile): Promise<SupertagsFile> {
      const key = snapshot.vaultKey;
      const run = async (): Promise<SupertagsFile> => {
        if (!key) throw new Error('Aucun coffre ouvert.');
        const disk = await readDisk();
        const next = change(disk.file);
        const text = serializeSupertags(next);
        if (disk.text !== null && !disk.ok) {
          await io.writeText(`${SUPERTAGS_PATH}.corrupt-${Date.now()}`, disk.text);
        }
        if (text !== disk.text && !(disk.text === null && next.supertags.length === 0)) {
          await io.writeText(SUPERTAGS_PATH, text);
        }
        if (key === snapshot.vaultKey) publish({ file: next, loaded: true, error: null });
        return next;
      };
      const p = queue.then(run, run);
      queue = p.catch(() => undefined);
      return p;
    },
  };
  return api;
}

export type SupertagsStore = ReturnType<typeof createSupertagsStore>;
