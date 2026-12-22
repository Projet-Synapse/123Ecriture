// ✒️ 123ECRITURE — lib/graph/linkIndex.ts — index DIRIGÉ des liens [[...]] entre notes
//////////////////////////////////////////////////////////////////////////////
//
// Le graphe du coffre (liens sortants, rétroliens, voisins, notes les plus
// connectées, orphelines) sous forme de fonctions PURES, sans écran ni
// lecture de fichier : on leur donne la liste des notes et, pour chacune,
// les cibles `[[...]]` qu'elle contient. Sert aux outils graphe de l’Assistant
// (lib/ai/aiSourceGraph.ts) ; la vue graphique (GraphView.tsx) réutilise
// `extractWikiLinks` d'ici, pour qu'une même syntaxe soit lue partout.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN/Electron), testé dans linkIndex.test.ts.
//   • Les cibles sont résolues comme dans l'éditeur (createWikilinkResolver :
//     nom, chemin, extension tolérée, alias et ancre ignorés). Un lien non
//     résolu, ou qui vise la note elle-même, n'est pas une arête.
//   • DIRIGÉ : GraphView fusionne A→B et B→A en une seule arête (non
//     orienté, nécessaire au dessin). Ici on garde le sens : sortants et
//     rétroliens sont distincts. Le « degré » d'une note reste, comme dans
//     la vue graphique, son nombre de VOISINS distincts (A→B et B→A = 1).
//   • Seules les notes passées en entrée existent : l'appelant filtre ce que
//     l'IA a le droit de voir AVANT de construire l'index (verrous 🔒,
//     dossiers verrouillés) — un lien vers une note cachée n'apparaît jamais.
//
// SOMMAIRE :
//   1. Lecture des liens — extractWikiLinks
//   2. Construction de l'index — buildLinkIndex
//   3. Requêtes — voisins, plus connectées, orphelines
//
//////////////////////////////////////////////////////////////////////////////

import { createWikilinkResolver } from '../notes/wikilinkResolution';

//////// 1. Lecture des liens — extractWikiLinks /////////////////////////////

export function extractWikiLinks(content: string): string[] {
  const out: string[] = [];
  const regex = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    const target = match[1].trim();
    if (target) out.push(target);
  }
  return out;
}

//////// 2. Construction de l'index — buildLinkIndex /////////////////////////

export type LinkNote = { relPath: string; name: string };

export type LinkIndexNote = LinkNote & { folder: string };

export type LinkIndex = {
  notes: Map<string, LinkIndexNote>;
  // relPath → chemins des notes visées / qui la visent (sans doublon, triés).
  out: Map<string, string[]>;
  in: Map<string, string[]>;
  // Liens `[[...]]` qui ne mènent à aucune note connue (compte global).
  unresolved: number;
  resolve: (rawTarget: string) => LinkIndexNote | null;
};

export function folderOf(relPath: string): string {
  const slash = relPath.lastIndexOf('/');
  return slash === -1 ? '' : relPath.slice(0, slash);
}

// `rawLinks` : relPath → cibles brutes (sortie d'extractWikiLinks).
export function buildLinkIndex(notes: readonly LinkNote[], rawLinks: ReadonlyMap<string, readonly string[]>): LinkIndex {
  const indexed = new Map<string, LinkIndexNote>();
  for (const note of notes) {
    if (!indexed.has(note.relPath)) indexed.set(note.relPath, { ...note, folder: folderOf(note.relPath) });
  }
  const list = [...indexed.values()];
  // Un résolveur par dossier d'origine : à homonymes, la note du MÊME dossier
  // gagne, comme au clic dans l'éditeur (wikilinkResolution.ts). Un résolveur
  // par note serait quadratique ; par dossier, c'est peu.
  const byFolder = new Map<string, ReturnType<typeof createWikilinkResolver<LinkIndexNote>>>();
  const resolverFor = (folder: string) => {
    let resolver = byFolder.get(folder);
    if (!resolver) {
      resolver = createWikilinkResolver(list, folder ? `${folder}/_` : '_');
      byFolder.set(folder, resolver);
    }
    return resolver;
  };
  const rootResolver = createWikilinkResolver(list);
  const outSets = new Map<string, Set<string>>();
  const inSets = new Map<string, Set<string>>();
  for (const note of list) {
    outSets.set(note.relPath, new Set());
    inSets.set(note.relPath, new Set());
  }
  let unresolved = 0;
  for (const note of list) {
    for (const raw of rawLinks.get(note.relPath) ?? []) {
      const target = resolverFor(note.folder).resolve(raw);
      if (target === 'self') continue;
      if (!target) {
        unresolved += 1;
        continue;
      }
      if (target.relPath === note.relPath) continue;
      outSets.get(note.relPath)?.add(target.relPath);
      inSets.get(target.relPath)?.add(note.relPath);
    }
  }
  const sorted = (sets: Map<string, Set<string>>) => {
    const result = new Map<string, string[]>();
    for (const [key, set] of sets) result.set(key, [...set].sort((a, b) => a.localeCompare(b)));
    return result;
  };
  return {
    notes: indexed,
    out: sorted(outSets),
    in: sorted(inSets),
    unresolved,
    resolve: (rawTarget) => {
      const hit = rootResolver.resolve(rawTarget);
      return hit && hit !== 'self' ? hit : null;
    },
  };
}

