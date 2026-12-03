// ✒️ 123ECRITURE — lib/ai/ellieSourceGraph.ts — outils « vue graphique » d'Ellie (lecture seule)
//////////////////////////////////////////////////////////////////////////////
//
// Cinq outils qui répondent à partir de l'index des liens [[...]] du coffre
// (lib/graph/linkIndex.ts, chargé par ellieGraphIndex.ts) :
//   • graph_links     — liens sortants, rétroliens et groupe d'une note ;
//   • graph_neighbors — voisins à distance 1 ou 2 ;
//   • graph_top       — notes les plus connectées (d'un dossier) ;
//   • graph_orphans   — notes sans aucun lien ;
//   • graph_group     — groupe de couleur d'une note, ou la légende des groupes.
// Sorties COMPACTES (une ligne par note, chemin inclus pour read_file ;
// première ligne = résumé chiffré, reprise dans la démarche).
//
// Invariants du fichier :
//   • Module PUR, testé dans ellieSourceGraph.test.ts.
//   • Tout ce qui est rendu vient de l'index, construit sur les SEULES notes
//     visibles pour l'IA : aucun chemin, nom ou lien caché ne peut sortir ici.
//   • Un coffre trop gros pour l'index (GRAPH_TOOL_MAX_NOTES) donne une
//     réponse marquée « index partiel », jamais une erreur.
//
//////////////////////////////////////////////////////////////////////////////

import { degreeOf, mostConnected, neighborhood, notesInFolder, orphanNotes, type LinkIndex, type LinkIndexNote } from '../graph/linkIndex';
import type { EllieGraph } from './ellieGraphIndex';
import { foldLoose } from './vaultQuery';

const LIST_MAX = 25;

const COLOR_NAMES: Record<string, string> = {
  '#e5484d': 'rouge',
  '#f5a524': 'orange',
  '#30a46c': 'vert',
  '#3e8fd6': 'bleu',
  '#8e4ec6': 'violet',
  '#12a594': 'turquoise',
  '#e93d82': 'rose',
  '#978365': 'beige',
};

export function colorLabel(hex: string): string {
  return COLOR_NAMES[hex.trim().toLowerCase()] ?? hex;
}

function intArg(value: unknown, fallback: number, max: number): number {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? Math.min(max, n) : fallback;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function noteLine(note: LinkIndexNote): string {
  return `[[${note.name}]] (${note.relPath})`;
}

//////// Recherche d'une note par nom ou chemin ///////////////////////////////

export type FoundNote = { note: LinkIndexNote } | { candidates: LinkIndexNote[] } | null;

// Accepte « Nom », « [[Nom]] », « dossier/Nom », « dossier/Nom.md », un
// morceau de nom. Plusieurs notes de même nom → la liste, pas un choix au hasard.
export function findNote(index: LinkIndex, raw: string): FoundNote {
  const cleaned = raw.trim().replace(/^\[\[/, '').replace(/\]\]$/, '').split('|')[0].trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned) return null;
  const lower = foldLoose(cleaned);
  const notes = [...index.notes.values()];
  const exactPath = notes.find((n) => foldLoose(n.relPath) === lower);
  if (exactPath) return { note: exactPath };
  const byName = notes.filter((n) => foldLoose(n.name) === lower);
  if (byName.length === 1) return { note: byName[0] };
  if (byName.length > 1) return { candidates: byName.slice(0, 6) };
  const resolved = index.resolve(cleaned);
  if (resolved) return { note: resolved };
  const partial = notes.filter((n) => foldLoose(n.relPath).includes(lower));
  if (partial.length === 1) return { note: partial[0] };
  if (partial.length > 1) return { candidates: partial.slice(0, 6) };
  return null;
}

function notFound(raw: string, found: FoundNote): { text: string; isError: boolean } {
  if (found && 'candidates' in found) {
    return { text: `Plusieurs notes correspondent à « ${raw} » ; précise le chemin :\n${found.candidates.map((n) => `- ${noteLine(n)}`).join('\n')}`, isError: false };
  }
  return { text: `Note introuvable ou inaccessible : « ${raw} ». Utilise search pour trouver son chemin.`, isError: false };
}

function partialNote(graph: EllieGraph): string {
  return graph.truncated ? `\n(Index partiel : ${graph.truncated.kept} notes sur ${graph.truncated.total} — le coffre est très grand.)` : '';
}

