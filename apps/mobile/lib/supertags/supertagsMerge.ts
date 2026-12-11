// ✒️ 123ECRITURE — lib/supertags/supertagsMerge.ts — conflit de synchro de supertags.json
//////////////////////////////////////////////////////////////////////////////
//
// Deux appareils ont modifié `.123ecriture/supertags.json` entre deux
// synchros :
//   • AVEC base vérifiée : fusion structurée générique (configMerge.ts) —
//     par supertag (tableau à `id`), puis clé par clé, puis par champ ; un
//     côté inchangé ne l'emporte jamais ; conflit réel → le plus récent.
//   • SANS base (premier envoi, base perdue) : UNION par supertag — chaque
//     supertag présent d'un seul côté est gardé, un supertag modifié des
//     deux côtés prend la version du côté le plus récent (`updatedAt` du
//     supertag, sinon le côté désigné par l'appelant). On ne peut pas
//     savoir qu'un supertag a été supprimé : il revient (rien n'est perdu,
//     le pire cas est de le supprimer à nouveau).
// Un cycle d'héritage né de la fusion est coupé à la lecture
// (supertags.ts, ancestorChain).
//
//////////////////////////////////////////////////////////////////////////////

import { normalizeSupertagsFile, serializeSupertags, type Supertag } from './supertags';

type Side = 'local' | 'remote';

function parse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function time(tag: Supertag): number {
  const t = tag.updatedAt ? Date.parse(tag.updatedAt) : NaN;
  return Number.isFinite(t) ? t : NaN;
}

// Fusion sans base. null = un côté illisible (l'appelant applique sa règle).
export function mergeSupertagsWithoutBase(localText: string, remoteText: string, newer: Side): string | null {
  const l = parse(localText);
  const r = parse(remoteText);
  if (l === undefined || r === undefined) return null;
  const local = normalizeSupertagsFile(l).supertags;
  const remote = normalizeSupertagsFile(r).supertags;
  const localById = new Map(local.map((t) => [t.id, t]));
  const out: Supertag[] = [];
  const done = new Set<string>();
  // Ordre du cloud (référence partagée), puis les supertags propres au local.
  for (const rt of remote) {
    const lt = localById.get(rt.id);
    done.add(rt.id);
    if (!lt) {
      out.push(rt);
      continue;
    }
    const tl = time(lt);
    const tr = time(rt);
    if (Number.isFinite(tl) && Number.isFinite(tr) && tl !== tr) out.push(tl > tr ? lt : rt);
    else out.push(newer === 'local' ? lt : rt);
  }
  for (const lt of local) if (!done.has(lt.id)) out.push(lt);
  // Deux supertags de même nom créés sur deux appareils : le second garde
  // son id (aucune perte) — l'interface signale le doublon.
  return serializeSupertags({ version: 1, supertags: out });
}
