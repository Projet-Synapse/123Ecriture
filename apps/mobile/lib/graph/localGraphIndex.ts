// ✒️ 123ECRITURE — lib/graph/localGraphIndex.ts — index du coffre pour le graphe LOCAL
//////////////////////////////////////////////////////////////////////////////
//
// Le graphe local (lib/graph/localGraph.ts) a besoin, pour CHAQUE note du
// coffre, de ses liens `[[...]]` (sortants ET, par déduction, entrants), de
// ses tags, de ses pièces jointes, du groupe de couleur gagnant et de la
// forme demandée. Ce module les lit (une seule fois par note, mis en cache)
// et assemble l'index dirigé de lib/graph/linkIndex.ts.
//
// Pourquoi pas l'index de l’Assistant (lib/ai/aiGraphIndex.ts) : même principe de
// lecture et de cache, mais il ne garde ni tags ni pièces jointes, il est
// filtré par ce que l'IA a le droit de voir (verrous 🔒) et partager son
// cache le viderait à chaque changement de groupes de l'un ou de l'autre. Les
// briques communes (extractWikiLinks, buildLinkIndex, classifyGraphEntry,
// extractNoteFacets) sont, elles, réutilisées telles quelles.
//
// Invariants du fichier :
//   • Pas de contenu conservé : seulement liens, tags, pièces jointes, rang
//     de groupe et forme de chaque note.
//   • Cache en mémoire, un seul coffre à la fois. Une note déjà lue n'est
//     relue que si sa date de modification a changé ; sur Android (SAF) la
//     date donnée par la liste vaut « maintenant » et ne dit rien : la note
//     est alors gardée GRAPH_INDEX_TTL_MS (2 min) puis relue. Un changement
//     de groupes de couleur vide le cache (le rang du groupe en dépend).
//   • Lectures en parallèle (12), annulables (`signal`) : les notes déjà lues
//     restent en cache. Un échec de lecture = note sans lien, jamais une
//     erreur qui bloque le graphe.
//   • La note OUVERTE est relue depuis l'éditeur, pas depuis le disque
//     (`refreshFromContent`) ; l'index n'est reconstruit que si ses liens,
//     tags ou pièces jointes ont VRAIMENT changé (taper du texte ordinaire
//     ne coûte rien).
//   • `readNote` et `now` injectés : testable sans coffre.
//
//////////////////////////////////////////////////////////////////////////////

import { extractNoteFacets } from './graphFacets';
import { classifyGraphEntry, compileGroupQuery, type CompiledGroupQuery, type GraphGroup, type GraphGroupEntry } from './graphGroups';
import { shapeFromProperties } from './graphShapes';
import { extractAttachmentTargets, type LocalGraphData, type LocalNoteMeta } from './localGraph';
import { buildLinkIndex, extractWikiLinks } from './linkIndex';

export const LOCAL_INDEX_MAX_NOTES = 3000;
export const LOCAL_INDEX_TTL_MS = 120_000;
export const LOCAL_INDEX_CONCURRENCY = 12;

type CachedNote = {
  modifiedAt: number;
  readAt: number;
  mtimeUnreliable: boolean;
  links: string[];
  embeds: string[];
  tags: string[];
  group: number;
  shape: LocalNoteMeta['shape'];
};

type Cache = { vaultKey: string; groupsKey: string; notes: Map<string, CachedNote> };

type TreeNote = { relPath: string; name: string; kind: VaultEntryKind; modifiedAt: number };

let cache: Cache | null = null;
// Dernier index assemblé : rendu tel quel quand rien n'a changé.
let lastBuilt: { key: string; data: LocalGraphData } | null = null;

export function resetLocalGraphCache(): void {
  cache = null;
  lastBuilt = null;
}

function baseNameOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

