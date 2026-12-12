// ✒️ 123ECRITURE — lib/timeline/timelineEvents.ts — événements de la frise depuis l'index (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Une note apparaît dans la frise si elle porte un supertag au rôle
// « Chronologique » (lui-même ou hérité d'un parent) et que son champ de
// DÉBUT contient une date lisible (flexDate.ts). Le champ de FIN, s'il est
// rempli, en fait une période ; une période écrite dans le champ de début
// (« 1200–1250 ») aussi.
//
// Lit l'INDEX DES LIENS (tags + propriétés de chaque note) : le coffre
// n'est jamais relu. La version asynchrone travaille par tranches de 8 ms
// (createSlicer) : l'interface ne fige pas sur un gros coffre.
//
//////////////////////////////////////////////////////////////////////////////

import { createSlicer } from '../search/yieldToEventLoop';
import { cellText } from '../supertags/supertagTable';
import { ancestorChain, chronoFields, fieldKeyIn, foldTag, resolveFields, type Supertag } from '../supertags/supertags';
import { formatFlexDate, parseFlexRange } from './flexDate';

export type TimelineEntry = { tags: readonly string[]; data: Record<string, unknown> };

export type TimelineEvent = {
  key: string;
  relPath: string;
  title: string;
  tagId: string;
  tagName: string;
  icon: string | null;
  color: string;
  start: number;
  end: number;
  // Événement ponctuel (une seule date) : dessiné en losange à « start » ;
  // [start, end[ = étendue de sa précision (toute l'année pour « 1200 »).
  point: boolean;
  startApprox: boolean;
  endApprox: boolean;
  label: string;
  preview: { name: string; value: string }[];
};

export const FALLBACK_COLORS = ['#7c6cf0', '#3b82f6', '#0ea5a4', '#22a06b', '#d97706', '#e5484d', '#d6409f', '#6b7280'];

export type ChronoSpec = { tag: Supertag; startName: string; endName: string | null; color: string; previewNames: string[] };

// Supertags chronologiques (rôle propre ou hérité) indexés par nom replié.
export function chronoSpecs(supertags: readonly Supertag[]): Map<string, ChronoSpec> {
  const out = new Map<string, ChronoSpec>();
  supertags.forEach((tag, i) => {
    const cf = chronoFields(supertags, tag.id);
    if (!cf || !cf.start) return;
    const color = ancestorChain(supertags, tag.id).find((t) => t.color)?.color ?? FALLBACK_COLORS[i % FALLBACK_COLORS.length];
    const skip = new Set([cf.start.name.toLowerCase(), cf.end?.name.toLowerCase()]);
    const previewNames = resolveFields(supertags, tag.id).filter((f) => !skip.has(f.name.toLowerCase())).map((f) => f.name).slice(0, 6);
    out.set(foldTag(tag.name), { tag, startName: cf.start.name, endName: cf.end?.name ?? null, color, previewNames });
  });
  return out;
}

function titleOf(relPath: string): string {
  const file = relPath.split('/').pop() ?? relPath;
  return file.replace(/\.(md|mdx|markdown)$/i, '');
}

export function eventsOfNote(relPath: string, entry: TimelineEntry, specs: Map<string, ChronoSpec>): TimelineEvent[] {
  if (specs.size === 0 || entry.tags.length === 0) return [];
  const out: TimelineEvent[] = [];
  const done = new Set<string>();
  for (const raw of entry.tags) {
    const spec = specs.get(foldTag(raw));
    if (!spec) continue;
    const pairKey = spec.startName.toLowerCase() + '|' + (spec.endName ?? '').toLowerCase();
    if (done.has(pairKey)) continue;
    done.add(pairKey);
    const sk = fieldKeyIn(entry.data, spec.startName);
    if (sk === null) continue;
    const range = parseFlexRange(entry.data[sk]);
    if (!range) continue;
    let end = range.to?.end ?? range.from.end;
    let endApprox = range.to?.approx ?? range.from.approx;
    let point = range.to === null;
    let label = range.to ? formatFlexDate(range.from) + ' – ' + formatFlexDate(range.to) : formatFlexDate(range.from);
    if (spec.endName) {
      const ek = fieldKeyIn(entry.data, spec.endName);
      const er = ek === null ? null : parseFlexRange(entry.data[ek]);
      const to = er ? (er.to ?? er.from) : null;
      if (to && to.end > range.from.start) {
        end = to.end;
        endApprox = to.approx;
        point = false;
        label = formatFlexDate(range.from) + ' – ' + formatFlexDate(to);
      }
    }
    const preview: { name: string; value: string }[] = [];
    for (const name of spec.previewNames) {
      const k = fieldKeyIn(entry.data, name);
      const v = k === null ? '' : cellText(entry.data[k]);
      if (v) preview.push({ name, value: v.length > 80 ? v.slice(0, 79) + '…' : v });
      if (preview.length >= 4) break;
    }
    out.push({
      key: relPath + '#' + pairKey,
      relPath,
      title: titleOf(relPath),
      tagId: spec.tag.id,
      tagName: spec.tag.name,
      icon: spec.tag.icon ?? null,
      color: spec.color,
      start: range.from.start,
      end,
      point,
      startApprox: range.from.approx,
      endApprox,
      label,
      preview,
    });
  }
  return out;
}

export function sortEvents(events: TimelineEvent[]): TimelineEvent[] {
  return events.sort((a, b) => a.start - b.start || a.end - b.end || a.title.localeCompare(b.title, 'fr'));
}

export function extractTimelineEvents(supertags: readonly Supertag[], entries: Iterable<[string, TimelineEntry]>): TimelineEvent[] {
  const specs = chronoSpecs(supertags);
  const out: TimelineEvent[] = [];
  if (specs.size === 0) return out;
  for (const [relPath, entry] of entries) for (const e of eventsOfNote(relPath, entry, specs)) out.push(e);
  return sortEvents(out);
}

// Même calcul, par tranches (rend la main toutes les ~8 ms) ; annulable.
export async function extractTimelineEventsAsync(
  supertags: readonly Supertag[],
  entries: Iterable<[string, TimelineEntry]>,
  signal?: AbortSignal,
): Promise<TimelineEvent[]> {
  const specs = chronoSpecs(supertags);
  const out: TimelineEvent[] = [];
  if (specs.size === 0) return out;
  const tick = createSlicer({ signal });
  for (const [relPath, entry] of entries) {
    await tick();
    for (const e of eventsOfNote(relPath, entry, specs)) out.push(e);
  }
  return sortEvents(out);
}
