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
import { linkTargets, noteKey, titleOfPath } from './relations';
import { chronoFields, descendantIds, fieldKeyIn, fieldsForNote, findSupertag, foldTag, supertagsForTags, type Supertag } from './supertags';

export type CoherenceEntry = { tags: readonly string[]; data: Record<string, unknown> };
export type CoherenceIssue = { kind: 'required' | 'link' | 'dates'; field: string; message: string };

// clé de note (titre replié) → tags repliés, pour vérifier les liens.
export function tagsByNoteKey(entries: Iterable<[string, CoherenceEntry]>): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const [relPath, e] of entries) out.set(noteKey(titleOfPath(relPath)), new Set(e.tags.map(foldTag)));
  return out;
}

const empty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

export function noteIssues(supertags: readonly Supertag[], entry: CoherenceEntry, targets: Map<string, Set<string>>): CoherenceIssue[] {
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
        for (const target of linkTargets(value)) {
          const tags = targets.get(target);
          if (!tags) out.push({ kind: 'link', field: f.name, message: '« ' + f.name + ' » pointe vers une note absente (' + target + ')' });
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
    const issues = noteIssues(supertags, e, targets);
    if (issues.length > 0) out.push({ relPath, issues });
  }
  return out.sort((a, b) => a.relPath.localeCompare(b.relPath, 'fr'));
}