//////// 3. Requêtes — voisins, plus connectées, orphelines //////////////////

export function neighborsOf(index: LinkIndex, relPath: string): string[] {
  const set = new Set<string>([...(index.out.get(relPath) ?? []), ...(index.in.get(relPath) ?? [])]);
  return [...set].sort((a, b) => a.localeCompare(b));
}

export function degreeOf(index: LinkIndex, relPath: string): number {
  return neighborsOf(index, relPath).length;
}

export type NeighborHit = { relPath: string; depth: 1 | 2; via?: string };

// Voisins à profondeur 1 (liés dans un sens ou l'autre) puis 2 (voisins des
// voisins, hors la note elle-même), avec la note « par laquelle » on y arrive.
// Les plus connectées d'abord à chaque profondeur ; `max` borne le total.
export function neighborhood(index: LinkIndex, relPath: string, depth: 1 | 2, max: number): { hits: NeighborHit[]; total: number } {
  const byDegree = (a: string, b: string) => degreeOf(index, b) - degreeOf(index, a) || a.localeCompare(b);
  const first = neighborsOf(index, relPath).sort(byDegree);
  const seen = new Set<string>([relPath, ...first]);
  const hits: NeighborHit[] = first.map((p) => ({ relPath: p, depth: 1 as const }));
  if (depth === 2) {
    const second = new Map<string, string>();
    for (const via of first) {
      for (const p of neighborsOf(index, via)) {
        if (seen.has(p) || second.has(p)) continue;
        second.set(p, via);
      }
    }
    for (const p of [...second.keys()].sort(byDegree)) hits.push({ relPath: p, depth: 2, via: second.get(p) });
  }
  return { hits: hits.slice(0, Math.max(1, max)), total: hits.length };
}

// `folder` vide = tout le coffre ; sinon le dossier et ses sous-dossiers.
function inFolder(note: LinkIndexNote, folder: string): boolean {
  const f = folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
  if (!f) return true;
  const own = note.folder.toLowerCase();
  return own === f || own.startsWith(`${f}/`);
}

export function mostConnected(index: LinkIndex, folder: string, limit: number): { relPath: string; out: number; in: number; degree: number }[] {
  const rows = [...index.notes.values()]
    .filter((n) => inFolder(n, folder))
    .map((n) => ({ relPath: n.relPath, out: index.out.get(n.relPath)?.length ?? 0, in: index.in.get(n.relPath)?.length ?? 0, degree: degreeOf(index, n.relPath) }))
    .filter((r) => r.degree > 0);
  rows.sort((a, b) => b.degree - a.degree || b.in - a.in || a.relPath.localeCompare(b.relPath));
  return rows.slice(0, Math.max(1, limit));
}

export function orphanNotes(index: LinkIndex, folder: string): string[] {
  return [...index.notes.values()]
    .filter((n) => inFolder(n, folder) && degreeOf(index, n.relPath) === 0)
    .map((n) => n.relPath)
    .sort((a, b) => a.localeCompare(b));
}

export function notesInFolder(index: LinkIndex, folder: string): number {
  return [...index.notes.values()].filter((n) => inFolder(n, folder)).length;
}
