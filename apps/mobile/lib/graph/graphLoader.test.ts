import { describe, expect, it } from 'vitest';

import { loadGraphLinks, planGraphReads, type GraphLoadFlush } from './graphLoader';
import { createGraphModel } from './graphModel';

const note = (relPath: string, kind: VaultEntryKind = 'markdown'): VaultTreeNode => ({
  type: 'note',
  relPath,
  name: relPath.slice(relPath.lastIndexOf('/') + 1),
  kind,
} as VaultTreeNode);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('planGraphReads', () => {
  it('Markdown d’abord, puis le reste ; limite appliquée dans cet ordre', () => {
    const tree: VaultTreeNode[] = [
      note('d.excalidraw', 'excalidraw'),
      { type: 'folder', relPath: 'F', name: 'F', children: [note('F/a.md'), note('F/b.canvas', 'canvas')] },
      note('c.mdx'),
    ];
    const plan = planGraphReads(tree, 3);
    expect(plan.notes.map((n) => n.relPath)).toEqual(['F/a.md', 'c.mdx', 'd.excalidraw']);
    expect(plan.total).toBe(4);
    expect(plan.truncated).toBe(true);
    expect(planGraphReads(tree).truncated).toBe(false);
  });
});

describe('loadGraphLinks', () => {
  const tree: VaultTreeNode[] = ['A', 'B', 'C', 'D'].map((n) => note(`${n}.md`));
  const contents: Record<string, string> = { 'A.md': '[[B]]', 'B.md': '[[C]]', 'C.md': '[[D]]', 'D.md': '' };

  it('les nœuds existent AVANT toute lecture ; les liens arrivent par lots, puis un lot final', async () => {
    const model = createGraphModel(tree);
    expect(model.nodes).toHaveLength(4);
    const flushes: GraphLoadFlush[] = [];
    let t = 0;
    const progress = await loadGraphLinks(model, planGraphReads(tree), {
      readNote: async (p) => {
        await sleep(2);
        return contents[p];
      },
      onFlush: (f) => flushes.push(f),
      concurrency: 1,
      flushMs: 1,
      now: () => (t += 5),
    });
    expect(progress).toEqual({ done: 4, total: 4, failed: 0 });
    expect(flushes.length).toBeGreaterThan(1);
    expect(flushes[flushes.length - 1].final).toBe(true);
    expect(flushes.slice(0, -1).every((f) => !f.final)).toBe(true);
    expect(flushes.flatMap((f) => f.edges)).toHaveLength(3);
    expect(model.edges).toHaveLength(3);
    // Progression croissante.
    const dones = flushes.map((f) => f.progress.done);
    expect([...dones].sort((a, b) => a - b)).toEqual(dones);
  });

  it('une lecture qui échoue ou qui dépasse le délai est comptée illisible et ne bloque pas la suite', async () => {
    const model = createGraphModel(tree);
    const seen: string[] = [];
    const progress = await loadGraphLinks(model, planGraphReads(tree), {
      readNote: async (p) => {
        if (p === 'A.md') throw new Error('SAF');
        if (p === 'B.md') return new Promise<string>(() => undefined); // jamais résolue
        return contents[p];
      },
      onContent: (p) => seen.push(p),
      onFlush: () => undefined,
      readTimeoutMs: 20,
    });
    expect(progress.failed).toBe(2);
    expect(progress.done).toBe(4);
    expect(seen.sort()).toEqual(['A.md', 'B.md', 'C.md', 'D.md']);
    expect(model.edges).toEqual([{ source: 'C.md', target: 'D.md' }]);
  });

  it('annulable : plus de lecture ni de rappel après abort', async () => {
    const model = createGraphModel(tree);
    const control = new AbortController();
    let reads = 0;
    let flushes = 0;
    const run = loadGraphLinks(model, planGraphReads(tree), {
      readNote: async (p) => {
        reads += 1;
        await sleep(5);
        return contents[p];
      },
      onFlush: () => {
        flushes += 1;
      },
      signal: control.signal,
      concurrency: 1,
    });
    await sleep(1);
    control.abort();
    await run;
    expect(reads).toBe(1);
    expect(flushes).toBe(0);
  });

  it('coffre vide : un seul lot final', async () => {
    const model = createGraphModel([]);
    const flushes: GraphLoadFlush[] = [];
    await loadGraphLinks(model, planGraphReads([]), { readNote: async () => '', onFlush: (f) => flushes.push(f) });
    expect(flushes).toHaveLength(1);
    expect(flushes[0].final).toBe(true);
  });

  it('respecte la concurrence demandée', async () => {
    const many: VaultTreeNode[] = Array.from({ length: 30 }, (_, i) => note(`N${i}.md`));
    const model = createGraphModel(many);
    let active = 0;
    let peak = 0;
    await loadGraphLinks(model, planGraphReads(many), {
      readNote: async () => {
        active += 1;
        peak = Math.max(peak, active);
        await sleep(2);
        active -= 1;
        return 'x';
      },
      onFlush: () => undefined,
      concurrency: 5,
    });
    expect(peak).toBe(5);
  });
});