function collectNotes(tree: readonly VaultTreeNode[]): TreeNote[] {
  const out: TreeNote[] = [];
  const walk = (nodes: readonly VaultTreeNode[]) => {
    for (const node of nodes) {
      if (node.type === 'folder') walk(node.children ?? []);
      else out.push({ relPath: node.relPath, name: node.name, kind: node.kind, modifiedAt: node.modifiedAt });
    }
  };
  walk(tree);
  return out.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

function groupsOf(groups: readonly GraphGroup[] | undefined): { active: GraphGroup[]; compiled: CompiledGroupQuery[]; key: string } {
  const active = (groups ?? []).filter((g) => g.query.trim());
  return { active, compiled: active.map((g) => compileGroupQuery(g.query)), key: JSON.stringify(active.map((g) => g.query)) };
}

// Tout ce que le graphe local retient d'UNE note, depuis son contenu.
function analyseNote(
  note: { relPath: string; name: string; kind: VaultEntryKind },
  content: string | undefined,
  compiled: readonly CompiledGroupQuery[],
): Pick<CachedNote, 'links' | 'embeds' | 'tags' | 'group' | 'shape'> {
  const isMarkdown = note.kind === 'markdown';
  const text = isMarkdown ? content : undefined;
  const facets = text ? extractNoteFacets(text, true) : null;
  const entry: GraphGroupEntry = {
    relPath: note.relPath,
    name: baseNameOf(note.name),
    fileName: note.relPath.slice(note.relPath.lastIndexOf('/') + 1),
    kind: note.kind,
  };
  return {
    links: text ? extractWikiLinks(text) : [],
    embeds: text ? extractAttachmentTargets(text) : [],
    tags: facets?.tags ?? [],
    group: compiled.length > 0 ? classifyGraphEntry(entry, content, compiled) : -1,
    shape: facets ? shapeFromProperties(facets.data) : null,
  };
}

function assemble(notes: readonly TreeNote[], cached: ReadonlyMap<string, CachedNote>, unreadNotes: number): LocalGraphData {
  const rawLinks = new Map<string, string[]>();
  for (const note of notes) {
    const item = cached.get(note.relPath);
    if (item) rawLinks.set(note.relPath, item.links);
  }
  const index = buildLinkIndex(
    notes.map((n) => ({ relPath: n.relPath, name: baseNameOf(n.name) })),
    rawLinks,
  );
  const meta = new Map<string, LocalNoteMeta>();
  for (const note of notes) {
    const item = cached.get(note.relPath);
    if (!item) continue;
    meta.set(note.relPath, {
      tags: item.tags,
      // Un embed qui mène à une note du coffre n'est pas une pièce jointe.
      attachments: item.embeds.filter((target) => !index.resolve(target)),
      group: item.group,
      shape: item.shape,
    });
  }
  return { index, meta, unreadNotes };
}

export async function loadLocalGraphData(options: {
  // Identifiant du coffre actif (le cache ne sert qu'à lui).
  vaultKey: string;
  tree: readonly VaultTreeNode[];
  readNote: (relPath: string) => Promise<string>;
  groups?: readonly GraphGroup[];
  signal?: AbortSignal;
  now?: () => number;
  maxNotes?: number;
}): Promise<LocalGraphData> {
  const now = options.now ?? Date.now;
  const startedAt = now();
  const { compiled, key: groupsKey } = groupsOf(options.groups);
  const all = collectNotes(options.tree);
  // Les notes Markdown portent les liens : elles passent avant les autres
  // fichiers si le coffre dépasse la limite de lecture.
  const readable = all.filter((n) => n.kind === 'markdown').slice(0, options.maxNotes ?? LOCAL_INDEX_MAX_NOTES);

  if (!cache || cache.vaultKey !== options.vaultKey || cache.groupsKey !== groupsKey) {
    cache = { vaultKey: options.vaultKey, groupsKey, notes: new Map() };
  }
  const current = cache;
  const toRead: TreeNote[] = [];
  for (const note of readable) {
    const hit = current.notes.get(note.relPath);
    const fresh = hit && (hit.mtimeUnreliable ? startedAt - hit.readAt < LOCAL_INDEX_TTL_MS : hit.modifiedAt === note.modifiedAt);
    if (!fresh) toRead.push(note);
  }

  const queue = [...toRead];
  await Promise.all(
    Array.from({ length: Math.min(LOCAL_INDEX_CONCURRENCY, queue.length) }, async () => {
      for (let note = queue.shift(); note && !options.signal?.aborted; note = queue.shift()) {
        let content: string | undefined;
        try {
          content = await options.readNote(note.relPath);
        } catch {
          content = undefined;
        }
        if (options.signal?.aborted) return;
        const modifiedAt = Number.isFinite(note.modifiedAt) ? note.modifiedAt : startedAt;
        current.notes.set(note.relPath, {
          modifiedAt,
          readAt: now(),
          mtimeUnreliable: Math.abs(modifiedAt - startedAt) < 5000,
          ...analyseNote(note, content, compiled),
        });
      }
    }),
  );
  if (options.signal?.aborted) {
    const aborted = new Error('Annulé');
    aborted.name = 'AbortError';
    throw aborted;
  }

  // Fichiers non Markdown (toiles, graphiques, code) : rien à lire, mais un
  // groupe par chemin ou par nom peut les colorer.
  for (const note of all) {
    if (note.kind === 'markdown') continue;
    const modifiedAt = Number.isFinite(note.modifiedAt) ? note.modifiedAt : startedAt;
    if (current.notes.get(note.relPath)?.modifiedAt === modifiedAt) continue;
    current.notes.set(note.relPath, { modifiedAt, readAt: startedAt, mtimeUnreliable: false, ...analyseNote(note, undefined, compiled) });
  }

  // Notes disparues du coffre : on les oublie.
  const present = new Set([...readable, ...all.filter((n) => n.kind !== 'markdown')].map((n) => n.relPath));
  for (const relPath of current.notes.keys()) if (!present.has(relPath)) current.notes.delete(relPath);

  const buildKey = buildKeyOf(options.vaultKey, groupsKey, all);
  if (toRead.length === 0 && lastBuilt?.key === buildKey) return lastBuilt.data;
  const data = assemble(all, current.notes, Math.max(0, all.filter((n) => n.kind === 'markdown').length - readable.length));
  lastBuilt = { key: buildKey, data };
  return data;
}

function buildKeyOf(vaultKey: string, groupsKey: string, all: readonly TreeNote[]): string {
  return `${vaultKey}\u0001${groupsKey}\u0001${all.map((n) => n.relPath).join('\u0000')}`;
}

function signatureOf(item: Pick<CachedNote, 'links' | 'embeds' | 'tags' | 'group' | 'shape'>): string {
  return JSON.stringify([item.links, item.embeds, item.tags, item.group, item.shape]);
}

// La note OUVERTE vient d'être modifiée dans l'éditeur : met à jour son entrée
// depuis `content`. Renvoie `data` inchangé (même objet) si ses liens, tags et
// pièces jointes n'ont pas bougé, sinon un index reconstruit — l'appelant
// compare les références pour savoir s'il faut redessiner.
export function refreshFromContent(
  data: LocalGraphData,
  tree: readonly VaultTreeNode[],
  relPath: string,
  content: string,
  groups?: readonly GraphGroup[],
): LocalGraphData {
  if (!cache || !data.index.notes.has(relPath)) return data;
  const { compiled, key } = groupsOf(groups);
  if (key !== cache.groupsKey) return data;
  const all = collectNotes(tree);
  const note = all.find((n) => n.relPath === relPath);
  if (!note || note.kind !== 'markdown') return data;
  const next = analyseNote(note, content, compiled);
  const previous = cache.notes.get(relPath);
  if (previous && signatureOf(previous) === signatureOf(next)) return data;
  cache.notes.set(relPath, {
    modifiedAt: previous?.modifiedAt ?? Date.now(),
    readAt: Date.now(),
    mtimeUnreliable: previous?.mtimeUnreliable ?? true,
    ...next,
  });
  const rebuilt = assemble(all, cache.notes, data.unreadNotes);
  lastBuilt = { key: buildKeyOf(cache.vaultKey, cache.groupsKey, all), data: rebuilt };
  return rebuilt;
}

// Graphe local depuis l'INDEX DES LIENS de l'app (lib/linkIndex) : aucune
// lecture de fichier. Les groupes de couleur qui ne regardent que le chemin
// ou le nom sont évalués ici ; ceux qui interrogent le CONTENU
// (`groupsNeedContent`) restent servis par loadLocalGraphData (lecture).
export function groupsNeedContent(groups?: readonly GraphGroup[]): boolean {
  return groupsOf(groups).compiled.some((q) => q?.needsContent);
}

export function groupsNeedRawText(groups?: readonly GraphGroup[]): boolean {
  return groupsOf(groups).compiled.some((q) => q?.needsRawText);
}

export function localGraphDataFromIndex(
  snapshot: { files: readonly { relPath: string; name: string; kind: VaultEntryKind; modifiedAt: number }[]; entries: ReadonlyMap<string, { links: { target: string }[]; embeds: string[]; tags: string[]; data: Record<string, unknown> }> },
  groups?: readonly GraphGroup[],
): LocalGraphData {
  const { compiled } = groupsOf(groups);
  const all = [...snapshot.files].sort((a, b) => a.relPath.localeCompare(b.relPath));
  const cached = new Map<string, CachedNote>();
  let unread = 0;
  for (const note of all) {
    const entry = snapshot.entries.get(note.relPath);
    if (!entry && note.kind === 'markdown') unread += 1;
    const groupEntry: GraphGroupEntry = {
      relPath: note.relPath,
      name: baseNameOf(note.name),
      fileName: note.relPath.slice(note.relPath.lastIndexOf('/') + 1),
      kind: note.kind,
    };
    cached.set(note.relPath, {
      modifiedAt: note.modifiedAt,
      readAt: 0,
      mtimeUnreliable: false,
      links: entry ? entry.links.map((l) => l.target) : [],
      embeds: entry?.embeds ?? [],
      tags: entry?.tags ?? [],
      group: compiled.length > 0 ? classifyGraphEntry(groupEntry, undefined, compiled, entry ? { tags: entry.tags, data: entry.data } : undefined) : -1,
      shape: entry ? shapeFromProperties(entry.data) : null,
    });
  }
  return assemble(all, cached, unread);
}
