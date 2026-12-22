// ✒️ 123ECRITURE — electron/vaultGatewayCore.ts — moteur unifié multi-coffres IA (sans Electron)
//////////////////////////////////////////////////////////////////////////////
//
// Couche unifiée multi-coffres (vaultGateway) utilisée par :
//   • le serveur MCP (local / réseau local sécurisé, electron/aiGateway.ts) ;
//   • l'Assistant intégré (Assistant, via IPC ai-gateway:call-tool).
//
// Aucun import Electron ici : testable directement en isolation dans Vitest
// sur de vrais coffres temporaires.
//
// Invariants :
//   • Multi-coffres sans JAMAIS changer le coffre actif de l'application.
//   • Autorisation coffre par coffre (isVaultAllowedForAi) vérifiée à chaque
//     requête ; `list_vaults` ne renvoie que les coffres autorisés.
//   • Verrous (`aiLockedPaths`) et dossiers verrouillés lus dans le coffre
//     CIBLE (`<coffre>/.123ecriture/preferences.json`).
//   • Toute écriture passe par `decideAiAction` + `resolveInVaultSafe`
//     (confinement strict + refus des liens symboliques sortants) ; la
//     suppression déplace dans `.trash/`.
//   • Politique `ask` → file d'attente `AiWriteQueue` avec approbation ou
//     refus explicite de l'utilisatrice (et re-vérification à l'exécution).
//   • Chaque accès est journalisé dans `<coffre>/.123ecriture/ai-journal.json`.
//
//////////////////////////////////////////////////////////////////////////////

import fs from 'fs';
import os from 'os';
import path from 'path';

import { normalizeLockedPaths } from '../../mobile/lib/ai/aiLock';
import {
  AI_JOURNAL_PATH,
  appendAiJournal,
  decideAiAction,
  isVaultAllowedForAi,
  isVisibleToAi,
  normalizeAiGateway,
  parseAiJournal,
  type AiGatewaySettings,
  type AiJournalEntry,
  type AiJournalSource,
} from '../../mobile/lib/ai/aiPolicy';
import { formatNumberFr, mergeAiJournals } from '../../mobile/lib/ai/aiActivity';
import {
  AiWriteQueue,
  type AiEditMode,
  type AiPendingWriteRequest,
  type AiWriteOperation,
} from '../../mobile/lib/ai/aiWriteQueue';
import {
  EVENTS_FILE,
  parseEvents,
  parseTasksData,
  runListEvents,
  runListTasks,
  TASK_LISTS_FILE,
  TASKS_FILE,
} from '../../mobile/lib/ai/aiSourceTasks';
import {
  resolveVaultMatch,
  resolveVaultSegmentPath,
} from '../../mobile/lib/ai/vaultQuery';
import {
  runVaultAiToolDetailed,
  type McpDeps,
  type McpResolvedVault,
  type McpSearchHit,
  type McpToolRun,
  type McpToolRunOptions,
  type McpVaultSummary,
} from '../../mobile/lib/ai/mcpCore';
import {
  buildLinkIndex,
  mostConnected,
  neighborhood,
  orphanNotes,
} from '../../mobile/lib/graph/linkIndex';
import { createWikilinkResolver } from '../../mobile/lib/notes/wikilinkResolution';
import { parseFrontmatter } from '../../mobile/lib/properties/frontmatter';
import { cachedNoteLinks, invalidateCachedNote, loadCachedNote, mapNotesBatched } from './noteCache';
import { runContentSearch } from './searchEngine';
import type { VaultRegistryEntry } from './types';

export type VaultGatewayHost = {
  getVaults: () => VaultRegistryEntry[];
  getActiveVaultId: () => string | null;
  getAppPreferences: () => { aiGateway?: unknown; aiLockedPaths?: unknown };
  now?: () => Date;
};

