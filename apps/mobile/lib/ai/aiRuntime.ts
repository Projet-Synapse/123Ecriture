// ✒️ 123ECRITURE — lib/ai/aiRuntime.ts — génération Assistant hors de l'écran
//////////////////////////////////////////////////////////////////////////////
//
// La page Assistant et le panneau 💬 sont démontés dès qu'on change de section.
// La génération ne doit PAS être annulée pour autant : seul le bouton Stop
// interrompt. Ce module garde la requête en cours (AbortController, brouillon
// streamé, conversation) en RAM, enregistre l'historique dans
// `.123ecriture/ai-conversations.json`, et notifie l'écran à son retour
// (« Assistant écrit… » ou la réponse déjà terminée).
//
// Si l'appli est fermée pendant une génération, le message de l'utilisatrice
// a déjà été enregistré : au prochain lancement, une réponse
// « interrompue » est ajoutée plutôt que de laisser un silence.
//
//////////////////////////////////////////////////////////////////////////////

import { attachmentKey, isExternalAttachment, type AiAttachmentRef } from './aiAttachments';
import type { AiGatewaySettings } from './aiPolicy';
import { runAiTurn, type AiNoteContext, type AiTurnResult } from './aiChat';
import { consultedPrompt, emptyLiveProcess, withErrorStep, type AiLiveProcess } from './aiProcess';
import { buildLessonsReminder, buildRegenerationBlock, type AiReport } from './aiReports';
import { loadAiReports } from './aiReportStorage';
import { applyRegeneratedReply } from './aiRegenerate';
import { formatAiError, type AiChatMessage, type AiHttp } from './aiClient';
import type { AiChatSettings } from './aiSettings';
import type { AiSetup } from './aiSetup';
import { getAiSessionConversation, setAiSessionConversation } from './aiSession';
import {
  AI_CONVERSATIONS_PATH,
  mergeWithStored,
  newAiMessageId,
  serializeAiConversations,
  withInterruptedReply,
  type AiConversation,
  type AiStoredMessage,
} from './aiStore';
import { LEGACY_CONVERSATIONS_PATH, readWithLegacyFallback } from './aiLegacyPaths';
import type { AiInlineConfirmChoice, AiInlineConfirmRequest, McpDeps } from './mcpCore';

export type AiConversationPersistence = {
  read: () => Promise<string | null | undefined>;
  write: (text: string) => Promise<void>;
};

export type AiRuntimeSnapshot = {
  busy: boolean;
  regenerating: boolean;
  vaultId: string | null;
  conversationId: string | null;
  draft: string;
  // Démarche en direct : étapes (recherche, lecture, web, outil serveur), raisonnement
  // et ce que fait l'assistant à cet instant (phase).
  process: AiLiveProcess;
  // Demande de confirmation inline en attente dans la bulle de réponse.
  pendingConfirm: AiInlineConfirmRequest | null;
  // Début de la réponse en cours (ms) : sert au compteur « depuis 12 s ».
  startedAt: number | null;
  error: string | null;
  conversation: AiConversation | null;
  // Examen silencieux d'un signalement en cours : l'écran ne montre pas de
  // nouvelle bulle de réponse, seulement l'état « examen ».
  reviewing: boolean;
};

export type StartAiTurnOptions = {
  conversation: AiConversation;
  settings: AiChatSettings;
  gateway: AiGatewaySettings;
  history: AiChatMessage[];
  userText: string;
  includeNote: boolean;
  note: AiNoteContext | null;
  attachments?: AiAttachmentRef[];
  http: AiHttp;
  vault: McpDeps;
  persist: AiConversationPersistence;
  // Si défini : régénération de cette réponse (variantes), pas un nouveau message.
  replaceAssistantId?: string;
  // Outils coupés, skills et consignes de la conversation (bulle « + »).
  setup?: AiSetup;
  // Identifiant du coffre actif pour isoler la session.
  vaultId?: string | null;
  // Enregistre un fichier dans les « toujours autorisés » du coffre.
  onAlwaysAllowFile?: (vaultId: string, relPath: string) => Promise<void> | void;
  // Régénération après un signalement : rapport pris en compte dans le prompt système.
  reportContext?: Pick<AiReport, 'kinds' | 'detail' | 'faultyAnswer' | 'review' | 'status'>;
};

const idle = (): AiRuntimeSnapshot => ({
  busy: false,
  regenerating: false,
  vaultId: null,
  conversationId: null,
  draft: '',
  process: emptyLiveProcess(),
  pendingConfirm: null,
  startedAt: null,
  error: null,
  conversation: null,
  reviewing: false,
});

