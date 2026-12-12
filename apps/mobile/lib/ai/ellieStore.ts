// ✒️ 123ECRITURE — lib/ai/ellieStore.ts — conversations Ellie sauvegardées localement
//////////////////////////////////////////////////////////////////////////////
//
// Historique des conversations Ellie, fichier du coffre
// (`.123ecriture/ellie-conversations.json`). Il VOYAGE avec le coffre (liste
// blanche SYNCED_META_FILES) et le moteur de synchro le fusionne par
// conversation (lib/sync/ellieMerge.ts) ; le journal IA, lui, reste local.
// Module PUR : lecture / écriture injectées par l'appelant.
//
//////////////////////////////////////////////////////////////////////////////

import { ELLIE_CONVERSATIONS_FILE, mergeEllieConversationsText } from '../sync/ellieMerge';
import { normalizeEllieSetup, type EllieSetup } from './ellieSetup';
import { parseStoredProcess, toStoredProcess, type EllieStep, type EllieStoredProcess } from './ellieProcess';

export const ELLIE_CONVERSATIONS_PATH = ELLIE_CONVERSATIONS_FILE;
export const ELLIE_CONVERSATIONS_MAX = 50;
export const ELLIE_MESSAGES_MAX = 200;

export type EllieStoredAttachment = { relPath: string; name: string };

export const ELLIE_INTERRUPTED_TEXT = 'réponse interrompue';

export type EllieStoredMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  at: string;
  // Références lisibles des notes jointes (pas le contenu).
  attachments?: EllieStoredAttachment[];
  // Génération arrêtée (bouton Stop, ou appli fermée avant la fin).
  status?: 'interrupted';
  // Réponses précédentes après un « Régénérer ». `content` est toujours
  // la variante visible (variants[variantIndex]).
  variants?: string[];
  variantIndex?: number;
  // Démarche d'Ellie pour la variante visible : étapes (recherche, lecture,
  // web) et raisonnement, repliables sous la réponse.
  process?: EllieStoredProcess;
  // Démarche de chaque variante (même indice que `variants`), null si aucune.
  processVariants?: (EllieStoredProcess | null)[];
};

export type EllieConversation = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: EllieStoredMessage[];
  // Outils, skills et consignes de CETTE conversation (bulle « + » du champ de
  // saisie, ellieSetup.ts). Absent = réglages par défaut du coffre.
  setup?: EllieSetup;
};

function parseStoredAttachments(raw: unknown): EllieStoredAttachment[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const refs = raw.filter(
    (item): item is EllieStoredAttachment =>
      !!item &&
      typeof item === 'object' &&
      typeof (item as EllieStoredAttachment).relPath === 'string' &&
      (item as EllieStoredAttachment).relPath.trim() !== '' &&
      typeof (item as EllieStoredAttachment).name === 'string',
  );
  return refs.length > 0 ? refs : undefined;
}

function parseStoredVariants(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const variants = raw.filter((item): item is string => typeof item === 'string');
  return variants.length >= 2 ? variants : undefined;
}

function parseVariantIndex(raw: unknown, count: number): number {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw < count) return raw;
  return count - 1;
}

function parseProcessVariants(raw: unknown, count: number): (EllieStoredProcess | null)[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const list = Array.from({ length: count }, (_, i) => parseStoredProcess(raw[i]) ?? null);
  return list.some(Boolean) ? list : undefined;
}

export function parseEllieConversations(text: string | null | undefined): EllieConversation[] {
  if (!text) return [];
  try {
    const data = JSON.parse(text) as unknown;
    if (!Array.isArray(data)) return [];
    return data
      .filter((c): c is EllieConversation => !!c && typeof c === 'object' && typeof (c as EllieConversation).id === 'string')
      .map((c) => ({
        id: c.id,
        title: typeof c.title === 'string' && c.title.trim() ? c.title : 'Sans titre',
        createdAt: typeof c.createdAt === 'string' ? c.createdAt : '',
        updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : '',
        ...(c.setup && typeof c.setup === 'object' && !Array.isArray(c.setup) ? { setup: normalizeEllieSetup(c.setup) } : {}),
        messages: Array.isArray(c.messages)
          ? c.messages
              .filter(
                (m): m is EllieStoredMessage =>
                  !!m && typeof m === 'object' && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string',
              )
              .map((m) => {
                const attachments = parseStoredAttachments(m.attachments);
                const variants = m.role === 'assistant' ? parseStoredVariants(m.variants) : undefined;
                const variantIndex = variants ? parseVariantIndex(m.variantIndex, variants.length) : undefined;
                const processVariants = variants ? parseProcessVariants(m.processVariants, variants.length) : undefined;
                const process =
                  variants && processVariants
                    ? (processVariants[variantIndex ?? variants.length - 1] ?? undefined)
                    : m.role === 'assistant' && !variants
                      ? parseStoredProcess(m.process)
                      : undefined;
                return {
                  id: typeof m.id === 'string' ? m.id : '',
                  role: m.role,
                  content: variants ? variants[variantIndex ?? variants.length - 1] : m.content,
                  at: typeof m.at === 'string' ? m.at : '',
                  attachments,
                  status: m.status === 'interrupted' ? ('interrupted' as const) : undefined,
                  variants,
                  variantIndex,
                  process,
                  processVariants,
                };
              })
          : [],
      }));
  } catch {
    return [];
  }
}

