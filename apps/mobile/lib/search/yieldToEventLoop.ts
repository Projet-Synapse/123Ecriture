// ✒️ 123ECRITURE — lib/search/yieldToEventLoop.ts — rendre la main entre deux tranches de calcul
//////////////////////////////////////////////////////////////////////////////
//
// Les recherches longues (contenu des notes, outil search de l’Assistant) travaillent
// par TRANCHES de quelques millisecondes (voir `createSlicer`) et rendent la
// main à la boucle d'évènements entre deux tranches : la saisie, le défilement
// et le rendu restent fluides, et une recherche obsolète peut être annulée.
//
// `await Promise.resolve()` ne suffit PAS : une micro-tâche ne laisse jamais
// passer un évènement clavier ni un rendu. Il faut une macro-tâche :
//   • setImmediate (Node/main process Electron, React Native/Hermes) ;
//   • sinon MessageChannel (navigateurs, renderer Electron) — contrairement à
//     setTimeout(0), pas de plancher de 4 ms après 5 appels imbriqués ;
//   • sinon setTimeout(0).
//
//////////////////////////////////////////////////////////////////////////////

type Resolver = () => void;

// Type minimal (les tsconfig du renderer et du process main n'ont pas les
// mêmes bibliothèques : ni DOM ni Node ne doivent être requis ici).
type MiniChannel = { port1: { onmessage: (() => void) | null }; port2: { postMessage: (value: unknown) => void } };

let channel: MiniChannel | null = null;
const waiting: Resolver[] = [];

function viaMessageChannel(): Promise<void> {
  if (!channel) {
    channel = new (MessageChannel as unknown as new () => MiniChannel)();
    channel.port1.onmessage = () => {
      const resolve = waiting.shift();
      if (resolve) resolve();
    };
  }
  return new Promise<void>((resolve) => {
    waiting.push(resolve);
    channel?.port2.postMessage(null);
  });
}

export function yieldToEventLoop(): Promise<void> {
  if (typeof setImmediate === 'function') return new Promise<void>((resolve) => setImmediate(resolve));
  if (typeof MessageChannel !== 'undefined') return viaMessageChannel();
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

//////// Tranches de calcul + annulation ////////////////////////////////////

export const DEFAULT_SLICE_MS = 8;

export class SearchAbortedError extends Error {
  constructor() {
    super('Recherche annulée.');
    this.name = 'AbortError';
  }
}

export type SliceControl = {
  signal?: AbortSignal;
  // Durée maximale de calcul continu avant de rendre la main (défaut 8 ms).
  sliceMs?: number;
};

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}

// Retourne `tick()` : à appeler régulièrement dans une boucle (par exemple
// à chaque fichier). Ne coûte presque rien tant que la tranche n'est pas
// écoulée ; sinon rend la main, puis lève SearchAbortedError si la recherche
// a été annulée entre-temps.
export function createSlicer(control?: SliceControl): () => Promise<void> {
  const sliceMs = control?.sliceMs ?? DEFAULT_SLICE_MS;
  const signal = control?.signal;
  let sliceStart = nowMs();
  return async () => {
    if (signal?.aborted) throw new SearchAbortedError();
    if (nowMs() - sliceStart < sliceMs) return;
    await yieldToEventLoop();
    if (signal?.aborted) throw new SearchAbortedError();
    sliceStart = nowMs();
  };
}
