import { describe, expect, it, vi } from 'vitest';

import {
  LINK_REWRITE_BATCH_SIZE,
  createSequentialTaskQueue,
  runInBoundedBatches,
} from './linkRewriteQueue';

describe('createSequentialTaskQueue', () => {
  it('exécute les tâches enchaînées strictement dans l’ordre FIFO sans chevauchement', async () => {
    const queue = createSequentialTaskQueue();
    const events: string[] = [];
    let running = 0;
    let maxRunning = 0;

    const makeTask = (id: string, delayMs: number) => async () => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      events.push(`start:${id}`);
      await new Promise((r) => setTimeout(r, delayMs));
      events.push(`end:${id}`);
      running -= 1;
      return id;
    };

    const p1 = queue.enqueue(makeTask('A', 20));
    const p2 = queue.enqueue(makeTask('B', 5));
    const p3 = queue.enqueue(makeTask('C', 5));
    expect(queue.pendingCount()).toBe(3);

    const results = await Promise.all([p1, p2, p3]);
    expect(results).toEqual(['A', 'B', 'C']);
    expect(maxRunning).toBe(1);
    expect(events).toEqual(['start:A', 'end:A', 'start:B', 'end:B', 'start:C', 'end:C']);
    expect(queue.pendingCount()).toBe(0);
  });

  it('isole une erreur sans bloquer les tâches suivantes', async () => {
    const onError = vi.fn();
    const queue = createSequentialTaskQueue(onError);
    const ran: string[] = [];

    const p1 = queue.enqueue(async () => {
      ran.push('first');
      throw new Error('boom');
    });
    const p2 = queue.enqueue(async () => {
      ran.push('second');
      return 42;
    });

    expect(await p1).toBeUndefined();
    expect(await p2).toBe(42);
    expect(ran).toEqual(['first', 'second']);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(queue.pendingCount()).toBe(0);
  });
});

describe('runInBoundedBatches', () => {
  it('traite tous les éléments sans en manquer aucun en respectant la concurrence bornée', async () => {
    const items = Array.from({ length: 25 }, (_, i) => i);
    const processed: number[] = [];
    let active = 0;
    let maxActive = 0;
    let yields = 0;

    await runInBoundedBatches(
      items,
      async (item) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await Promise.resolve();
        processed.push(item);
        active -= 1;
      },
      {
        batchSize: 8,
        yieldBetweenBatches: true,
        yieldFn: async () => {
          yields += 1;
        },
      },
    );

    expect(processed.sort((a, b) => a - b)).toEqual(items);
    expect(maxActive).toBeLessThanOrEqual(8);
    expect(maxActive).toBeGreaterThan(1);
    // 25 items / 8 = 4 lots → 3 yields entre lots (pas après le dernier)
    expect(yields).toBe(3);
  });

  it('gère une liste vide et une taille de lot par défaut positive', async () => {
    expect(LINK_REWRITE_BATCH_SIZE).toBeGreaterThanOrEqual(8);
    const worker = vi.fn(async () => {});
    const yieldFn = vi.fn(async () => {});
    await runInBoundedBatches([], worker, { yieldFn });
    expect(worker).not.toHaveBeenCalled();
    expect(yieldFn).not.toHaveBeenCalled();
  });
});
