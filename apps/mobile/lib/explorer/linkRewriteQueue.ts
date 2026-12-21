// ✒️ 123ECRITURE — lib/explorer/linkRewriteQueue.ts — file séquentielle & lots bornés
//////////////////////////////////////////////////////////////////////////////
//
// Exécute la réécriture des liens internes en arrière-plan après un
// déplacement sans bloquer l'interface :
//   • File séquentielle FIFO (createSequentialTaskQueue) : si l'utilisatrice
//     enchaîne plusieurs déplacements rapides, chaque passe s'exécute l'une
//     après l'autre pour éviter toute course critique sur les mêmes notes.
//     Une erreur sur une tâche n'interrompt jamais les suivantes.
//   • Lots parallèles bornés (runInBoundedBatches) : traite N fichiers en
//     parallèle (défaut 10) avec une micro-pause entre les lots pour laisser
//     respirer le thread UI, sans jamais sauter aucun fichier.
//
//////////////////////////////////////////////////////////////////////////////

export const LINK_REWRITE_BATCH_SIZE = 10;

export type SequentialTaskQueue = {
  /** Enfile une tâche asynchrone ; retourne une promesse résolue quand elle s'achève. */
  enqueue: <T>(task: () => Promise<T>) => Promise<T | undefined>;
  /** Nombre de tâches actuellement en attente ou en cours. */
  pendingCount: () => number;
};

/**
 * File d'exécution FIFO strictement séquentielle. Les erreurs sont transmises
 * au gestionnaire `onError` (ou loggées) sans casser la chaîne de promesses.
 */
export function createSequentialTaskQueue(
  onError?: (error: unknown) => void,
): SequentialTaskQueue {
  let tail: Promise<void> = Promise.resolve();
  let pending = 0;

  return {
    enqueue<T>(task: () => Promise<T>): Promise<T | undefined> {
      pending += 1;
      let result: T | undefined;
      const run = tail.then(async () => {
        try {
          result = await task();
        } catch (error) {
          if (onError) {
            onError(error);
          } else {
            console.error('[vault] tâche de réécriture en arrière-plan échouée :', error);
          }
        } finally {
          pending = Math.max(0, pending - 1);
        }
      });
      tail = run;
      return run.then(() => result);
    },
    pendingCount: () => pending,
  };
}

export type BoundedBatchOptions = {
  /** Nombre maximal d'éléments traités simultanément dans un lot (défaut 10). */
  batchSize?: number;
  /** Cède la main à la boucle d'événements entre deux lots (défaut true). */
  yieldBetweenBatches?: boolean;
  /** Fonction de yield injectable pour les tests (défaut setTimeout 0). */
  yieldFn?: () => Promise<void>;
};

const defaultYield = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/**
 * Exécute `worker` sur chaque élément de `items` par lots parallèles de taille
 * bornée, en préservant l'intégralité de la liste et en cédant éventuellement
 * le fil d'exécution entre deux lots.
 */
export async function runInBoundedBatches<T>(
  items: readonly T[],
  worker: (item: T, index: number) => Promise<void>,
  options: BoundedBatchOptions = {},
): Promise<void> {
  const batchSize = Math.max(1, Math.floor(options.batchSize ?? LINK_REWRITE_BATCH_SIZE));
  const shouldYield = options.yieldBetweenBatches ?? true;
  const yieldFn = options.yieldFn ?? defaultYield;

  for (let start = 0; start < items.length; start += batchSize) {
    const end = Math.min(items.length, start + batchSize);
    const batch: Promise<void>[] = [];
    for (let i = start; i < end; i++) {
      batch.push(worker(items[i], i));
    }
    await Promise.all(batch);
    if (shouldYield && end < items.length) {
      await yieldFn();
    }
  }
}
