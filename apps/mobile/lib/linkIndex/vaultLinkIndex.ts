// ✒️ 123ECRITURE — lib/linkIndex/vaultLinkIndex.ts — index des liens internes du coffre, tenu par l'app
//////////////////////////////////////////////////////////////////////////////
//
// L'app MÉMORISE, pour chaque note du coffre actif, ses liens sortants
// (typés), ses pièces jointes, ses tags et ses propriétés (noteLinks.ts).
// Les rétroliens se déduisent (`derived()`). Le graphe complet et le graphe
// local lisent cet index au lieu de relire les fichiers.
//
// Cycle de vie :
//   • open(vaultKey) : recharge le CACHE local de ce coffre (stockage hors
//     coffre, voir linkIndexStorage.ts) → affichage immédiat ;
//   • syncTree(tree) : à chaque arborescence à jour (chargement du coffre,
//     focus fenêtre, fin de synchro entrante, renommage, suppression…) :
//     les notes disparues sont retirées, les nouvelles ou modifiées (date
//     de modification différente) sont relues PAR LOTS qui rendent la main à
//     l'interface (tranches de ~8 ms, 4 lectures en parallèle) ;
//   • updateFromContent(relPath, content) : la note ouverte dans l'éditeur
//     (sauvegarde) est réanalysée sans relire le disque.
//
// Chaque entrée retient aussi l'ensemble des MOTS de la note (empreintes,
// lib/mentions/wordIndex.ts) : c'est ce qui permet de trouver les mentions
// non liées d'un mot sans relire tout le coffre (lib/mentions/mentionFinder.ts).
//
// Invariants du fichier :
//   • Ne lit que via `readNote` ; n'écrit JAMAIS dans le coffre (ni note, ni
//     fichier caché) et ne supprime rien : le cache vit hors du coffre, n'est
//     pas synchronisé, et retirer une entrée de l'index n'a aucun effet sur
//     les fichiers.
//   • Date de modification non fiable (ancien pont SAF Android : « maintenant »
//     pour tous les fichiers) : une note déjà indexée n'est alors pas relue
//     (elle l'est si l'éditeur la modifie) — jamais de relecture complète en
//     boucle.
//   • Une lecture qui échoue laisse la note sans entrée (réessayée au
//     prochain syncTree), jamais une erreur qui bloque.
//   • Un nouveau syncTree / open annule le précédent (pas de travail périmé).
//   • Dépendances injectées (lecture, stockage, horloge) : testable sans
//     coffre ni React.
//
//////////////////////////////////////////////////////////////////////////////

import { buildLinkIndex, type LinkIndex } from '../graph/linkIndex';
import { createSlicer, yieldToEventLoop } from '../search/yieldToEventLoop';
import { parseNote, type ParsedNote } from './noteLinks';

export const LINK_INDEX_VERSION = 1;
export const LINK_INDEX_CONCURRENCY = 4;
export const ANDROID_LINK_INDEX_CONCURRENCY = 1;
export const ANDROID_LINK_INDEX_SLICE_MS = 4;
export const ANDROID_LINK_INDEX_PAUSE_MS = 25;
// Plafond sur Android : évite de rapatrier des fiches Markdown géantes (ex.
// 12–36 Mo avec images embarquées) à travers le pont natif au démarrage.
export const ANDROID_LINK_INDEX_MAX_FILE_BYTES = 1_500_000;
export const ANDROID_LINK_INDEX_DEFER_MS = 5_000;
export const LINK_INDEX_PUBLISH_MS = 250;
// Cache enregistré au plus toutes les 5 s (aussi PENDANT une longue
// indexation : un arrêt de l'app ne fait pas tout recommencer).
export const LINK_INDEX_SAVE_MS = 5000;
// Écart en dessous duquel une date de modification ressemble à « maintenant »
// (date inventée par le pont) plutôt qu'à une vraie date.
export const UNRELIABLE_MTIME_MS = 5000;

export type IndexEntry = ParsedNote & {
  // Date de modification vue dans l'arborescence lors de la lecture ;
  // -1 = mise à jour depuis l'éditeur (date inconnue).
  modifiedAt: number;
};

export type IndexNote = { relPath: string; name: string; kind: VaultEntryKind; modifiedAt: number; size?: number };

export type LinkIndexProgress = { done: number; total: number; running: boolean };

export type LinkIndexSnapshot = {
  vaultKey: string | null;
  version: number;
  entries: ReadonlyMap<string, IndexEntry>;
  // Tous les fichiers de la dernière arborescence (notes et pièces jointes).
  files: readonly IndexNote[];
  progress: LinkIndexProgress;
  // L'index vient du cache et n'a pas encore été comparé au coffre.
  fromCache: boolean;
};

