// ✒️ 123ECRITURE — lib/ai/ellieSetupFile.ts — réglages par défaut et harnais du coffre
//////////////////////////////////////////////////////////////////////////////
//
// Fichier caché SYNCHRONISÉ `.123ecriture/ellie-setup.json` (même modèle que
// supertags.json / occurrences.json) :
//
//   {
//     "version": 1,
//     "skillsFolder": "Skills",                    // dossier des skills
//     "defaults": { disabledTools, skills, instructions },   // nouvelles conversations
//     "harnesses": [ { id, name, icon?, model?, disabledTools?, skills?, instructions?, updatedAt } ]
//   }
//
// Les harnais intégrés (Standard, Coffre seul, Sans outils) sont dans le
// code (ellieSetup.ts), pas dans ce fichier. Le fichier n'est créé que lorsque
// l'utilisatrice change quelque chose.
//
// Fusion entre appareils : fusion structurée générique (configMerge.ts, par
// `id` de harnais) avec base ; SANS base, union des harnais (un harnais
// modifié des deux côtés prend la version la plus récente) et, pour le
// reste, le côté le plus récent.
//
// Module PUR + petit magasin (comme supertagsStore.ts) : E/S injectées.
//
//////////////////////////////////////////////////////////////////////////////

import { normalizeEllieSetup, normalizeHarness, normalizeSkillsFolder, type EllieHarness, type EllieSetup } from './ellieSetup';

export const ELLIE_SETUP_PATH = '.123ecriture/ellie-setup.json';
export const ELLIE_HARNESSES_MAX = 30;

export type EllieSetupFile = {
  version: 1;
  skillsFolder: string;
  defaults: EllieSetup;
  harnesses: EllieHarness[];
};

export const EMPTY_ELLIE_SETUP_FILE: EllieSetupFile = { version: 1, skillsFolder: normalizeSkillsFolder(undefined), defaults: {}, harnesses: [] };

export function normalizeEllieSetupFile(raw: unknown): EllieSetupFile {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const seen = new Set<string>();
  const harnesses: EllieHarness[] = [];
  for (const item of Array.isArray(r.harnesses) ? r.harnesses : []) {
    const h = normalizeHarness(item);
    if (!h || seen.has(h.id)) continue;
    seen.add(h.id);
    harnesses.push(h);
    if (harnesses.length >= ELLIE_HARNESSES_MAX) break;
  }
  const { harnessId: _ignored, ...defaults } = normalizeEllieSetup(r.defaults);
  void _ignored;
  return { version: 1, skillsFolder: normalizeSkillsFolder(r.skillsFolder), defaults, harnesses };
}

export function serializeEllieSetupFile(file: EllieSetupFile): string {
  return `${JSON.stringify(normalizeEllieSetupFile(file), null, 2)}\n`;
}

// ok = false : texte présent mais illisible (jamais écrasé sans copie de secours).
export function parseEllieSetupText(text: string | null | undefined): { file: EllieSetupFile; ok: boolean } {
  if (text === null || text === undefined || text.trim() === '') return { file: EMPTY_ELLIE_SETUP_FILE, ok: true };
  try {
    return { file: normalizeEllieSetupFile(JSON.parse(text) as unknown), ok: true };
  } catch {
    return { file: EMPTY_ELLIE_SETUP_FILE, ok: false };
  }
}

export function upsertHarness(file: EllieSetupFile, harness: EllieHarness): EllieSetupFile {
  const rest = file.harnesses.filter((h) => h.id !== harness.id);
  return { ...file, harnesses: [...rest, harness].slice(-ELLIE_HARNESSES_MAX) };
}

export function removeHarness(file: EllieSetupFile, id: string): EllieSetupFile {
  return { ...file, harnesses: file.harnesses.filter((h) => h.id !== id) };
}

//////// Fusion sans base (synchro) ///////////////////////////////////////////

type Side = 'local' | 'remote';

function stamp(h: EllieHarness): number {
  const t = h.updatedAt ? Date.parse(h.updatedAt) : NaN;
  return Number.isFinite(t) ? t : NaN;
}

