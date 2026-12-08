// ✒️ 123ECRITURE — lib/graph/graphFocus.ts — mode focus de la vue graphique
//////////////////////////////////////////////////////////////////////////////
//
// Se focaliser sur une ou plusieurs notes : elles et leurs voisins jusqu'à
// une profondeur de 1 à 3 liens restent nets, le reste est estompé ou masqué.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN), testé dans graphFocus.test.ts.
//   • Liens NON orientés (comme les arêtes du graphe) ; parcours en largeur
//     borné par la profondeur : O(nœuds + arêtes).
//   • Lecture tolérante du réglage persisté (profondeur ramenée à 1–3, notes
//     dédoublonnées, plafond) ; focus sans note = pas de focus.
//
//////////////////////////////////////////////////////////////////////////////

export type FocusMode = 'dim' | 'hide';
export type GraphFocus = { ids: string[]; depth: number; mode: FocusMode };

export const MIN_FOCUS_DEPTH = 1;
export const MAX_FOCUS_DEPTH = 3;
export const MAX_FOCUS_NOTES = 50;

export function clampDepth(depth: unknown): number {
  const d = typeof depth === 'number' && Number.isFinite(depth) ? Math.round(depth) : MIN_FOCUS_DEPTH;
  return Math.max(MIN_FOCUS_DEPTH, Math.min(MAX_FOCUS_DEPTH, d));
}

export function normalizeGraphFocus(raw: unknown): GraphFocus | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const ids = Array.isArray(rec.ids)
    ? [...new Set(rec.ids.filter((v): v is string => typeof v === 'string' && v.length > 0))].slice(0, MAX_FOCUS_NOTES)
    : [];
  if (ids.length === 0) return undefined;
  return { ids, depth: clampDepth(rec.depth), mode: rec.mode === 'hide' ? 'hide' : 'dim' };
}

// Distance (en liens) de chaque nœud atteint depuis les notes du focus,
// jusqu'à `depth` ; les notes du focus sont à 0. Les autres sont absents.
export function focusNeighborhood(
  ids: readonly string[],
  edges: readonly { source: string; target: string }[],
  depth: number,
): Map<string, number> {
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    if (e.source === e.target) continue;
    (adj.get(e.source) ?? adj.set(e.source, []).get(e.source))?.push(e.target);
    (adj.get(e.target) ?? adj.set(e.target, []).get(e.target))?.push(e.source);
  }
  const limit = clampDepth(depth);
  const dist = new Map<string, number>();
  let frontier: string[] = [];
  for (const id of ids) {
    if (dist.has(id)) continue;
    dist.set(id, 0);
    frontier.push(id);
  }
  for (let d = 1; d <= limit && frontier.length > 0; d++) {
    const next: string[] = [];
    for (const v of frontier) {
      for (const w of adj.get(v) ?? []) {
        if (dist.has(w)) continue;
        dist.set(w, d);
        next.push(w);
      }
    }
    frontier = next;
  }
  return dist;
}

// Ajoute / retire une note du focus (un focus vidé disparaît).
export function toggleFocusNote(focus: GraphFocus | undefined, id: string): GraphFocus | undefined {
  const ids = focus?.ids ?? [];
  const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
  return normalizeGraphFocus({ depth: focus?.depth ?? 1, mode: focus?.mode ?? 'dim', ids: next });
}