export function serializeEllieConversations(conversations: readonly EllieConversation[]): string {
  return `${JSON.stringify(conversations.slice(0, ELLIE_CONVERSATIONS_MAX), null, 2)}\n`;
}

export function titleFromUserText(text: string): string {
  const line = text.trim().split(/\s+/).join(' ');
  if (!line) return 'Nouvelle conversation';
  return line.length > 48 ? `${line.slice(0, 45)}…` : line;
}

export function upsertConversation(
  conversations: readonly EllieConversation[],
  conversation: EllieConversation,
): EllieConversation[] {
  const trimmed: EllieConversation = {
    ...conversation,
    messages: conversation.messages.slice(-ELLIE_MESSAGES_MAX),
    updatedAt: conversation.updatedAt,
  };
  const without = conversations.filter((c) => c.id !== trimmed.id);
  return [trimmed, ...without].slice(0, ELLIE_CONVERSATIONS_MAX);
}

export function newConversation(now = new Date()): EllieConversation {
  const at = now.toISOString();
  return { id: `ellie_${now.getTime().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`, title: 'Nouvelle conversation', createdAt: at, updatedAt: at, messages: [] };
}

export function newEllieMessageId(now = Date.now()): string {
  return `m_${now.toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function lastMessageIsPendingUser(conversation: EllieConversation): boolean {
  return conversation.messages.at(-1)?.role === 'user';
}

export function isEllieInterruptedMessage(message: EllieStoredMessage): boolean {
  return message.role === 'assistant' && message.status === 'interrupted';
}

// Ajoute une réponse « interrompue » si le dernier message est encore
// celui de l'utilisatrice (génération coupée, ou appli fermée).
export function withInterruptedReply(
  conversation: EllieConversation,
  draft?: string,
  now = new Date(),
  progress?: { steps: readonly EllieStep[]; reasoning?: string },
): EllieConversation {
  if (!lastMessageIsPendingUser(conversation)) return conversation;
  const at = now.toISOString();
  const trimmed = draft?.trim() ?? '';
  return {
    ...conversation,
    updatedAt: at,
    messages: [
      ...conversation.messages,
      {
        id: newEllieMessageId(now.getTime()),
        role: 'assistant',
        content: trimmed || ELLIE_INTERRUPTED_TEXT,
        at,
        status: 'interrupted',
        process: progress ? toStoredProcess(progress) : undefined,
      },
    ],
  };
}

// Marque les conversations orphelines (dernier message = utilisatrice),
// sauf celle dont la génération est encore en cours.
export function finalizeInterruptedConversations(
  conversations: readonly EllieConversation[],
  runningConversationId: string | null,
  now = new Date(),
): { list: EllieConversation[]; changed: boolean } {
  let changed = false;
  const list = conversations.map((conversation) => {
    if (runningConversationId && conversation.id === runningConversationId) return conversation;
    if (!lastMessageIsPendingUser(conversation)) return conversation;
    changed = true;
    return withInterruptedReply(conversation, undefined, now);
  });
  return { list, changed };
}

// Liste à ÉCRIRE : la liste en mémoire fusionnée avec ce qui est réellement
// sur le disque. Une synchro a pu y déposer des conversations d'un autre
// appareil depuis le chargement du panneau : écrire la liste en mémoire telle
// quelle les effacerait (et la synchro propagerait cette « suppression »).
// Par conversation, la plus récente gagne ; `removedIds` = suppressions
// explicites de l'utilisatrice (aucune interface pour l'instant).
export function mergeWithStored(
  diskText: string | null | undefined,
  mine: readonly EllieConversation[],
  removedIds: readonly string[] = [],
): EllieConversation[] {
  const mineText = serializeEllieConversations(mine);
  const mergedText = diskText ? mergeEllieConversationsText(null, diskText, mineText) : null;
  const merged = parseEllieConversations(mergedText ?? mineText);
  return removedIds.length > 0 ? merged.filter((c) => !removedIds.includes(c.id)) : merged;
}

// True si la mémoire contient une conversation avec des messages que le
// fichier n'a pas (encore), ou une version plus récente. Sert au chargement
// du panneau : réécrire le fichier plutôt que de perdre l'historique au
// prochain redémarrage (écriture précédente échouée, ou réponse orpheline).
export function ellieHistoryNeedsWrite(
  disk: readonly EllieConversation[],
  memory: readonly EllieConversation[],
): boolean {
  const byId = new Map(disk.map((c) => [c.id, c]));
  for (const c of memory) {
    if (c.messages.length === 0) continue;
    const known = byId.get(c.id);
    if (!known) return true;
    if (known.updatedAt !== c.updatedAt || known.messages.length !== c.messages.length) return true;
  }
  return false;
}
