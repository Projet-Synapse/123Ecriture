// ✒️ 123ECRITURE — lib/supertags/relations.ts — relations dans les deux sens (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Un champ de type lien (ex. « Faction » → [[Les Ailés]]) peut déclarer une
// relation inverse (ex. « Membres »). La note cible affiche alors la liste
// des notes qui pointent vers elle par ce champ : CALCULÉE depuis l'index
// des liens (lib/linkIndex : tags + données de chaque note), jamais écrite
// dans les fichiers, et sans relire le coffre.
//
// Résolution d'un lien PAR CHEMIN (comme Obsidian), sans casse ni accents :
//   • [[Dossier/Les Ailés]] → la note dont le chemin finit par ce dossier/nom ;
//   • [[Les Ailés]] → la note de ce nom ; s'il y a des homonymes : celle du
//     même dossier que la note qui écrit le lien, sinon le chemin le plus
//     court (puis l'ordre alphabétique).
// Deux notes homonymes dans des dossiers différents ne se confondent plus.
//
//////////////////////////////////////////////////////////////////////////////

import { fieldKeyIn, foldTag, resolveFields, type ResolvedField, type Supertag } from './supertags';

export type RelationEntry = { tags: readonly string[]; data: Record<string, unknown> };
export type InverseRelation = { name: string; field: ResolvedField; tagName: string; notes: { relPath: string; title: string }[] };

export const noteKey = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

export function titleOfPath(relPath: string): string {
  return (relPath.split('/').pop() ?? relPath).replace(/\.(md|mdx|markdown)$/i, '');
}

// Cibles d'une valeur de champ lien (texte, [[lien]], liste), en clés.
export function linkTargets(value: unknown): string[] {
  const out: string[] = [];
  for (const v of Array.isArray(value) ? value : [value]) {
    if (typeof v !== 'string') continue;
    const found = [...v.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)].map((m) => m[1]);
    for (const raw of found.length > 0 ? found : [v]) {
      const name = titleOfPath(raw.trim());
      if (name) out.push(noteKey(name));
    }
  }
  return out;
}

// Cibles brutes (chemin ou nom, sans extension ni alias).
export function linkRaws(value: unknown): string[] {
  const out: string[] = [];
  for (const v of Array.isArray(value) ? value : [value]) {
    if (typeof v !== 'string') continue;
    const found = [...v.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)].map((m) => m[1]);
    for (const raw of found.length > 0 ? found : [v]) {
      const clean = raw.trim().replace(/^\.?\//, '').replace(/\.(md|mdx|markdown)$/i, '');
      if (clean) out.push(clean);
    }
  }
  return out;
}

const pathKey = (relPath: string) => noteKey(relPath.replace(/\.(md|mdx|markdown)$/i, ''));
const folderOf = (relPath: string) => relPath.split('/').slice(0, -1).join('/');

export type LinkResolver = (raw: string, fromPath: string) => string | null;

// Un résolveur pour tout l'index (une passe ; à mémoriser par index).
export function createLinkResolver(paths: Iterable<string>): LinkResolver {
  const byName = new Map<string, string[]>();
  for (const p of paths) {
    const k = noteKey(titleOfPath(p));
    const list = byName.get(k);
    if (list) list.push(p);
    else byName.set(k, [p]);
  }
  for (const list of byName.values()) list.sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length || a.localeCompare(b, 'fr'));
  return (raw, fromPath) => {
    const list = byName.get(noteKey(titleOfPath(raw)));
    if (!list) return null;
    if (raw.includes('/')) {
      const want = noteKey(raw);
      return list.find((p) => pathKey(p) === want || pathKey(p).endsWith('/' + want)) ?? null;
    }
    if (list.length === 1) return list[0];
    const dir = folderOf(fromPath);
    return list.find((p) => folderOf(p) === dir) ?? list[0];
  };
}

// Champs lien avec relation inverse, par supertag replié (héritage compris).
export function inverseFieldsByTag(supertags: readonly Supertag[]): Map<string, { field: ResolvedField; tagName: string }[]> {
  const out = new Map<string, { field: ResolvedField; tagName: string }[]>();
  for (const t of supertags) {
    const list = resolveFields(supertags, t.id)
      .filter((f) => f.type === 'link' && f.inverse && f.inverse.trim())
      .map((field) => ({ field, tagName: t.name }));
    if (list.length > 0) out.set(foldTag(t.name), list);
  }
  return out;
}

// Relations inverses de la note « relPath » : un passage sur les entrées
// de l'index (pas sur les fichiers).
export function inverseRelations(
  supertags: readonly Supertag[],
  entries: Iterable<[string, RelationEntry]>,
  relPath: string,
  byTag: Map<string, { field: ResolvedField; tagName: string }[]> = inverseFieldsByTag(supertags),
  resolver?: LinkResolver,
): InverseRelation[] {
  if (byTag.size === 0) return [];
  const list = [...entries];
  const resolve = resolver ?? createLinkResolver([relPath, ...list.map(([p]) => p).filter((p) => p !== relPath)]);
  entries = list;
  const groups = new Map<string, InverseRelation>();
  for (const [path, entry] of entries) {
    if (path === relPath) continue;
    const seen = new Set<string>();
    for (const tag of entry.tags) {
      for (const { field, tagName } of byTag.get(foldTag(tag)) ?? []) {
        if (seen.has(field.id)) continue;
        seen.add(field.id);
        const key = fieldKeyIn(entry.data, field.name);
        if (key === null || !linkRaws(entry.data[key]).some((raw) => resolve(raw, path) === relPath)) continue;
        const inv = (field.inverse ?? '').trim();
        const gk = inv.toLowerCase();
        const g = groups.get(gk) ?? { name: inv, field, tagName, notes: [] };
        g.notes.push({ relPath: path, title: titleOfPath(path) });
        groups.set(gk, g);
      }
    }
  }
  const out = [...groups.values()];
  for (const g of out) g.notes.sort((a, b) => a.title.localeCompare(b.title, 'fr'));
  return out.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}
