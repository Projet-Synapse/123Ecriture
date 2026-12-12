// ✒️ 123ECRITURE — lib/ai/ellieRuntime.ts — génération Ellie hors de l'écran
//////////////////////////////////////////////////////////////////////////////
//
// La page Ellie et le panneau 💬 sont démontés dès qu'on change de section.
// La génération ne doit PAS être annulée pour autant : seul le bouton Stop
// interrompt. Ce module garde la requête en cours (AbortController, brouillon
// streamé, conversation) en RAM, enregistre l'historique dans
// `.123ecriture/ellie-conversations.json`, et notifie l'écran à son retour
// (« Ellie écrit… » ou la réponse déjà terminée).
//
// Si l'appli est fermée pendant une génération, le message de l'utilisatrice
// a déjà été enregistré : au prochain lancement, une réponse
// « interrompue » est ajoutée plutôt que de laisser un silence.
//
//////////////////////////////////////////////////////////////////////////////

import type { AiGatewaySettings } from './aiPolicy';
import { runEllieTurn, type EllieNoteContext, type EllieTurnResult } from './ellieChat';
import { consultedPrompt, emptyLiveProcess, withErrorStep, type EllieLiveProcess } from './ellieProcess';
import { applyRegeneratedReply } from './ellieRegenerate';
import { formatEllieError, type EllieChatMessage, type EllieHttp } from './ellieClient';
import type { AiChatSettings } from './ellieSettings';
import type { EllieSetup } from './ellieSetup';
import { getEllieSessionConversation, setEllieSessionConversation } from './ellieSession';
import {
  ELLIE_CONVERSATIONS_PATH,
  mergeWithStored,
  newEllieMessageId,
  serializeEllieConversations,
  withInterruptedReply,
  type EllieConversation,
  type EllieStoredMessage,
} from './ellieStore';
import type { EllieAttachmentRef } from './ellieAttachments';
import type { McpDeps } from './mcpCore';

export type EllieConversationPersistence = {
  read: () => Promise<string | null | undefined>;
  write: (text: string) => Promise<void>;
};

export type EllieRuntimeSnapshot = {
  busy: boolean;
  regenerating: boolean;
  conversationId: string | null;
  draft: string;
  // Démarche en direct : étapes (recherche, lecture, web, outil serveur), raisonnement
  // et ce que fait l'assistant à cet instant (phase).
  process: EllieLiveProcess;
  // Début de la réponse en cours (ms) : sert au compteur « depuis 12 s ».
  startedAt: number | null;
  error: string | null;
  conversation: EllieConversation | null;
};

export type StartEllieTurnOptions = {
  conversation: EllieConversation;
  settings: AiChatSettings;
  gateway: AiGatewaySettings;
  history: EllieChatMessage[];
  userText: string;
  includeNote: boolean;
  note: EllieNoteContext | null;
  attachments?: EllieAttachmentRef[];
  http: EllieHttp;
  vault: McpDeps;
  persist: EllieConversationPersistence;
  // Si défini : régénération de cette réponse (variantes), pas un nouveau message.
  replaceAssistantId?: string;
  // Outils coupés, skills et consignes de la conversation (bulle « + »).
  setup?: EllieSetup;
};

const idle = (): EllieRuntimeSnapshot => ({
  busy: false,
  regenerating: false,
  conversationId: null,
  draft: '',
  process: emptyLiveProcess(),
  startedAt: null,
  error: null,
  conversation: null,
});

let snapshot: EllieRuntimeSnapshot = idle();
let abortCtrl: AbortController | null = null;
let generation = 0;
const listeners = new Set<(state: EllieRuntimeSnapshot) => void>();

function emit(patch: Partial<EllieRuntimeSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) listener(snapshot);
}

function maybeSyncSession(conversation: EllieConversation): void {
  const session = getEllieSessionConversation();
  if (!session || session.id === conversation.id) setEllieSessionConversation(conversation);
}

