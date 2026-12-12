// ✒️ 123ECRITURE — lib/supertags/coherence.ts — cohérence du monde (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Signale, sans jamais rien modifier :
//   • champ OBLIGATOIRE vide (champ marqué « required ») ;
//   • lien vers une note qui ne porte pas le supertag ATTENDU (« expects »,
//     nom d'un supertag ; ses descendants comptent) — ou vers une note
//     absente ;
//   • dates incohérentes : fin avant début (rôle Chronologique).
// Tout passe par l'INDEX des liens (tags + données de chaque note) : pas de
// relecture du coffre, pas de calcul à la frappe.
//
//////////////////////////////////////////////////////////////////////////////

import { parseFlexRange } from '../timeline/flexDate';
import { createLinkResolver, linkRaws, type LinkResolver } from './relations';
import { chronoFields, descendantIds, fieldKeyIn, fieldsForNote, findSupertag, foldTag, supertagsForTags, type Supertag } from './supertags';

export type CoherenceEntry = { tags: readonly string[]; data: Record<string, unknown> };
export type CoherenceIssue = { kind: 'required' | 'link' | 'dates'; field: string; message: string };

// Cibles des liens : résolution PAR CHEMIN (lib/supertags/relations) et
// tags repliés de chaque note.
export type CoherenceTargets = { resolve: LinkResolver; tags: Map<string, Set<string>> };
export function tagsByNoteKey(entries: Iterable<[string, CoherenceEntry]>): CoherenceTargets {
  const tags = new Map<string, Set<string>>();
  for (const [relPath, e] of entries) tags.set(relPath, new Set(e.tags.map(foldTag)));
  return { resolve: createLinkResolver(tags.keys()), tags };
}

const empty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

export function noteIssues(supertags: readonly Supertag[], entry: CoherenceEntry, targets: CoherenceTargets, relPath = ''): CoherenceIssue[] {
  const matched = supertagsForTags(supertags, [...entry.tags]);
  if (matched.length === 0) return [];
  const out: CoherenceIssue[] = [];
  for (const { fields } of fieldsForNote(supertags, matched)) {
    for (const f of fields) {
      const key = fieldKeyIn(entry.data, f.name);
      const value = key === null ? undefined : entry.data[key];
      if (f.required && empty(value) && f.type !== 'formula') out.push({ kind: 'required', field: f.name, message: '« ' + f.name + ' » est obligatoire et vide' });
      if (f.type === 'link' && f.expects && !empty(value)) {
        const exp = supertags.find((t) => foldTag(t.name) === foldTag(f.expects ?? ''));
        const okNames = new Set<string>([foldTag(f.expects)]);
        if (exp) for (const id of descendantIds(supertags, exp.id)) { const d = findSupertag(supertags, id); if (d) okNames.add(foldTag(d.name)); }
        for (const raw of linkRaws(value)) {
          const path = targets.resolve(raw, relPath);
          const tags = path === null ? undefined : targets.tags.get(path);
          if (!tags) out.push({ kind: 'link', field: f.name, message: '« ' + f.name + ' » pointe vers une note absente (' + raw + ')' });
          else if (![...tags].some((t) => okNames.has(t))) out.push({ kind: 'link', field: f.name, message: '« ' + f.name + ' » pointe vers une note sans #' + f.expects });
        }
      }
    }
  }
  const seen = new Set<string>();
  for (const tag of matched) {
    const cf = chronoFields(supertags, tag.id);
    if (!cf?.start || !cf.end || seen.has(cf.start.id + cf.end.id)) continue;
    seen.add(cf.start.id + cf.end.id);
    const sk = fieldKeyIn(entry.data, cf.start.name);
    const ek = fieldKeyIn(entry.data, cf.end.name);
    const s = sk === null ? null : parseFlexRange(entry.data[sk]);
    const e = ek === null ? null : parseFlexRange(entry.data[ek]);
    if (s && e && (e.to ?? e.from).end < s.from.start) out.push({ kind: 'dates', field: cf.end.name, message: '« ' + cf.end.name + ' » est avant « ' + cf.start.name + ' »' });
  }
  return out;
}

export function vaultIssues(supertags: readonly Supertag[], entries: ReadonlyMap<string, CoherenceEntry>): { relPath: string; issues: CoherenceIssue[] }[] {
  const targets = tagsByNoteKey(entries);
  const out: { relPath: string; issues: CoherenceIssue[] }[] = [];
  for (const [relPath, e] of entries) {
    const issues = noteIssues(supertags, e, targets, relPath);
    if (issues.length > 0) out.push({ relPath, issues });
  }
  return out.sort((a, b) => a.relPath.localeCompare(b.relPath, 'fr'));
}
