// ✒️ 123ECRITURE — lib/ai/aiSetupFile.ts — réglages par défaut et harnais du coffre
//////////////////////////////////////////////////////////////////////////////
//
// Fichier caché SYNCHRONISÉ `.123ecriture/ai-setup.json` (même modèle que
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
// code (aiSetup.ts), pas dans ce fichier. Le fichier n'est créé que lorsque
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

import { normalizeAiSetup, normalizeHarness, normalizeSkillsFolder, type AiHarness, type AiSetup } from './aiSetup';

export const AI_SETUP_PATH = '.123ecriture/ai-setup.json';
export const AI_HARNESSES_MAX = 30;

export type AiSetupFile = {
  version: 1;
  skillsFolder: string;
  defaults: AiSetup;
  harnesses: AiHarness[];
};

export const EMPTY_AI_SETUP_FILE: AiSetupFile = { version: 1, skillsFolder: normalizeSkillsFolder(undefined), defaults: {}, harnesses: [] };

export function normalizeAiSetupFile(raw: unknown): AiSetupFile {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const seen = new Set<string>();
  const harnesses: AiHarness[] = [];
  for (const item of Array.isArray(r.harnesses) ? r.harnesses : []) {
    const h = normalizeHarness(item);
    if (!h || seen.has(h.id)) continue;
    seen.add(h.id);
    harnesses.push(h);
    if (harnesses.length >= AI_HARNESSES_MAX) break;
  }
  const { harnessId: _ignored, ...defaults } = normalizeAiSetup(r.defaults);
  void _ignored;
  return { version: 1, skillsFolder: normalizeSkillsFolder(r.skillsFolder), defaults, harnesses };
}

export function serializeAiSetupFile(file: AiSetupFile): string {
  return `${JSON.stringify(normalizeAiSetupFile(file), null, 2)}\n`;
}

// ok = false : texte présent mais illisible (jamais écrasé sans copie de secours).
export function parseAiSetupText(text: string | null | undefined): { file: AiSetupFile; ok: boolean } {
  if (text === null || text === undefined || text.trim() === '') return { file: EMPTY_AI_SETUP_FILE, ok: true };
  try {
    return { file: normalizeAiSetupFile(JSON.parse(text) as unknown), ok: true };
  } catch {
    return { file: EMPTY_AI_SETUP_FILE, ok: false };
  }
}

export function upsertHarness(file: AiSetupFile, harness: AiHarness): AiSetupFile {
  const rest = file.harnesses.filter((h) => h.id !== harness.id);
  return { ...file, harnesses: [...rest, harness].slice(-AI_HARNESSES_MAX) };
}

export function removeHarness(file: AiSetupFile, id: string): AiSetupFile {
  return { ...file, harnesses: file.harnesses.filter((h) => h.id !== id) };
}

//////// Fusion sans base (synchro) ///////////////////////////////////////////

type Side = 'local' | 'remote';

function stamp(h: AiHarness): number {
  const t = h.updatedAt ? Date.parse(h.updatedAt) : NaN;
  return Number.isFinite(t) ? t : NaN;
}

// null = un côté illisible (l'appelant applique sa règle).
export function mergeAiSetupWithoutBase(localText: string, remoteText: string, newer: Side): string | null {
  let l: unknown;
  let r: unknown;
  try {
    l = JSON.parse(localText) as unknown;
    r = JSON.parse(remoteText) as unknown;
  } catch {
    return null;
  }
  const local = normalizeAiSetupFile(l);
  const remote = normalizeAiSetupFile(r);
  const localById = new Map(local.harnesses.map((h) => [h.id, h]));
  const done = new Set<string>();
  const harnesses: AiHarness[] = [];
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
  return serializeAiSetupFile({ ...winner, harnesses: harnesses.slice(0, AI_HARNESSES_MAX) });
}

//////// Magasin ///////////////////////////////////////////////////////////////

export type AiSetupIo = {
  readText: (relPath: string) => Promise<string>;
  writeText: (relPath: string, content: string) => Promise<void>;
};

export type AiSetupSnapshot = { vaultKey: string | null; file: AiSetupFile; loaded: boolean };

// Une instance par app. Chaque modification RELIT le disque avant d'appliquer
// le changement (une synchro a pu le modifier) et n'écrit que si le texte
// change ; les modifications sont sérialisées. Fichier absent : rien n'est créé
// tant que rien n'est modifié. Fichier illisible : copie `.corrupt-*` avant
// d'écrire par-dessus.
export function createAiSetupStore(io: AiSetupIo) {
  let snapshot: AiSetupSnapshot = { vaultKey: null, file: EMPTY_AI_SETUP_FILE, loaded: false };
  const listeners = new Set<() => void>();
  let queue: Promise<unknown> = Promise.resolve();
  let generation = 0;

  const publish = (next: Partial<AiSetupSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    for (const fn of [...listeners]) fn();
  };

  const readDisk = async () => {
    let text: string | null = null;
    try {
      text = await io.readText(AI_SETUP_PATH);
    } catch {
      text = null; // absent
    }
    return { text, ...parseAiSetupText(text) };
  };

  const refresh = async (gen: number, key: string | null) => {
    const { file } = await readDisk();
    if (gen !== generation || key !== snapshot.vaultKey) return;
    if (snapshot.loaded && serializeAiSetupFile(file) === serializeAiSetupFile(snapshot.file)) return;
    publish({ file, loaded: true });
  };

  return {
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getSnapshot(): AiSetupSnapshot {
      return snapshot;
    },
    async load(vaultKey: string | null): Promise<void> {
      generation += 1;
      const gen = generation;
      if (vaultKey !== snapshot.vaultKey) publish({ vaultKey, file: EMPTY_AI_SETUP_FILE, loaded: false });
      if (!vaultKey) return;
      await refresh(gen, vaultKey);
    },
    reload(): Promise<void> {
      generation += 1;
      return snapshot.vaultKey ? refresh(generation, snapshot.vaultKey) : Promise.resolve();
    },
    update(change: (file: AiSetupFile) => AiSetupFile): Promise<AiSetupFile> {
      const key = snapshot.vaultKey;
      const run = async (): Promise<AiSetupFile> => {
        if (!key) throw new Error('Aucun coffre ouvert.');
        const disk = await readDisk();
        const next = normalizeAiSetupFile(change(disk.file));
        const text = serializeAiSetupFile(next);
        if (disk.text !== null && disk.text.trim() !== '' && !disk.ok) await io.writeText(`${AI_SETUP_PATH}.corrupt-${Date.now()}`, disk.text);
        const untouched = disk.text === null && text === serializeAiSetupFile(EMPTY_AI_SETUP_FILE);
        if (text !== disk.text && !untouched) await io.writeText(AI_SETUP_PATH, text);
        if (key === snapshot.vaultKey) publish({ file: next, loaded: true });
        return next;
      };
      const p = queue.then(run, run);
      queue = p.catch(() => undefined);
      return p;
    },
  };
}

export type AiSetupStore = ReturnType<typeof createAiSetupStore>;