let snapshot: AiRuntimeSnapshot = idle();
let abortCtrl: AbortController | null = null;
let generation = 0;
let pendingConfirmResolver: {
  id: string;
  req: AiInlineConfirmRequest;
  resolve: (choice: AiInlineConfirmChoice) => void;
  onAlwaysAllowFile?: (vaultId: string, relPath: string) => Promise<void> | void;
} | null = null;
const listeners = new Set<(state: AiRuntimeSnapshot) => void>();

function emit(patch: Partial<AiRuntimeSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) listener(snapshot);
}

function maybeSyncSession(conversation: AiConversation, vaultId?: string | null): void {
  const key = vaultId ?? conversation.vaultId;
  const session = getAiSessionConversation(key);
  if (!session || session.id === conversation.id) setAiSessionConversation(conversation, key);
}

// File unique d'écritures (runtime + panneau) : une à la fois, relecture
// du disque et fusion, pour ne pas effacer les conversations d'un autre
// appareil déposées par la synchro.
let writeChain: Promise<void> = Promise.resolve();

export async function persistAiConversationsList(
  persist: AiConversationPersistence,
  list: readonly AiConversation[],
  removedIds: readonly string[] = [],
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
      await persist.write(serializeAiConversations(mergeWithStored(disk, list, removedIds)));
    } catch {
      /* coffre indisponible : la session RAM reste la source */
    }
  });
  writeChain = run.then(() => undefined, () => undefined);
  await run;
}

export async function persistAiConversation(
  persist: AiConversationPersistence,
  conversation: AiConversation,
): Promise<void> {
  await persistAiConversationsList(persist, [conversation]);
}

export function resetAiPersistQueue(): void {
  writeChain = Promise.resolve();
}

export function createVaultAiPersistence(): AiConversationPersistence {
  return {
    async read() {
      const vault = typeof window !== 'undefined' ? window.vault : undefined;
      if (!vault?.readNote) return null;
      return readWithLegacyFallback((p) => vault.readNote(p), AI_CONVERSATIONS_PATH, LEGACY_CONVERSATIONS_PATH);
    },
    async write(text: string) {
      const vault = typeof window !== 'undefined' ? window.vault : undefined;
      if (!vault?.writeNote) return;
      await vault.writeNote(AI_CONVERSATIONS_PATH, text);
    },
  };
}

export function applyAiTurnResult(
  started: AiConversation,
  result: AiTurnResult,
  includeNote: boolean,
  note: AiNoteContext | null,
  now = new Date(),
): AiConversation {
  const userMsg = started.messages.at(-1);
  const pending = userMsg?.role === 'user' ? (userMsg.attachments ?? []) : [];
  const deniedKeys = new Set(result.deniedAttachments.map((d) => attachmentKey(d)));
  const attachedKeys = new Set(result.attached.map((a) => attachmentKey(a)));
  const kept = pending.filter((item) => {
    const key = attachmentKey(item);
    if (attachedKeys.has(key)) return true;
    if (isExternalAttachment(item)) return !deniedKeys.has(key);
    return item.relPath === note?.relPath && includeNote && !deniedKeys.has(key);
  });
  const confirmedUser: AiStoredMessage =
    userMsg?.role === 'user' ? { ...userMsg, attachments: kept.length > 0 ? kept : undefined } : { id: newAiMessageId(), role: 'user', content: '', at: now.toISOString() };
  const withKept: AiConversation = {
    ...started,
    messages: userMsg?.role === 'user' ? [...started.messages.slice(0, -1), confirmedUser] : started.messages,
  };
  const at = now.toISOString();
  const assistant: AiStoredMessage = {
    id: newAiMessageId(now.getTime()),
    role: 'assistant',
    content: result.content || '(réponse vide)',
    at,
    process: result.process,
  };
  return { ...withKept, updatedAt: at, messages: [...withKept.messages, assistant] };
}

export function getAiRuntimeSnapshot(): AiRuntimeSnapshot {
  return snapshot;
}

export function subscribeAiRuntime(listener: (state: AiRuntimeSnapshot) => void): () => void {
  listeners.add(listener);
  listener(snapshot);
  return () => {
    listeners.delete(listener);
  };
}

