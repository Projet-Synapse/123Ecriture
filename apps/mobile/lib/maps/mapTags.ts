// ✒️ 123ECRITURE — lib/maps/mapTags.ts — rôle « 🗺️ Cartographique » des supertags (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Un supertag au rôle Cartographique (lui-même ou hérité d'un parent) fait
// apparaître ses notes sur la carte, avec sa couleur, comme le rôle
// Chronologique les fait apparaître dans la Frise.
// La POSITION ne vient jamais du frontmatter (réservé aux informations
// techniques des fichiers) : c'est l'épingle de la note dans
// `.123ecriture/maps.json`. Une note taguée sans épingle est listée « À
// placer ». Les tags viennent de l'index des liens : le coffre n'est pas relu.
//
//////////////////////////////////////////////////////////////////////////////

import { FALLBACK_COLORS } from '../timeline/timelineEvents';
import { ancestorChain, foldTag, resolveRole, type Supertag } from '../supertags/supertags';

export type CartoSpec = { id: string; name: string; icon: string | null; color: string };

// Supertags cartographiques (rôle propre ou hérité), par nom replié.
export function cartoSpecs(supertags: readonly Supertag[]): Map<string, CartoSpec> {
  const out = new Map<string, CartoSpec>();
  supertags.forEach((tag, i) => {
    if (!resolveRole(supertags, tag.id, 'cartographic')) return;
    const color = ancestorChain(supertags, tag.id).find((t) => t.color)?.color ?? FALLBACK_COLORS[i % FALLBACK_COLORS.length];
    out.set(foldTag(tag.name), { id: tag.id, name: tag.name, icon: tag.icon ?? null, color });
  });
  return out;
}

// Premier supertag cartographique d'une note (ordre de ses tags), ou null.
export function cartoTagOf(tags: readonly string[] | undefined, specs: ReadonlyMap<string, CartoSpec>): CartoSpec | null {
  if (!tags || specs.size === 0) return null;
  for (const raw of tags) {
    const s = specs.get(foldTag(raw));
    if (s) return s;
  }
  return null;
}

// Notes taguées cartographiques SANS épingle sur la carte (« À placer »),
// triées par nom ; plafonné (la liste reste légère sur un gros coffre).
export function unplacedNotes(
  entries: Iterable<[string, { tags: readonly string[] }]>,
  specs: ReadonlyMap<string, CartoSpec>,
  pinned: ReadonlySet<string>,
  limit = 200,
): { relPath: string; spec: CartoSpec }[] {
  const out: { relPath: string; spec: CartoSpec }[] = [];
  if (specs.size === 0) return out;
  for (const [relPath, entry] of entries) {
    if (pinned.has(relPath)) continue;
    const spec = cartoTagOf(entry.tags, specs);
    if (spec) out.push({ relPath, spec });
  }
  out.sort((a, b) => a.relPath.localeCompare(b.relPath, 'fr'));
  return out.slice(0, limit);
}