function groupText(graph: EllieGraph, relPath: string): string {
  const i = graph.groupOf.get(relPath);
  if (i === undefined) return 'aucun groupe de couleur';
  const g = graph.groups[i];
  return `groupe ${colorLabel(g.color)} (requête « ${g.query.trim()} »)`;
}

//////// Définitions des outils ///////////////////////////////////////////////

const PATH_PROP = { type: 'string', description: 'Nom de la note ou chemin relatif (ex. « Roman/Chapitre 1.md »).' };
const FOLDER_PROP = { type: 'string', description: 'Dossier (et ses sous-dossiers). Vide = tout le coffre.' };

export const GRAPH_TOOL_DEFS = [
  {
    name: 'graph_links',
    description: 'Vue graphique : les notes que cite une note (liens [[...]] sortants), celles qui la citent (rétroliens) et son groupe de couleur.',
    inputSchema: { type: 'object', properties: { path: PATH_PROP }, required: ['path'] },
  },
  {
    name: 'graph_neighbors',
    description: 'Vue graphique : les notes liées à une note, à distance 1 (liées directement) ou 2 (voisines de ses voisines).',
    inputSchema: {
      type: 'object',
      properties: { path: PATH_PROP, depth: { type: 'number', description: '1 (défaut) ou 2.' }, limit: { type: 'number', description: 'Maximum de notes (défaut 30, max 60).' } },
      required: ['path'],
    },
  },
  {
    name: 'graph_top',
    description: 'Vue graphique : les notes les plus connectées (le plus de liens entrants et sortants), du coffre ou d’un dossier.',
    inputSchema: { type: 'object', properties: { folder: FOLDER_PROP, limit: { type: 'number', description: 'Maximum de notes (défaut 10, max 30).' } } },
  },
  {
    name: 'graph_orphans',
    description: 'Vue graphique : les notes orphelines, sans aucun lien entrant ni sortant, du coffre ou d’un dossier.',
    inputSchema: { type: 'object', properties: { folder: FOLDER_PROP, limit: { type: 'number', description: 'Maximum de notes (défaut 30, max 80).' } } },
  },
  {
    name: 'graph_group',
    description: 'Vue graphique : le groupe de couleur d’une note. Sans path : la liste des groupes de couleur définis et leur effectif.',
    inputSchema: { type: 'object', properties: { path: PATH_PROP } },
  },
] as const;

export const GRAPH_TOOL_NAMES: readonly string[] = GRAPH_TOOL_DEFS.map((t) => t.name);

//////// Exécution ////////////////////////////////////////////////////////////