export type LinkIndexStorage = {
  load: (vaultKey: string) => Promise<string | null>;
  save: (vaultKey: string, json: string) => Promise<void>;
};

type Persisted = { v: number; vaultKey: string; files: IndexNote[]; entries: [string, IndexEntry][] };

export function collectFiles(tree: readonly VaultTreeNode[]): IndexNote[] {
  const out: IndexNote[] = [];
  const walk = (nodes: readonly VaultTreeNode[]) => {
    for (const node of nodes) {
      if (node.type === 'folder') walk(node.children ?? []);
      else out.push({ relPath: node.relPath, name: node.name, kind: node.kind, modifiedAt: node.modifiedAt, ...(typeof node.size === 'number' ? { size: node.size } : {}) });
    }
  };
  walk(tree);
  return out;
}

function baseNameOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

export function createVaultLinkIndex(deps: {
  readNote: (relPath: string) => Promise<string>;
  storage?: LinkIndexStorage;
  now?: () => number;
  sliceMs?: number;
  pauseMs?: number;
  maxFileBytes?: number;
  concurrency?: number;
  saveDelayMs?: number;
}) {
  const now = deps.now ?? Date.now;
  let vaultKey: string | null = null;
  let entries = new Map<string, IndexEntry>();
  let files: IndexNote[] = [];
  let progress: LinkIndexProgress = { done: 0, total: 0, running: false };
  let fromCache = false;
  let version = 0;
  let snapshot: LinkIndexSnapshot | null = null;
  let generation = 0;
  let derivedCache: { version: number; index: LinkIndex } | null = null;
  const listeners = new Set<() => void>();
  // Écouteurs du TEXTE des notes (mentions non liées) : prévenus à chaque
  // réanalyse depuis l'éditeur, même quand liens/tags n'ont pas bougé (donc
  // sans republier l'instantané : le graphe n'a pas à se redessiner).
  const textListeners = new Set<() => void>();
  let textRevision = 0;
  let publishTimer: ReturnType<typeof setTimeout> | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  const publishNow = () => {
    if (publishTimer) clearTimeout(publishTimer);
    publishTimer = null;
    version += 1;
    snapshot = null;
    for (const fn of [...listeners]) fn();
  };
  const publishSoon = () => {
    if (!publishTimer) publishTimer = setTimeout(publishNow, LINK_INDEX_PUBLISH_MS);
  };
  const scheduleSave = () => {
    if (!deps.storage || !vaultKey || saveTimer) return;
    const key = vaultKey;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      if (key !== vaultKey) return;
      const data: Persisted = { v: LINK_INDEX_VERSION, vaultKey: key, files, entries: [...entries] };
      deps.storage?.save(key, JSON.stringify(data)).catch((error: unknown) => {
        console.error('[index des liens] cache non enregistré :', error);
      });
    }, deps.saveDelayMs ?? LINK_INDEX_SAVE_MS);
  };

  const api = {
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    subscribeText(fn: () => void): () => void {
      textListeners.add(fn);
      return () => textListeners.delete(fn);
    },
    textRevision(): number {
      return textRevision;
    },
    getSnapshot(): LinkIndexSnapshot {
      if (!snapshot) snapshot = { vaultKey, version, entries, files, progress, fromCache };
      return snapshot;
    },
    // Index dirigé (sortants / rétroliens résolus) de la version courante.
    derived(): LinkIndex {
      if (derivedCache?.version === version) return derivedCache.index;
      const notes = files.map((f) => ({ relPath: f.relPath, name: baseNameOf(f.name) }));
      const raw = new Map<string, string[]>();
      for (const [relPath, entry] of entries) raw.set(relPath, entry.links.map((l) => l.target));
      const index = buildLinkIndex(notes, raw);
      derivedCache = { version, index };
      return index;
    },
    outgoing(relPath: string): string[] {
      return api.derived().out.get(relPath) ?? [];
    },
    backlinks(relPath: string): string[] {
      return api.derived().in.get(relPath) ?? [];
    },

    // Coffre actif : recharge son cache (s'il existe et est valide).
    async open(key: string): Promise<void> {
      if (vaultKey === key) return;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = null;
      generation += 1;
      const gen = generation;
      vaultKey = key;
      entries = new Map();
      files = [];
      progress = { done: 0, total: 0, running: false };
      fromCache = false;
      publishNow();
      const raw = await deps.storage?.load(key).catch(() => null);
      if (gen !== generation || !raw) return;
      try {
        const parsed = JSON.parse(raw) as Persisted;
        if (parsed.v !== LINK_INDEX_VERSION || parsed.vaultKey !== key || !Array.isArray(parsed.entries)) return;
        // Une arborescence réelle est peut-être déjà arrivée : elle prime.
        if (files.length > 0) return;
        entries = new Map(parsed.entries);
        files = Array.isArray(parsed.files) ? parsed.files : [];
        fromCache = true;
        publishNow();
      } catch {
        // cache illisible : on reconstruit
      }
    },

    // Arborescence à jour : retire / relit ce qui a changé, par lots.
    async syncTree(tree: readonly VaultTreeNode[], signal?: AbortSignal): Promise<void> {
      generation += 1;
      const gen = generation;
      const listedAt = now();
      const all = collectFiles(tree);
      const present = new Set(all.map((f) => f.relPath));
      let changed = false;
      for (const relPath of [...entries.keys()]) {
        if (!present.has(relPath)) {
          entries.delete(relPath);
          changed = true;
        }
      }
      const filesChanged = all.length !== files.length || all.some((f, i) => files[i]?.relPath !== f.relPath);
      files = all;
      fromCache = false;
      const maxBytes = deps.maxFileBytes;
      const toRead = all.filter((f) => {
        if (f.kind !== 'markdown') return false;
        if (typeof maxBytes === 'number' && typeof f.size === 'number' && f.size > maxBytes) return false;
        const hit = entries.get(f.relPath);
        if (!hit) return true;
        // Entrée d'un ancien cache (sans l'ensemble des mots, voir
        // lib/mentions) : relue UNE fois, quelle que soit sa date.
        if (typeof hit.words !== 'string') return true;
        const reliable = Number.isFinite(f.modifiedAt) && Math.abs(listedAt - f.modifiedAt) >= UNRELIABLE_MTIME_MS;
        return reliable && hit.modifiedAt !== f.modifiedAt;
      });
      progress = { done: 0, total: toRead.length, running: toRead.length > 0 };
      if (changed || filesChanged || toRead.length > 0) publishNow();
      if (toRead.length === 0) {
        if (changed || filesChanged) scheduleSave();
        return;
      }
      const aborted = () => gen !== generation || Boolean(signal?.aborted);
      const tick = createSlicer({ sliceMs: deps.sliceMs });
      const queue = [...toRead];
      const worker = async () => {
        for (let file = queue.shift(); file && !aborted(); file = queue.shift()) {
          let content: string | null = null;
          try {
            content = await deps.readNote(file.relPath);
          } catch {
            content = null;
          }
          if (aborted()) return;
          if (content !== null) {
            entries.set(file.relPath, { ...parseNote(content, true), modifiedAt: file.modifiedAt });
          }
          progress = { ...progress, done: progress.done + 1 };
          publishSoon();
          scheduleSave();
          if (typeof deps.pauseMs === 'number' && deps.pauseMs > 0) {
            await new Promise<void>((resolve) => setTimeout(resolve, deps.pauseMs));
          } else {
            await tick();
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(deps.concurrency ?? LINK_INDEX_CONCURRENCY, toRead.length) }, worker));
      if (aborted()) return;
      progress = { ...progress, running: false };
      publishNow();
      scheduleSave();
    },

    // La note ouverte a changé dans l'éditeur : réanalysée sans lecture.
    // Rien n'est publié si ses liens, tags, pièces jointes et propriétés
    // n'ont pas bougé (taper du texte ordinaire ne coûte rien de plus).
    updateFromContent(relPath: string, content: string): boolean {
      const file = files.find((f) => f.relPath === relPath);
      if (!file || file.kind !== 'markdown') return false;
      if (typeof deps.maxFileBytes === 'number' && content.length > deps.maxFileBytes) return false;
      const next = parseNote(content, true);
      const previous = entries.get(relPath);
      const same =
        previous &&
        JSON.stringify([previous.links, previous.embeds, previous.tags, previous.data, previous.image]) ===
          JSON.stringify([next.links, next.embeds, next.tags, next.data, next.image]);
      entries.set(relPath, { ...next, modifiedAt: -1 });
      textRevision += 1;
      for (const fn of [...textListeners]) fn();
      if (same) return false;
      publishNow();
      scheduleSave();
      return true;
    },

    // Attend la fin du travail en cours (tests, mesures).
    async idle(): Promise<void> {
      while (progress.running) await yieldToEventLoop();
    },
  };
  return api;
}

export type VaultLinkIndex = ReturnType<typeof createVaultLinkIndex>;
