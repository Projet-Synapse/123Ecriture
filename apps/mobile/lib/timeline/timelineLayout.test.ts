import { describe, expect, it } from 'vitest';

import { extractTimelineEvents } from './timelineEvents';
import { createModel, fitViewport, hitTest, lanesFor, stepViewport, ticksFor, visibleItems, zoomAt, zoomBucket, type Viewport } from './timelineLayout';
import { normalizeSupertagsFile } from '../supertags/supertags';

function synth(n: number) {
  const supertags = normalizeSupertagsFile({
    supertags: [
      { id: 'ev', name: 'evenement', fields: [{ id: 'd', name: 'Début', type: 'flexdate' }, { id: 'f', name: 'Fin', type: 'flexdate' }], roles: { chronological: { start: 'd', end: 'f' } } },
      { id: 'b', name: 'bataille', extends: 'ev', fields: [] },
    ],
  }).supertags;
  const entries: [string, { tags: string[]; data: Record<string, unknown> }][] = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < n; i++) {
    const y = Math.floor(-3000 + rnd() * 5000);
    const data: Record<string, unknown> = { Début: i % 7 === 0 ? 'vers ' + y : i % 3 === 0 ? y + '-0' + (1 + (i % 9)) + '-1' + (i % 9) : String(y) };
    if (i % 4 === 0) data.Fin = String(y + 1 + Math.floor(rnd() * 80));
    entries.push(['Monde/Événement ' + i + '.md', { tags: [i % 2 ? 'bataille' : 'evenement'], data }]);
  }
  return { supertags, entries };
}

describe('vue', () => {
  it('le zoom garde le temps sous le curseur', () => {
    const vp: Viewport = { t0: 1000, scale: 1, y: 0 };
    const z = zoomAt(vp, 4, 300);
    expect(z.t0 + 300 / z.scale).toBeCloseTo(1300);
  });
  it('l’animation converge vers la cible', () => {
    let vp: Viewport = { t0: 0, scale: 1, y: 0 };
    const target = zoomAt(vp, 8, 200);
    let done = false;
    for (let i = 0; i < 120 && !done; i++) ({ vp, done } = stepViewport(vp, target, 200, 16));
    expect(done).toBe(true);
    expect(vp).toEqual(target);
  });
  it('graduations du millénaire au jour', () => {
    for (const span of [20000, 1000, 50, 2, 0.2, 0.02]) {
      const vp = fitViewport(1200, 1200 + span, 1000);
      const ticks = ticksFor(vp, 1000);
      expect(ticks.length).toBeGreaterThan(1);
      expect(ticks.length).toBeLessThan(40);
    }
    const bc = ticksFor(fitViewport(-600, -400, 1000), 1000).map((t) => t.label);
    expect(bc).toContain('500 av. J.-C.');
    expect(bc.some((l) => l.startsWith('501'))).toBe(false);
  });
});

describe('couloirs et culling', () => {
  it('pas de chevauchement dans un couloir', () => {
    const { supertags, entries } = synth(300);
    const model = createModel(extractTimelineEvents(supertags, entries));
    const b = zoomBucket(2);
    const { lane } = lanesFor(model, b);
    const byLane = new Map<number, number[]>();
    model.events.forEach((_, i) => byLane.set(lane[i], [...(byLane.get(lane[i]) ?? []), i]));
    for (const ids of byLane.values()) for (let k = 1; k < ids.length; k++) expect(model.events[ids[k]].start).toBeGreaterThanOrEqual(model.events[ids[k - 1]].start);
  });
  it('les éléments visibles et le test de survol', () => {
    const { supertags, entries } = synth(200);
    const model = createModel(extractTimelineEvents(supertags, entries));
    const vp = fitViewport(model.min, model.max, 1200);
    const items = visibleItems(model, vp, 1200, 800);
    expect(items.length).toBeGreaterThan(0);
    const it0 = items[0];
    expect(hitTest(items, model, it0.x0 + 2, it0.y + 6)?.index).toBe(it0.index);
  });

  it('PERF : 2000 événements — construction et coût par image', () => {
    const { supertags, entries } = synth(2000);
    let t = performance.now();
    const events = extractTimelineEvents(supertags, entries);
    const extractMs = performance.now() - t;
    t = performance.now();
    const model = createModel(events);
    lanesFor(model, zoomBucket(fitViewport(model.min, model.max, 1200).scale));
    const modelMs = performance.now() - t;
    // Zoom continu de la vue d'ensemble jusqu'au jour : 600 images.
    let vp = fitViewport(model.min, model.max, 1200);
    const frames: number[] = [];
    let maxVisible = 0;
    const buf: ReturnType<typeof visibleItems> = [];
    for (let i = 0; i < 600; i++) {
      const f0 = performance.now();
      vp = zoomAt(vp, 1.03, 600);
      visibleItems(model, vp, 1200, 800, buf);
      ticksFor(vp, 1200);
      frames.push(performance.now() - f0);
      maxVisible = Math.max(maxVisible, buf.length);
    }
    frames.sort((a, b) => a - b);
    const p95 = frames[Math.floor(frames.length * 0.95)];
    console.log('[perf frise] ' + JSON.stringify({ events: events.length, extractMs: +extractMs.toFixed(1), modelMs: +modelMs.toFixed(1), frameP50: +frames[300].toFixed(3), frameP95: +p95.toFixed(3), maxVisible, buckets: model.lanesCache.size }));
    expect(events.length).toBe(2000);
    expect(p95).toBeLessThan(8);
  });
});