// File unique d'écritures (runtime + panneau) : une à la fois, relecture
// du disque et fusion, pour ne pas effacer les conversations d'un autre
// appareil déposées par la synchro.
let writeChain: Promise<void> = Promise.resolve();

export async function persistEllieConversationsList(
  persist: EllieConversationPersistence,
  list: readonly EllieConversation[],
): Promise<void> {
  const run = writeChain.then(async () => {
    // Un fichier encore absent (ENOENT) ne doit PAS empêcher la création.
    // Lire et écrire dans le même try/catch faisait échouer l'écriture
    // dès la première conversation : l'historique restait vide au redémarrage.
    let disk: string | null | undefined = null;
    try {
      disk = await persist.read();
    } catch {
      disk = null;
    }
    try {
      await persist.write(serializeEllieConversations(mergeWithStored(disk, list)));
    } catch {
      /* coffre indisponible : la session RAM reste la source */
    }
  });
  writeChain = run.then(() => undefined, () => undefined);
  await run;
}

export async function persistEllieConversation(
  persist: EllieConversationPersistence,
  conversation: EllieConversation,
): Promise<void> {
  await persistEllieConversationsList(persist, [conversation]);
}

export function resetElliePersistQueue(): void {
  writeChain = Promise.resolve();
}

export function createVaultElliePersistence(): EllieConversationPersistence {
  return {
    async read() {
      const vault = typeof window !== 'undefined' ? window.vault : undefined;
      if (!vault?.readNote) return null;
      try {
        return await vault.readNote(ELLIE_CONVERSATIONS_PATH);
      } catch {
        // Fichier encore absent : historique vide, à créer au premier message.
        return null;
      }
    },
    async write(text: string) {
      const vault = typeof window !== 'undefined' ? window.vault : undefined;
      if (!vault?.writeNote) return;
      await vault.writeNote(ELLIE_CONVERSATIONS_PATH, text);
    },
  };
}

export function applyEllieTurnResult(
  started: EllieConversation,
  result: EllieTurnResult,
  includeNote: boolean,
  note: EllieNoteContext | null,
  now = new Date(),
): EllieConversation {
  const userMsg = started.messages.at(-1);
  const pending = userMsg?.role === 'user' ? (userMsg.attachments ?? []) : [];
  const deniedPaths = new Set(result.deniedAttachments.map((d) => d.relPath));
  const kept = pending.filter(
    (item) =>
      result.attached.some((a) => a.relPath === item.relPath) ||
      (item.relPath === note?.relPath && includeNote && !deniedPaths.has(item.relPath)),
  );
  const confirmedUser: EllieStoredMessage =
    userMsg?.role === 'user' ? { ...userMsg, attachments: kept.length > 0 ? kept : undefined } : { id: newEllieMessageId(), role: 'user', content: '', at: now.toISOString() };
  const withKept: EllieConversation = {
    ...started,
    messages: userMsg?.role === 'user' ? [...started.messages.slice(0, -1), confirmedUser] : started.messages,
  };
  const at = now.toISOString();
  const assistant: EllieStoredMessage = {
    id: newEllieMessageId(now.getTime()),
    role: 'assistant',
    content: result.content || '(réponse vide)',
    at,
    process: result.process,
  };
  return { ...withKept, updatedAt: at, messages: [...withKept.messages, assistant] };
}

export function getEllieRuntimeSnapshot(): EllieRuntimeSnapshot {
  return snapshot;
}

export function subscribeEllieRuntime(listener: (state: EllieRuntimeSnapshot) => void): () => void {
  listeners.add(listener);
  listener(snapshot);
  return () => {
    listeners.delete(listener);
  };
}

// Annule uniquement la génération en cours (bouton Stop). Ne pas appeler
// au démontage de la page ou du panneau.
export function stopEllieTurn(): void {
  abortCtrl?.abort();
}

export function resetEllieRuntime(): void {
  generation += 1;
  const previous = abortCtrl;
  abortCtrl = null;
  snapshot = idle();
  previous?.abort();
}