// Résolution strictement confinée dans `vaultRoot` (bloque `..`, absolus, et
// symlinks pointant hors du coffre).
export function resolveInVaultSafe(vaultRoot: string, relPath: string): string {
  const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0')) {
    throw new Error(`Chemin invalide : « ${relPath} ».`);
  }
  const rootResolved = path.resolve(vaultRoot);
  const target = path.resolve(rootResolved, cleaned);
  const relative = path.relative(rootResolved, target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Chemin hors du coffre refusé : « ${relPath} ».`);
  }
  // Vérifie le lien symbolique sur le premier ancêtre existant (empêche une
  // évasion par symlink vers l'extérieur du coffre).
  let rootReal = rootResolved;
  try {
    rootReal = fs.realpathSync(rootResolved);
  } catch {
    // Racine non résolue : on conserve rootResolved.
  }
  let probe = target;
  while (probe !== rootResolved && !fs.existsSync(probe)) {
    probe = path.dirname(probe);
  }
  if (fs.existsSync(probe)) {
    const probeReal = fs.realpathSync(probe);
    const relReal = path.relative(rootReal, probeReal);
    if (relReal.startsWith('..') || path.isAbsolute(relReal)) {
      throw new Error(`Lien symbolique hors du coffre refusé : « ${relPath} ».`);
    }
  }
  return target;
}

export function getLocalLanIps(): string[] {
  const ifaces = os.networkInterfaces();
  const ips: string[] = [];
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal && info.address) {
        if (!ips.includes(info.address)) ips.push(info.address);
      }
    }
  }
  return ips;
}

function readVaultPreferencesFile(vaultPath: string): { aiGateway?: unknown; aiLockedPaths?: unknown } | null {
  try {
    const raw = fs.readFileSync(path.join(vaultPath, '.123ecriture', 'preferences.json'), 'utf-8');
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as { aiGateway?: unknown; aiLockedPaths?: unknown }) : null;
  } catch {
    return null;
  }
}

async function walkVisibleFiles(root: string, dir = root, out: string[] = []): Promise<string[]> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => null);
  if (!entries) return out;
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walkVisibleFiles(root, full, out);
    else if (e.isFile()) out.push(path.relative(root, full).split(path.sep).join('/'));
  }
  return out;
}

// Journaux : écritures sérialisées par chemin de coffre + diffusion temps réel.
const journalChains = new Map<string, Promise<void>>();
const journalListeners = new Set<(entry: AiJournalEntry) => void>();

export function subscribeVaultJournal(listener: (entry: AiJournalEntry) => void): () => void {
  journalListeners.add(listener);
  return () => {
    journalListeners.delete(listener);
  };
}

function emitVaultJournalEntry(entry: AiJournalEntry): void {
  for (const listener of journalListeners) {
    try {
      listener(entry);
    } catch {
      // Ignore erreur d'un abonné IPC.
    }
  }
}

export function appendVaultJournal(vaultPath: string, entry: AiJournalEntry): void {
  emitVaultJournalEntry(entry);
  const prev = journalChains.get(vaultPath) ?? Promise.resolve();
  const next = prev
    .then(async () => {
      const file = path.join(vaultPath, ...AI_JOURNAL_PATH.split('/'));
      let current: AiJournalEntry[] = [];
      try {
        current = parseAiJournal(await fs.promises.readFile(file, 'utf-8'));
      } catch {
        current = [];
      }
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.writeFile(file, JSON.stringify(appendAiJournal(current, entry), null, 2), 'utf-8');
    })
    .catch((error) => console.error('[passerelle IA] journal :', error));
  journalChains.set(vaultPath, next);
}

export async function flushVaultJournals(): Promise<void> {
  await Promise.all([...journalChains.values()]);
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
  } catch {
    return fallback;
  }
}

export function createVaultGateway(host: VaultGatewayHost) {
  const writeQueue = new AiWriteQueue();
  const now = () => (host.now ? host.now() : new Date());

  // Réglages globaux de la passerelle (coffre actif si disponible, sinon config locale).
  function loadGlobalSettings(): { settings: AiGatewaySettings; locked: string[]; activeVault: VaultRegistryEntry | null } {
    const vaults = host.getVaults();
    const activeId = host.getActiveVaultId();
    const activeVault = vaults.find((v) => v.id === activeId) ?? null;
    let prefs = host.getAppPreferences();
    if (activeVault) {
      const vaultPrefs = readVaultPreferencesFile(activeVault.path);
      if (vaultPrefs) prefs = vaultPrefs;
    }
    return {
      settings: normalizeAiGateway(prefs.aiGateway),
      locked: normalizeLockedPaths(prefs.aiLockedPaths),
      activeVault,
    };
  }

  // Politique applicable à un coffre cible : réglages globaux de la passerelle
  // + verrous et dossiers verrouillés propres à CE coffre.
  function loadVaultPolicy(vault: VaultRegistryEntry): { settings: AiGatewaySettings; locked: string[] } {
    const global = loadGlobalSettings();
    const vaultPrefs = readVaultPreferencesFile(vault.path);
    const locked = vaultPrefs ? normalizeLockedPaths(vaultPrefs.aiLockedPaths) : [];
    const vaultGw = vaultPrefs?.aiGateway ? normalizeAiGateway(vaultPrefs.aiGateway) : null;
    const mergedAlwaysAllowed: Record<string, string[]> = {
      ...(global.settings.alwaysAllowedFiles ?? {}),
      ...(vaultGw?.alwaysAllowedFiles ?? {}),
    };
    const settings: AiGatewaySettings = {
      ...global.settings,
      lockedFolders: vaultGw ? vaultGw.lockedFolders : global.activeVault?.id === vault.id ? global.settings.lockedFolders : [],
      ...(Object.keys(mergedAlwaysAllowed).length > 0 ? { alwaysAllowedFiles: mergedAlwaysAllowed } : {}),
    };
    return { settings, locked };
  }

  function listAuthorizedVaults(): McpVaultSummary[] {
    const { settings } = loadGlobalSettings();
    const activeId = host.getActiveVaultId();
    return host
      .getVaults()
      .filter((v) => isVaultAllowedForAi(v.id, activeId, settings))
      .map((v) => ({ id: v.id, name: v.name, active: v.id === activeId }));
  }

  async function executeWriteOnVault(vault: VaultRegistryEntry, op: AiWriteOperation): Promise<void> {
    if (op.kind === 'create') {
      const full = resolveInVaultSafe(vault.path, op.path);
      try {
        await fs.promises.access(full);
        throw new Error(`Le fichier existe déjà : « ${op.path} ». Utilise edit_file pour le modifier.`);
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
      }
      await fs.promises.mkdir(path.dirname(full), { recursive: true });
      await fs.promises.writeFile(full, op.content, 'utf-8');
      invalidateCachedNote(full);
      return;
    }
    if (op.kind === 'edit') {
      const full = resolveInVaultSafe(vault.path, op.path);
      let existing: string;
      try {
        existing = await fs.promises.readFile(full, 'utf-8');
      } catch {
        throw new Error(`Fichier introuvable : « ${op.path} ». Utilise create_file pour le créer.`);
      }
      const next =
        op.mode === 'append'
          ? `${existing}${existing.endsWith('\n') || !existing ? '' : '\n'}${op.content}`
          : op.mode === 'prepend'
            ? `${op.content}${op.content.endsWith('\n') || !existing ? '' : '\n'}${existing}`
            : op.content;
      await fs.promises.writeFile(full, next, 'utf-8');
      invalidateCachedNote(full);
      return;
    }
    if (op.kind === 'move') {
      const src = resolveInVaultSafe(vault.path, op.path);
      const dst = resolveInVaultSafe(vault.path, op.destPath);
      try {
        await fs.promises.access(src);
      } catch {
        throw new Error(`Fichier source introuvable : « ${op.path} ».`);
      }
      try {
        await fs.promises.access(dst);
        throw new Error(`La destination existe déjà : « ${op.destPath} ».`);
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
      }
      await fs.promises.mkdir(path.dirname(dst), { recursive: true });
      await fs.promises.rename(src, dst);
      return;
    }
    // delete → déplacement sécurisé dans .trash/
    const src = resolveInVaultSafe(vault.path, op.path);
    try {
      await fs.promises.access(src);
    } catch {
      throw new Error(`Fichier introuvable : « ${op.path} ».`);
    }
    const trashBase = path.join(vault.path, '.trash', ...op.path.split('/'));
    let trashDest = trashBase;
    let counter = 2;
    while (fs.existsSync(trashDest)) {
      const ext = path.extname(trashBase);
      const stem = ext ? trashBase.slice(0, -ext.length) : trashBase;
      trashDest = `${stem} (${counter})${ext}`;
      counter += 1;
    }
    await fs.promises.mkdir(path.dirname(trashDest), { recursive: true });
    await fs.promises.rename(src, trashDest);
  }

  function buildSingleVaultDeps(vault: VaultRegistryEntry, client?: string, source?: AiJournalSource): McpDeps {
    const readConfigText = async (rel: string) => fs.promises.readFile(path.join(vault.path, ...rel.split('/')), 'utf-8');

    const loadVisibleNotePaths = async (settings: AiGatewaySettings, locked: string[]) => {
      const all = await walkVisibleFiles(vault.path);
      return all.filter((p) => /\.(md|mdx)$/i.test(p) && isVisibleToAi(settings, locked, p));
    };

    const buildNoteLinkContext = async (settings: AiGatewaySettings, locked: string[]) => {
      const all = await walkVisibleFiles(vault.path);
      const allNotes = all
        .filter((p) => /\.(md|mdx)$/i.test(p))
        .map((relPath) => ({ relPath, name: path.basename(relPath).replace(/\.(md|mdx)$/i, '') }));
      const visibleSet = new Set(allNotes.filter((n) => isVisibleToAi(settings, locked, n.relPath)).map((n) => n.relPath));
      const resolver = createWikilinkResolver(allNotes);
      return {
        links: { resolveAll: resolver.resolve, visible: visibleSet },
        resolveVisibleNote: (raw: string) => {
          const hit = resolver.resolve(raw);
          if (!hit || hit === 'self' || !visibleSet.has(hit.relPath)) return null;
          return { relPath: hit.relPath, name: hit.name };
        },
      };
    };

    return {
      vaultId: vault.id,
      vaultName: vault.name,
      client,
      ...(source ? { source } : {}),
      now,
      load: async () => loadVaultPolicy(vault),
      listFiles: () => walkVisibleFiles(vault.path),
      readFile: (relPath) => fs.promises.readFile(resolveInVaultSafe(vault.path, relPath), 'utf-8'),
      log: (entry) => appendVaultJournal(vault.path, entry),
      search: async (query, limit): Promise<McpSearchHit[]> => {
        const { settings, locked } = loadVaultPolicy(vault);
        const results = await runContentSearch(vault.path, query, undefined, { tasks: [], events: [] }, { limit: limit * 2 });
        const hits: McpSearchHit[] = [];
        for (const r of results) {
          if (r.kind === 'task' || r.kind === 'calendar-event' || r.kind === 'attachment') continue;
          if (!isVisibleToAi(settings, locked, r.relPath)) continue;
          if (r.kind === 'folder') {
            hits.push({ relPath: r.relPath, snippet: '(dossier : list_files avec ce dossier pour voir son contenu)' });
          } else {
            hits.push({ relPath: r.relPath, snippet: r.matchType === 'title' ? '(nom du fichier)' : r.snippet });
          }
          if (hits.length >= limit) break;
        }
        return hits;
      },
      write: {
        createFile: (relPath, content) => executeWriteOnVault(vault, { kind: 'create', path: relPath, content }),
        editFile: (relPath, content, mode: AiEditMode) => executeWriteOnVault(vault, { kind: 'edit', path: relPath, content, mode }),
        moveFile: (relPath, destPath) => executeWriteOnVault(vault, { kind: 'move', path: relPath, destPath }),
        deleteFile: (relPath) => executeWriteOnVault(vault, { kind: 'delete', path: relPath }),
      },
      queueWrite: async (operation, meta) => writeQueue.enqueue({ ...meta, operation, now: now() }),
      index: {
        listTasks: async (args) => {
          const { settings, locked } = loadVaultPolicy(vault);
          const [rawTasks, rawLists] = await Promise.all([
            readConfigText(TASKS_FILE).catch(() => null),
            readConfigText(TASK_LISTS_FILE).catch(() => null),
          ]);
          const data = parseTasksData(rawTasks, rawLists);
          const ctx = await buildNoteLinkContext(settings, locked);
          return runListTasks({ args, tasks: data.tasks, lists: data.lists, now: now(), links: ctx.links, resolveVisibleNote: ctx.resolveVisibleNote }).text;
        },
        listEvents: async (args) => {
          const { settings, locked } = loadVaultPolicy(vault);
          const rawEvents = await readConfigText(EVENTS_FILE).catch(() => null);
          const events = parseEvents(rawEvents);
          const ctx = await buildNoteLinkContext(settings, locked);
          return runListEvents({ args, events, now: now(), links: ctx.links }).text;
        },
        listProperties: async (args) => {
          const { settings, locked } = loadVaultPolicy(vault);
          const defs = readJsonSafe<{ id: string; name: string; type: string; options?: string[] }[]>(
            path.join(vault.path, '.123ecriture', 'properties.json'),
            [],
          );
          const lines: string[] = [];
          if (defs.length === 0) {
            lines.push('Aucune propriété définie dans ce coffre.');
          } else {
            lines.push(`Propriétés définies (${defs.length}) :`);
            for (const d of defs) {
              const opts = Array.isArray(d.options) && d.options.length > 0 ? ` [options : ${d.options.join(', ')}]` : '';
              lines.push(`- ${d.name} (${d.type})${opts}`);
            }
          }
          if (args.includeValues === true) {
            const visibleNotes = await loadVisibleNotePaths(settings, locked);
            const valueMap = new Map<string, Set<string>>();
            const slice = visibleNotes.slice(0, 500);
            const loaded = await mapNotesBatched(slice, (rel) => loadCachedNote(resolveInVaultSafe(vault.path, rel)));
            for (const note of loaded) {
              if (!note) continue;
              const data = note.data ?? parseFrontmatter(note.raw).data;
              for (const [k, v] of Object.entries(data)) {
                if (v === null || v === undefined) continue;
                const set = valueMap.get(k) ?? new Set<string>();
                if (Array.isArray(v)) {
                  for (const item of v) if (item !== null && item !== undefined) set.add(String(item));
                } else {
                  set.add(String(v));
                }
                valueMap.set(k, set);
              }
            }
            if (valueMap.size > 0) {
              lines.push('', 'Valeurs détectées dans les notes visibles :');
              for (const [k, set] of valueMap.entries()) {
                const vals = [...set].slice(0, 20);
                lines.push(`- ${k} : ${vals.join(', ')}${set.size > 20 ? ` (+${set.size - 20})` : ''}`);
              }
            }
          }
          return lines.join('\n');
        },
        listOccurrences: async (args) => {
          const { settings, locked } = loadVaultPolicy(vault);
          const entries = readJsonSafe<{ id: string; word: string; description?: string }[]>(
            path.join(vault.path, '.123ecriture', 'occurrences.json'),
            [],
          );
          const word = typeof args.word === 'string' ? args.word.trim() : '';
          if (word) {
            const visibleNotes = await loadVisibleNotePaths(settings, locked);
            const needle = word.toLowerCase();
            const matched: string[] = [];
            const loaded = await mapNotesBatched(visibleNotes, (rel) => loadCachedNote(resolveInVaultSafe(vault.path, rel)));
            for (let i = 0; i < visibleNotes.length && matched.length < 50; i++) {
              const note = loaded[i];
              if (!note) continue;
              const content = note.raw;
              const idx = content.toLowerCase().indexOf(needle);
              if (idx >= 0) {
                const start = Math.max(0, idx - 50);
                const end = Math.min(content.length, idx + word.length + 50);
                const snippet = content.slice(start, end).replace(/\s+/g, ' ').trim();
                matched.push(`- ${visibleNotes[i]} : …${snippet}…`);
              }
            }
            return matched.length > 0
              ? `Notes visibles contenant « ${word} » (${matched.length}) :\n${matched.join('\n')}`
              : `Aucune note visible ne contient « ${word} ».`;
          }
          if (entries.length === 0) return 'Aucune occurrence enregistrée dans ce coffre.';
          return [
            `Occurrences enregistrées (${entries.length}) :`,
            ...entries.map((e) => `- ${e.word}${e.description ? ` : ${e.description}` : ''}`),
          ].join('\n');
        },
        graphInfo: async (args) => {
          const { settings, locked } = loadVaultPolicy(vault);
          const visibleNotes = await loadVisibleNotePaths(settings, locked);
          const notes = visibleNotes.map((relPath) => ({
            relPath,
            name: path.basename(relPath).replace(/\.(md|mdx)$/i, ''),
          }));
          const rawLinks = new Map<string, string[]>();
          const loaded = await mapNotesBatched(visibleNotes, (relPath) => loadCachedNote(resolveInVaultSafe(vault.path, relPath)));
          for (let i = 0; i < visibleNotes.length; i++) {
            const note = loaded[i];
            rawLinks.set(visibleNotes[i], note ? cachedNoteLinks(note) : []);
          }
          const index = buildLinkIndex(notes, rawLinks);
          const mode = typeof args.mode === 'string' ? args.mode : 'top';
          const limit = Math.min(100, Math.max(1, Number(args.limit) || 30));
          const reqPath = typeof args.path === 'string' ? args.path.trim() : '';

          if (mode === 'orphans') {
            const orphans = orphanNotes(index, '').slice(0, limit);
            return orphans.length > 0
              ? `Notes orphelines (${orphans.length}) :\n${orphans.map((p) => `- ${p}`).join('\n')}`
              : 'Aucune note orpheline.';
          }
          if (mode === 'links' || mode === 'neighbors') {
            if (!reqPath) return 'Paramètre « path » requis pour mode links / neighbors.';
            const found =
              visibleNotes.find((p) => p.toLowerCase() === reqPath.toLowerCase()) ??
              resolveVaultSegmentPath(reqPath, visibleNotes, 'file').match;
            if (!found) return `Note introuvable ou non accessible : « ${reqPath} ».`;
            if (mode === 'links') {
              const out = [...(index.out.get(found) ?? [])];
              const inc = [...(index.in.get(found) ?? [])];
              return [
                `Liens pour ${found} :`,
                `- Sortants (${out.length}) : ${out.length ? out.join(', ') : '(aucun)'}`,
                `- Rétroliens (${inc.length}) : ${inc.length ? inc.join(', ') : '(aucun)'}`,
              ].join('\n');
            }
            const depth: 1 | 2 = Number(args.depth) === 2 ? 2 : 1;
            const nb = neighborhood(index, found, depth, limit);
            if (nb.hits.length === 0) return `Aucun voisin pour ${found}.`;
            return [
              `Voisins de ${found} (profondeur ${depth}, ${nb.hits.length}/${nb.total}) :`,
              ...nb.hits.map((h) => `- ${h.relPath} (distance ${h.depth}${h.via ? `, via ${h.via}` : ''})`),
            ].join('\n');
          }
          const top = mostConnected(index, '', limit);
          if (top.length === 0) return 'Aucune note dans le graphe.';
          return [
            `Notes les plus connectées (${top.length}) :`,
            ...top.map((t) => `- ${t.relPath} (${t.degree} lien(s) : ${t.out} sortant(s), ${t.in} entrant(s))`),
          ].join('\n');
        },
      },
    };
  }

  async function resolveVault(vaultArg?: string, client?: string, source?: AiJournalSource): Promise<McpResolvedVault | { error: string }> {
    const { settings } = loadGlobalSettings();
    if (!settings.enabled) {
      return { error: 'Passerelle IA désactivée.' };
    }
    const vaults = host.getVaults();
    const activeId = host.getActiveVaultId();
    const authorized = vaults.filter((v) => isVaultAllowedForAi(v.id, activeId, settings));

    const matched = resolveVaultMatch(vaultArg, authorized);

    if (matched.kind === 'active') {
      const active = vaults.find((v) => v.id === activeId);
      if (!active) return { error: 'Aucun coffre actif. Utilise list_vaults pour choisir un coffre autorisé.' };
      if (!isVaultAllowedForAi(active.id, activeId, settings)) {
        return { error: `Le coffre actif « ${active.name} » n’est pas autorisé pour l’IA. Autorise-le ou précise un autre coffre (voir list_vaults).` };
      }
      return { id: active.id, name: active.name, deps: buildSingleVaultDeps(active, client, source) };
    }

    if (matched.kind === 'match') {
      const target = matched.vault;
      return { id: target.id, name: target.name, deps: buildSingleVaultDeps(target, client, source) };
    }

    if (matched.kind === 'ambiguous') {
      const list = matched.candidates.map((v) => `« ${v.name} »`).join(', ');
      return {
        error: `Le nom de coffre « ${vaultArg} » correspond à plusieurs coffres (${list}). Laisse le paramètre « vault » vide pour le coffre actif, ou précise un nom exact (voir list_vaults).`,
      };
    }

    const hint =
      authorized.length > 0
        ? ` Laisse le paramètre « vault » vide pour utiliser le coffre actif, ou choisis parmi : ${authorized.map((v) => `« ${v.name} »`).join(', ')}.`
        : ' Aucun coffre n’est autorisé pour l’IA.';
    return { error: `Coffre « ${vaultArg} » introuvable ou non autorisé pour l’IA.${hint}` };
  }

  function createMcpDeps(client?: string, source?: AiJournalSource): McpDeps {
    return {
      client,
      ...(source ? { source } : {}),
      now,
      load: async () => {
        const g = loadGlobalSettings();
        return { settings: g.settings, locked: g.locked };
      },
      listFiles: async () => [],
      readFile: async () => {
        throw new Error('Aucun coffre résolu.');
      },
      log: (entry) => {
        const { activeVault } = loadGlobalSettings();
        if (activeVault) appendVaultJournal(activeVault.path, entry);
      },
      listVaults: async () => listAuthorizedVaults(),
      resolveVault: (vaultArg) => resolveVault(vaultArg, client, source),
      write: {
        createFile: async () => {
          throw new Error('Résolution coffre requise.');
        },
        editFile: async () => {
          throw new Error('Résolution coffre requise.');
        },
        moveFile: async () => {
          throw new Error('Résolution coffre requise.');
        },
        deleteFile: async () => {
          throw new Error('Résolution coffre requise.');
        },
      },
      queueWrite: async (operation, meta) => writeQueue.enqueue({ ...meta, operation, now: now() }),
      index: {
        listTasks: async () => '',
        listEvents: async () => '',
        listProperties: async () => '',
        listOccurrences: async () => '',
        graphInfo: async () => '',
      },
    };
  }

  async function callTool(
    name: string,
    args: Record<string, unknown>,
    client?: string,
    source: AiJournalSource = 'assistant',
    options?: McpToolRunOptions,
  ): Promise<McpToolRun> {
    return runVaultAiToolDetailed(name, args, createMcpDeps(client, source), options);
  }

  function logAssistantEntry(entry: AiJournalEntry): void {
    const { activeVault } = loadGlobalSettings();
    if (activeVault) appendVaultJournal(activeVault.path, { source: 'assistant', ...entry });
  }

  async function approvePending(id: string): Promise<{ ok: boolean; message: string }> {
    const req = writeQueue.get(id);
    if (!req || req.status !== 'pending') {
      return { ok: false, message: 'Demande introuvable ou déjà traitée.' };
    }
    const vault = host.getVaults().find((v) => v.id === req.vaultId);
    if (!vault) {
      writeQueue.reject(id, now());
      return { ok: false, message: 'Coffre cible introuvable.' };
    }
    const { settings, locked } = loadVaultPolicy(vault);
    const activeId = host.getActiveVaultId();
    const writeToolName =
      req.operation.kind === 'create'
        ? 'create_file'
        : req.operation.kind === 'edit'
          ? 'edit_file'
          : req.operation.kind === 'move'
            ? 'move_file'
            : 'delete_file';
    if (!isVaultAllowedForAi(vault.id, activeId, settings)) {
      appendVaultJournal(vault.path, {
        at: now().toISOString(),
        action: req.action,
        tool: writeToolName,
        ...(req.source ? { source: req.source } : {}),
        path: req.operation.path,
        decision: 'deny',
        reason: 'Coffre retiré des coffres autorisés avant confirmation.',
        resultSummary: 'Refusé : coffre retiré des coffres autorisés',
        client: req.client,
        vault: vault.name,
      });
      writeQueue.reject(id, now());
      return { ok: false, message: 'Ce coffre n’est plus autorisé pour l’IA.' };
    }
    const decision = decideAiAction(settings, locked, {
      action: req.action,
      path: req.operation.path,
      ...(req.operation.kind === 'move' ? { destPath: req.operation.destPath } : {}),
    });
    if (decision.decision === 'deny') {
      appendVaultJournal(vault.path, {
        at: now().toISOString(),
        action: req.action,
        tool: writeToolName,
        ...(req.source ? { source: req.source } : {}),
        path: req.operation.path,
        decision: 'deny',
        reason: `Refusé à l’exécution : ${decision.reason}`,
        resultSummary: `Refusé : ${decision.reason}`,
        client: req.client,
        vault: vault.name,
      });
      writeQueue.reject(id, now());
      return { ok: false, message: decision.reason };
    }

    const result = await writeQueue.approve(
      id,
      async (approvedReq) => {
        await executeWriteOnVault(vault, approvedReq.operation);
      },
      now(),
    );
    const approvedProof =
      req.operation.kind === 'create'
        ? `Note créée (+${formatNumberFr(req.operation.content.length)} car.) — approuvé`
        : req.operation.kind === 'edit'
          ? `Note modifiée (${formatNumberFr(req.operation.content.length)} car.) — approuvé`
          : req.operation.kind === 'move'
            ? `Déplacé vers ${req.operation.destPath} — approuvé`
            : 'Déplacé vers la corbeille — approuvé';
    appendVaultJournal(vault.path, {
      at: now().toISOString(),
      action: req.action,
      tool: writeToolName,
      ...(req.source ? { source: req.source } : {}),
      path: req.operation.kind === 'move' ? `${req.operation.path} → ${req.operation.destPath}` : req.operation.path,
      decision: result.ok ? 'allow' : 'error',
      reason: result.ok ? `Approuvé par l’utilisatrice (${id}).` : `Échec après approbation : ${result.message}`,
      resultSummary: result.ok ? approvedProof : `Erreur : ${result.message.slice(0, 120)}`,
      client: req.client,
      vault: vault.name,
    });
    return { ok: result.ok, message: result.message };
  }

  function rejectPending(id: string): { ok: boolean; message: string } {
    const req = writeQueue.get(id);
    const result = writeQueue.reject(id, now());
    if (result.ok && req) {
      const vault = host.getVaults().find((v) => v.id === req.vaultId);
      if (vault) {
        const writeToolName =
          req.operation.kind === 'create'
            ? 'create_file'
            : req.operation.kind === 'edit'
              ? 'edit_file'
              : req.operation.kind === 'move'
                ? 'move_file'
                : 'delete_file';
        appendVaultJournal(vault.path, {
          at: now().toISOString(),
          action: req.action,
          tool: writeToolName,
          ...(req.source ? { source: req.source } : {}),
          path: req.operation.kind === 'move' ? `${req.operation.path} → ${req.operation.destPath}` : req.operation.path,
          decision: 'deny',
          reason: `Refusé par l’utilisatrice (${id}).`,
          resultSummary: 'Refusé par l’utilisatrice',
          client: req.client,
          vault: vault.name,
        });
      }
    }
    return { ok: result.ok, message: result.message };
  }

  // Lecture légère du journal de chaque coffre enregistré (aucun scan de coffre).
  async function listAllJournals(): Promise<AiJournalEntry[]> {
    await flushVaultJournals();
    const vaults = host.getVaults();
    const lists = await Promise.all(
      vaults.map(async (v) => {
        const file = path.join(v.path, ...AI_JOURNAL_PATH.split('/'));
        try {
          const raw = await fs.promises.readFile(file, 'utf-8');
          return parseAiJournal(raw).map((entry) => (entry.vault ? entry : { ...entry, vault: v.name }));
        } catch {
          return [] as AiJournalEntry[];
        }
      }),
    );
    return mergeAiJournals(lists);
  }

  // Efface uniquement le fichier local `.123ecriture/ai-journal.json` (jamais aucune note).
  async function clearAllJournals(): Promise<void> {
    await flushVaultJournals();
    const vaults = host.getVaults();
    await Promise.all(
      vaults.map(async (v) => {
        const file = path.join(v.path, ...AI_JOURNAL_PATH.split('/'));
        try {
          await fs.promises.access(file);
          await fs.promises.writeFile(file, '[]', 'utf-8');
        } catch {
          // Pas de journal dans ce coffre.
        }
      }),
    );
  }

  return {
    loadGlobalSettings,
    loadVaultPolicy,
    listAuthorizedVaults,
    createMcpDeps,
    callTool,
    logAssistantEntry,
    writeQueue,
    listPending: (): AiPendingWriteRequest[] => writeQueue.listPending(),
    approvePending,
    rejectPending,
    listAllJournals,
    clearAllJournals,
  };
}