export function runGraphTool(name: string, args: Record<string, unknown>, graph: EllieGraph): { text: string; isError: boolean } {
  const { index } = graph;
  const ok = (text: string) => ({ text: `${text}${partialNote(graph)}`, isError: false });

  if (name === 'graph_links') {
    const raw = str(args.path);
    if (!raw.trim()) return { text: 'Paramètre « path » manquant.', isError: true };
    const found = findNote(index, raw);
    if (!found || !('note' in found)) return notFound(raw, found);
    const note = found.note;
    const outs = index.out.get(note.relPath) ?? [];
    const ins = index.in.get(note.relPath) ?? [];
    const list = (paths: string[]) => {
      const lines = paths.slice(0, LIST_MAX).map((p) => `- ${noteLine(index.notes.get(p) as LinkIndexNote)}`);
      if (paths.length > LIST_MAX) lines.push(`… +${paths.length - LIST_MAX} autres`);
      return lines.length ? lines : ['- (aucun)'];
    };
    return ok(
      [
        `« ${note.name} » (${note.relPath}) : ${outs.length} lien(s) sortant(s), ${ins.length} rétrolien(s) ; ${groupText(graph, note.relPath)}.`,
        'Liens sortants (notes citées) :',
        ...list(outs),
        'Rétroliens (notes qui la citent) :',
        ...list(ins),
      ].join('\n'),
    );
  }

  if (name === 'graph_neighbors') {
    const raw = str(args.path);
    if (!raw.trim()) return { text: 'Paramètre « path » manquant.', isError: true };
    const found = findNote(index, raw);
    if (!found || !('note' in found)) return notFound(raw, found);
    const note = found.note;
    const depth = Number(args.depth) >= 2 ? 2 : 1;
    const limit = intArg(args.limit, 30, 60);
    const { hits, total } = neighborhood(index, note.relPath, depth, limit);
    const d1 = hits.filter((h) => h.depth === 1);
    const d2 = hits.filter((h) => h.depth === 2);
    const totalD1 = degreeOf(index, note.relPath);
    const head = `Voisinage de « ${note.name} » (${note.relPath}), profondeur ${depth} : ${totalD1} voisin(s) direct(s)${depth === 2 ? `, ${total - totalD1} à distance 2` : ''}.`;
    if (total === 0) return ok(`${head}\nCette note n’a aucun lien : elle est orpheline.`);
    const outs = new Set(index.out.get(note.relPath) ?? []);
    const ins = new Set(index.in.get(note.relPath) ?? []);
    const arrow = (p: string) => (outs.has(p) && ins.has(p) ? '↔' : outs.has(p) ? '→ citée par elle' : '← la cite');
    const lines = [head, 'Distance 1 :', ...d1.map((h) => `- ${noteLine(index.notes.get(h.relPath) as LinkIndexNote)} ${arrow(h.relPath)}`)];
    if (depth === 2) {
      lines.push('Distance 2 :');
      for (const h of d2) {
        const via = h.via ? index.notes.get(h.via) : null;
        lines.push(`- ${noteLine(index.notes.get(h.relPath) as LinkIndexNote)}${via ? ` via [[${via.name}]]` : ''}`);
      }
      if (d2.length === 0) lines.push('- (aucune)');
    }
    if (total > hits.length) lines.push(`… +${total - hits.length} autres : réduis la profondeur ou précise la note.`);
    return ok(lines.join('\n'));
  }

  if (name === 'graph_top' || name === 'graph_orphans') {
    const folder = str(args.folder).trim();
    const where = folder ? `dossier « ${folder} »` : 'tout le coffre';
    const inScope = notesInFolder(index, folder);
    if (inScope === 0) {
      return ok(`Aucune note dans ${where} (dossier introuvable, vide ou inaccessible). Utilise list_files pour voir les dossiers.`);
    }
    if (name === 'graph_top') {
      const limit = intArg(args.limit, 10, 30);
      const rows = mostConnected(index, folder, limit);
      if (rows.length === 0) return ok(`Notes les plus connectées (${where}) : aucune note n’a de lien sur ${inScope}.`);
      return ok(
        [
          `Notes les plus connectées (${where}) : ${rows.length} affichée(s) sur ${inScope} note(s).`,
          ...rows.map((r, i) => `${i + 1}. ${noteLine(index.notes.get(r.relPath) as LinkIndexNote)} — ${r.degree} voisin(s) (${r.out} sortant(s), ${r.in} rétrolien(s))`),
        ].join('\n'),
      );
    }
    const limit = intArg(args.limit, 30, 80);
    const orphans = orphanNotes(index, folder);
    const lines = [`Notes orphelines (${where}) : ${orphans.length} sur ${inScope} note(s), sans aucun lien entrant ni sortant.`];
    for (const p of orphans.slice(0, limit)) lines.push(`- ${noteLine(index.notes.get(p) as LinkIndexNote)}`);
    if (orphans.length > limit) lines.push(`… +${orphans.length - limit} autres : précise un dossier.`);
    return ok(lines.join('\n'));
  }

  if (name === 'graph_group') {
    const raw = str(args.path);
    if (raw.trim()) {
      const found = findNote(index, raw);
      if (!found || !('note' in found)) return notFound(raw, found);
      const note = found.note;
      return ok(`« ${note.name} » (${note.relPath}) : ${groupText(graph, note.relPath)}.`);
    }
    if (graph.groups.length === 0) {
      return ok('Groupes de couleur : aucun n’est défini (Vue graphique → Groupes de couleurs).');
    }
    const counts = graph.groups.map(() => 0);
    for (const i of graph.groupOf.values()) if (i >= 0 && i < counts.length) counts[i] += 1;
    return ok(
      [
        `Groupes de couleur : ${graph.groups.length} défini(s) (le premier qui reconnaît une note gagne).`,
        ...graph.groups.map((g, i) => `${i + 1}. ${colorLabel(g.color)} — requête « ${g.query.trim()} » — ${counts[i]} note(s)`),
      ].join('\n'),
    );
  }

  return { text: `Outil inconnu : ${name}`, isError: true };
}