// Annule uniquement la génération en cours (bouton Stop). Ne pas appeler
// au démontage de la page ou du panneau.
export function resolveAiConfirm(id: string, choice: AiInlineConfirmChoice): void {
  const current = pendingConfirmResolver;
  if (!current || current.id !== id) return;
  pendingConfirmResolver = null;
  emit({ pendingConfirm: null });
  if (choice === 'allow_always' && current.onAlwaysAllowFile) {
    const save = async () => {
      try {
        await current.onAlwaysAllowFile?.(current.req.vaultId, current.req.path);
        if (current.req.destPath) {
          await current.onAlwaysAllowFile?.(current.req.vaultId, current.req.destPath);
        }
      } finally {
        current.resolve(choice);
      }
    };
    void save();
    return;
  }
  current.resolve(choice);
}

export function stopAiTurn(): void {
  if (pendingConfirmResolver) {
    const pending = pendingConfirmResolver;
    pendingConfirmResolver = null;
    emit({ pendingConfirm: null });
    pending.resolve('deny');
  }
  abortCtrl?.abort();
}

export function resetAiRuntime(): void {
  generation += 1;
  if (pendingConfirmResolver) {
    const pending = pendingConfirmResolver;
    pendingConfirmResolver = null;
    pending.resolve('deny');
  }
  const previous = abortCtrl;
  abortCtrl = null;
  snapshot = idle();
  previous?.abort();
}

export function startAiTurn(options: StartAiTurnOptions): boolean {
  if (snapshot.busy) return false;
  const seq = ++generation;
  const ctrl = new AbortController();
  abortCtrl = ctrl;
  emit({
    busy: true,
    regenerating: Boolean(options.replaceAssistantId),
    vaultId: options.vaultId ?? options.conversation.vaultId ?? null,
    conversationId: options.conversation.id,
    draft: '',
    process: emptyLiveProcess(),
    pendingConfirm: null,
    startedAt: Date.now(),
    error: null,
    conversation: options.conversation,
    reviewing: false,
  });
  maybeSyncSession(options.conversation, options.vaultId);
  void runAiTurnInBackground(seq, ctrl, options);
  return true;
}

function isStopError(message: string): boolean {
  return /interrompue|Aborted/i.test(message);
}

async function runAiTurnInBackground(
  seq: number,
  ctrl: AbortController,
  options: StartAiTurnOptions,
): Promise<void> {
  if (!options.replaceAssistantId) await persistAiConversation(options.persist, options.conversation);
  if (seq !== generation) return;
  let draft = '';
  let progress: AiLiveProcess = emptyLiveProcess();
  try {
    const lessons = buildLessonsReminder(await loadAiReports(), options.vaultId ?? options.conversation.vaultId);
    if (seq !== generation) return;
    const systemSuffix = [lessons, options.reportContext ? buildRegenerationBlock(options.reportContext) : ''].filter(Boolean).join('\n\n');
    const result = await runAiTurn({
      settings: options.settings,
      gateway: options.gateway,
      systemSuffix: systemSuffix || undefined,
      history: options.history,
      userText: options.userText,
      includeNote: options.includeNote,
      note: options.note,
      attachments: options.attachments,
      http: options.http,
      vault: options.vault,
      setup: options.setup,
      // Ce qu'Assistant a déjà consulté plus tôt (chemins seulement) : elle ne revoit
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
      onConfirmAction: (req) => {
        if (seq !== generation || ctrl.signal.aborted) return Promise.resolve('deny');
        return new Promise<AiInlineConfirmChoice>((resolve) => {
          const onAbort = () => {
            if (pendingConfirmResolver?.id === req.id) {
              pendingConfirmResolver = null;
              if (seq === generation) emit({ pendingConfirm: null });
            }
            resolve('deny');
          };
          ctrl.signal.addEventListener('abort', onAbort, { once: true });
          pendingConfirmResolver = {
            id: req.id,
            req,
            onAlwaysAllowFile: options.onAlwaysAllowFile,
            resolve: (choice) => {
              ctrl.signal.removeEventListener('abort', onAbort);
              resolve(choice);
            },
          };
          emit({ pendingConfirm: req });
        });
      },
    });
    if (seq !== generation) return;
    let completed: AiConversation;
    if (options.replaceAssistantId) {
      const at = new Date().toISOString();
      completed = {
        ...options.conversation,
        updatedAt: at,
        messages: applyRegeneratedReply(options.conversation.messages, result.content || '(réponse vide)', at, options.replaceAssistantId, result.process),
      };
    } else {
      completed = applyAiTurnResult(options.conversation, result, options.includeNote, options.note);
    }
    await persistAiConversation(options.persist, completed);
    maybeSyncSession(completed, options.vaultId);
    const warnings = [...result.attachmentWarnings, ...result.notices].join('\n');
    emit({
      busy: false,
      regenerating: false,
      vaultId: options.vaultId ?? completed.vaultId ?? null,
      conversationId: null,
      draft: '',
      process: emptyLiveProcess(),
      pendingConfirm: null,
      startedAt: null,
      error: warnings || null,
      conversation: completed,
      reviewing: false,
    });
  } catch (err) {
    if (seq !== generation) return;
    const message = formatAiError(err, options.settings);
    if (options.replaceAssistantId) {
      // Régénération annulée ou en échec : on garde la réponse précédente.
      emit({
        busy: false,
        regenerating: false,
        vaultId: options.vaultId ?? options.conversation.vaultId ?? null,
        conversationId: null,
        draft: '',
        process: emptyLiveProcess(),
        pendingConfirm: null,
        startedAt: null,
        error: isStopError(message) ? null : message,
        conversation: options.conversation,
        reviewing: false,
      });
    } else {
      // L'échec reste visible dans la démarche enregistrée (pas seulement dans le bandeau d'erreur).
      const ended = withInterruptedReply(options.conversation, draft, new Date(), isStopError(message) ? progress : withErrorStep(progress, message));
      await persistAiConversation(options.persist, ended);
      maybeSyncSession(ended, options.vaultId);
      emit({
        busy: false,
        regenerating: false,
        vaultId: options.vaultId ?? ended.vaultId ?? null,
        conversationId: null,
        draft: '',
        process: emptyLiveProcess(),
        pendingConfirm: null,
        startedAt: null,
        error: isStopError(message) ? null : message,
        conversation: ended,
        reviewing: false,
      });
    }
  } finally {
    if (seq === generation) abortCtrl = null;
  }
}