export function startEllieTurn(options: StartEllieTurnOptions): boolean {
  if (snapshot.busy) return false;
  const seq = ++generation;
  const ctrl = new AbortController();
  abortCtrl = ctrl;
  emit({
    busy: true,
    regenerating: Boolean(options.replaceAssistantId),
    conversationId: options.conversation.id,
    draft: '',
    process: emptyLiveProcess(),
    startedAt: Date.now(),
    error: null,
    conversation: options.conversation,
  });
  maybeSyncSession(options.conversation);
  void runEllieTurnInBackground(seq, ctrl, options);
  return true;
}

function isStopError(message: string): boolean {
  return /interrompue|Aborted/i.test(message);
}

async function runEllieTurnInBackground(
  seq: number,
  ctrl: AbortController,
  options: StartEllieTurnOptions,
): Promise<void> {
  if (!options.replaceAssistantId) await persistEllieConversation(options.persist, options.conversation);
  if (seq !== generation) return;
  let draft = '';
  let progress: EllieLiveProcess = emptyLiveProcess();
  try {
    const result = await runEllieTurn({
      settings: options.settings,
      gateway: options.gateway,
      history: options.history,
      userText: options.userText,
      includeNote: options.includeNote,
      note: options.note,
      attachments: options.attachments,
      http: options.http,
      vault: options.vault,
      setup: options.setup,
      // Ce qu'Ellie a déjà consulté plus tôt (chemins seulement) : elle ne revoit
      // pas les résultats d'outils d'un tour à l'autre.
      consulted: consultedPrompt(
        options.conversation.messages.filter((m) => m.role === 'assistant' && m.id !== options.replaceAssistantId).map((m) => m.process),
      ),
      signal: ctrl.signal,
      onDelta: (full) => {
        if (seq !== generation) return;
        draft = full;
        emit({ draft: full });
      },
      onProcess: (next) => {
        if (seq !== generation) return;
        progress = next;
        emit({ process: next });
      },
    });
    if (seq !== generation) return;
    let completed: EllieConversation;
    if (options.replaceAssistantId) {
      const at = new Date().toISOString();
      completed = {
        ...options.conversation,
        updatedAt: at,
        messages: applyRegeneratedReply(options.conversation.messages, result.content || '(réponse vide)', at, options.replaceAssistantId, result.process),
      };
    } else {
      completed = applyEllieTurnResult(options.conversation, result, options.includeNote, options.note);
    }
    await persistEllieConversation(options.persist, completed);
    maybeSyncSession(completed);
    const warnings = [...result.attachmentWarnings, ...result.notices].join('\n');
    emit({
      busy: false,
      regenerating: false,
      conversationId: null,
      draft: '',
      process: emptyLiveProcess(),
      startedAt: null,
      error: warnings || null,
      conversation: completed,
    });
  } catch (err) {
    if (seq !== generation) return;
    const message = formatEllieError(err, options.settings);
    if (options.replaceAssistantId) {
      // Régénération annulée ou en échec : on garde la réponse précédente.
      emit({
        busy: false,
        regenerating: false,
        conversationId: null,
        draft: '',
        process: emptyLiveProcess(),
        startedAt: null,
        error: isStopError(message) ? null : message,
        conversation: options.conversation,
      });
    } else {
      // L'échec reste visible dans la démarche enregistrée (pas seulement dans le bandeau d'erreur).
      const ended = withInterruptedReply(options.conversation, draft, new Date(), isStopError(message) ? progress : withErrorStep(progress, message));
      await persistEllieConversation(options.persist, ended);
      maybeSyncSession(ended);
      emit({
        busy: false,
        regenerating: false,
        conversationId: null,
        draft: '',
        process: emptyLiveProcess(),
        startedAt: null,
        error: isStopError(message) ? null : message,
        conversation: ended,
      });
    }
  } finally {
    if (seq === generation) abortCtrl = null;
  }
}