// null = un côté illisible (l'appelant applique sa règle).
export function mergeEllieSetupWithoutBase(localText: string, remoteText: string, newer: Side): string | null {
  let l: unknown;
  let r: unknown;
  try {
    l = JSON.parse(localText) as unknown;
    r = JSON.parse(remoteText) as unknown;
  } catch {
    return null;
  }
  const local = normalizeEllieSetupFile(l);
  const remote = normalizeEllieSetupFile(r);
  const localById = new Map(local.harnesses.map((h) => [h.id, h]));
  const done = new Set<string>();
  const harnesses: EllieHarness[] = [];
  for (const rh of remote.harnesses) {
    done.add(rh.id);
    const lh = localById.get(rh.id);
    if (!lh) {
      harnesses.push(rh);
      continue;
    }
    const tl = stamp(lh);
    const tr = stamp(rh);
    if (Number.isFinite(tl) && Number.isFinite(tr) && tl !== tr) harnesses.push(tl > tr ? lh : rh);
    else harnesses.push(newer === 'local' ? lh : rh);
  }
  for (const lh of local.harnesses) if (!done.has(lh.id)) harnesses.push(lh);
  const winner = newer === 'local' ? local : remote;
  return serializeEllieSetupFile({ ...winner, harnesses: harnesses.slice(0, ELLIE_HARNESSES_MAX) });
}

//////// Magasin ///////////////////////////////////////////////////////////////

export type EllieSetupIo = {
  readText: (relPath: string) => Promise<string>;
  writeText: (relPath: string, content: string) => Promise<void>;
};

export type EllieSetupSnapshot = { vaultKey: string | null; file: EllieSetupFile; loaded: boolean };

// Une instance par app. Chaque modification RELIT le disque avant d'appliquer
// le changement (une synchro a pu le modifier) et n'écrit que si le texte
// change ; les modifications sont sérialisées. Fichier absent : rien n'est créé
// tant que rien n'est modifié. Fichier illisible : copie `.corrupt-*` avant
// d'écrire par-dessus.
export function createEllieSetupStore(io: EllieSetupIo) {
  let snapshot: EllieSetupSnapshot = { vaultKey: null, file: EMPTY_ELLIE_SETUP_FILE, loaded: false };
  const listeners = new Set<() => void>();
  let queue: Promise<unknown> = Promise.resolve();
  let generation = 0;

  const publish = (next: Partial<EllieSetupSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    for (const fn of [...listeners]) fn();
  };

  const readDisk = async () => {
    let text: string | null = null;
    try {
      text = await io.readText(ELLIE_SETUP_PATH);
    } catch {
      text = null; // absent
    }
    return { text, ...parseEllieSetupText(text) };
  };

  const refresh = async (gen: number, key: string | null) => {
    const { file } = await readDisk();
    if (gen !== generation || key !== snapshot.vaultKey) return;
    if (snapshot.loaded && serializeEllieSetupFile(file) === serializeEllieSetupFile(snapshot.file)) return;
    publish({ file, loaded: true });
  };

  return {
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getSnapshot(): EllieSetupSnapshot {
      return snapshot;
    },
    async load(vaultKey: string | null): Promise<void> {
      generation += 1;
      const gen = generation;
      if (vaultKey !== snapshot.vaultKey) publish({ vaultKey, file: EMPTY_ELLIE_SETUP_FILE, loaded: false });
      if (!vaultKey) return;
      await refresh(gen, vaultKey);
    },
    reload(): Promise<void> {
      generation += 1;
      return snapshot.vaultKey ? refresh(generation, snapshot.vaultKey) : Promise.resolve();
    },
    update(change: (file: EllieSetupFile) => EllieSetupFile): Promise<EllieSetupFile> {
      const key = snapshot.vaultKey;
      const run = async (): Promise<EllieSetupFile> => {
        if (!key) throw new Error('Aucun coffre ouvert.');
        const disk = await readDisk();
        const next = normalizeEllieSetupFile(change(disk.file));
        const text = serializeEllieSetupFile(next);
        if (disk.text !== null && disk.text.trim() !== '' && !disk.ok) await io.writeText(`${ELLIE_SETUP_PATH}.corrupt-${Date.now()}`, disk.text);
        const untouched = disk.text === null && text === serializeEllieSetupFile(EMPTY_ELLIE_SETUP_FILE);
        if (text !== disk.text && !untouched) await io.writeText(ELLIE_SETUP_PATH, text);
        if (key === snapshot.vaultKey) publish({ file: next, loaded: true });
        return next;
      };
      const p = queue.then(run, run);
      queue = p.catch(() => undefined);
      return p;
    },
  };
}

export type EllieSetupStore = ReturnType<typeof createEllieSetupStore>;