// ---------------------------------------------------------------------------
// Examen silencieux d'un signalement (⚑ Signaler)
// ---------------------------------------------------------------------------

export type AiReviewTurnOptions = Omit<StartAiTurnOptions, 'replaceAssistantId' | 'reportContext' | 'persist'> & {
  // Consigne d'examen (buildReviewPrompt) : placée dans le message utilisateur du tour.
  reviewPrompt: string;
};

export type AiReviewTurnResult = { ok: true; text: string } | { ok: false; stopped: boolean; error?: string };

// Lance un tour HORS conversation : rien n'est ajouté à l'historique ni écrit
// dans le coffre (outils d'écriture coupés, aucune persistance). Renvoie le
// texte produit par l'IA (le rapport JSON attendu) ou l'échec.
export async function runAiReviewTurn(options: AiReviewTurnOptions): Promise<AiReviewTurnResult> {
  if (snapshot.busy) return { ok: false, stopped: false, error: 'Une génération est déjà en cours.' };
  const seq = ++generation;
  const ctrl = new AbortController();
  abortCtrl = ctrl;
  emit({
    busy: true,
    regenerating: false,
    reviewing: true,
    vaultId: options.vaultId ?? options.conversation.vaultId ?? null,
    conversationId: options.conversation.id,
    draft: '',
    process: emptyLiveProcess(),
    pendingConfirm: null,
    startedAt: Date.now(),
    error: null,
    conversation: options.conversation,
  });
  try {
    const lessons = buildLessonsReminder(await loadAiReports(), options.vaultId ?? options.conversation.vaultId);
    if (seq !== generation) return { ok: false, stopped: true };
    const result = await runAiTurn({
      settings: options.settings,
      gateway: options.gateway,
      history: options.history,
      userText: options.reviewPrompt,
      includeNote: options.includeNote,
      note: options.note,
      attachments: options.attachments,
      http: options.http,
      vault: options.vault,
      setup: options.setup,
      readOnlyTools: true,
      systemSuffix: lessons || undefined,
      consulted: consultedPrompt(options.conversation.messages.filter((m) => m.role === 'assistant').map((m) => m.process)),
      signal: ctrl.signal,
    });
    if (seq !== generation) return { ok: false, stopped: true };
    const text = result.content?.trim() ?? '';
    return text ? { ok: true, text } : { ok: false, stopped: false, error: 'Examen vide.' };
  } catch (err) {
    const message = formatAiError(err, options.settings);
    return { ok: false, stopped: ctrl.signal.aborted || isStopError(message), error: message };
  } finally {
    if (seq === generation) {
      abortCtrl = null;
      emit({
        busy: false,
        regenerating: false,
        reviewing: false,
        conversationId: null,
        draft: '',
        process: emptyLiveProcess(),
        pendingConfirm: null,
        startedAt: null,
      });
    }
  }
}
