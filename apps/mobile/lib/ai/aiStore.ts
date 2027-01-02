// ✒️ 123ECRITURE — lib/ai/aiStore.ts — conversations Assistant sauvegardées localement
//////////////////////////////////////////////////////////////////////////////
//
// Historique des conversations Assistant, fichier du coffre
// (`.123ecriture/ai-conversations.json`). Il VOYAGE avec le coffre (liste
// blanche SYNCED_META_FILES) et le moteur de synchro le fusionne par
// conversation (lib/sync/aiMerge.ts) ; le journal IA, lui, reste local.
// Module PUR : lecture / écriture injectées par l'appelant.
//
//////////////////////////////////////////////////////////////////////////////

import { AI_CONVERSATIONS_FILE, mergeAiConversationsText } from '../sync/aiMerge';
import { normalizeAiSetup, type AiSetup } from './aiSetup';
import { parseStoredProcess, toStoredProcess, type AiStep, type AiStoredProcess } from './aiProcess';
import type { AiAttachmentRef } from './aiAttachments';

export const AI_CONVERSATIONS_PATH = AI_CONVERSATIONS_FILE;
export const AI_CONVERSATIONS_MAX = 50;
export const AI_MESSAGES_MAX = 200;

export type AiStoredAttachment = AiAttachmentRef;

export const AI_INTERRUPTED_TEXT = 'réponse interrompue';

export type AiStoredMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  at: string;
  // Références lisibles des notes jointes (pas le contenu).
  attachments?: AiStoredAttachment[];
  // Note ouverte jointe par la case « Joindre la note ouverte » au moment de l'envoi.
  openNote?: { relPath: string; name: string };
  // Génération arrêtée (bouton Stop, ou appli fermée avant la fin).
  status?: 'interrupted';
  // Réponses précédentes après un « Régénérer ». `content` est toujours
  // la variante visible (variants[variantIndex]).
  variants?: string[];
  variantIndex?: number;
  // Démarche de l’Assistant pour la variante visible : étapes (recherche, lecture,
  // web) et raisonnement, repliables sous la réponse.
  process?: AiStoredProcess;
  // Démarche de chaque variante (même indice que `variants`), null si aucune.
  processVariants?: (AiStoredProcess | null)[];
};

export type AiConversation = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  // Coffre propriétaire de cette conversation (migration douce si absent).
  vaultId?: string;
  messages: AiStoredMessage[];
  // Outils, skills et consignes de CETTE conversation (bulle « + » du champ de
  // saisie, aiSetup.ts). Absent = réglages par défaut du coffre.
  setup?: AiSetup;
  // Titre choisi à la main (« Renommer » du menu de la conversation).
  // Tant qu'il est vrai, le titre automatique (premier message) ne le remplace pas.
  titleCustom?: boolean;
  // Date du dernier renommage manuel : en cas de fusion (synchro, écriture du
  // runtime), le renommage le plus récent l'emporte sur une copie partie d'un
  // ancien titre.
  titleUpdatedAt?: string;
};

export function parseStoredAttachments(raw: unknown): AiStoredAttachment[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const refs: AiStoredAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if ((rec.kind === 'image' || rec.kind === 'file') && typeof rec.id === 'string' && rec.id.trim() !== '' && typeof rec.name === 'string') {
      refs.push({
        kind: rec.kind,
        id: rec.id.trim(),
        name: rec.name,
        mimeType: typeof rec.mimeType === 'string' ? rec.mimeType : 'application/octet-stream',
        size: typeof rec.size === 'number' && Number.isFinite(rec.size) && rec.size >= 0 ? rec.size : 0,
      });
      continue;
    }
    if (typeof rec.relPath === 'string' && rec.relPath.trim() !== '' && typeof rec.name === 'string') {
      refs.push({ relPath: rec.relPath, name: rec.name });
    }
  }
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

function parseProcessVariants(raw: unknown, count: number): (AiStoredProcess | null)[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const list = Array.from({ length: count }, (_, i) => parseStoredProcess(raw[i]) ?? null);
  return list.some(Boolean) ? list : undefined;
}

export function parseAiConversations(text: string | null | undefined): AiConversation[] {
  if (!text) return [];
  try {
    const data = JSON.parse(text) as unknown;
    if (!Array.isArray(data)) return [];
    return data
      .filter((c): c is AiConversation => !!c && typeof c === 'object' && typeof (c as AiConversation).id === 'string')
      .map((c) => ({
        id: c.id,
        title: typeof c.title === 'string' && c.title.trim() ? c.title : 'Sans titre',
        createdAt: typeof c.createdAt === 'string' ? c.createdAt : '',
        updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : '',
        ...(typeof c.vaultId === 'string' && c.vaultId.trim() ? { vaultId: c.vaultId.trim() } : {}),
        ...(c.setup && typeof c.setup === 'object' && !Array.isArray(c.setup) ? { setup: normalizeAiSetup(c.setup) } : {}),
        ...(c.titleCustom === true && typeof c.title === 'string' && c.title.trim()
          ? { titleCustom: true, ...(typeof c.titleUpdatedAt === 'string' && c.titleUpdatedAt ? { titleUpdatedAt: c.titleUpdatedAt } : {}) }
          : {}),
        messages: Array.isArray(c.messages)
          ? c.messages
              .filter(
                (m): m is AiStoredMessage =>
                  !!m && typeof m === 'object' && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string',
              )
              .map((m) => {
                const attachments = parseStoredAttachments(m.attachments);
                const openNote =
                  m.role === 'user' && m.openNote && typeof m.openNote === 'object' && typeof m.openNote.relPath === 'string' && m.openNote.relPath.trim()
                    ? { relPath: m.openNote.relPath, name: typeof m.openNote.name === 'string' && m.openNote.name.trim() ? m.openNote.name : m.openNote.relPath }
                    : undefined;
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
                  openNote,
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

export function serializeAiConversations(conversations: readonly AiConversation[]): string {
  return `${JSON.stringify(conversations.slice(0, AI_CONVERSATIONS_MAX), null, 2)}\n`;
}

export function titleFromUserText(text: string): string {
  const line = text.trim().split(/\s+/).join(' ');
  if (!line) return 'Nouvelle conversation';
  return line.length > 48 ? `${line.slice(0, 45)}…` : line;
}

export const AI_CONVERSATION_TITLE_MAX = 120;

// Nom saisi dans « Renommer » : espaces autour retirés, longueur bornée.
// null si vide (renommage refusé).
export function normalizeConversationTitle(raw: string): string | null {
  const title = raw.trim();
  if (!title) return null;
  return title.length > AI_CONVERSATION_TITLE_MAX ? title.slice(0, AI_CONVERSATION_TITLE_MAX).trim() : title;
}

// Titre à enregistrer quand un message arrive : le titre choisi à la main
// est conservé, sinon le titre automatique proposé.
export function titleAfterMessage(conversation: AiConversation, automaticTitle: string): string {
  return conversation.titleCustom ? conversation.title : automaticTitle;
}

function titleStamp(c: Pick<AiConversation, 'titleUpdatedAt'>): number {
  const t = typeof c.titleUpdatedAt === 'string' ? Date.parse(c.titleUpdatedAt) : NaN;
  return Number.isNaN(t) ? 0 : t;
}

// Garde le titre choisi à la main quand une copie de la conversation partie
// d'un état antérieur (génération en cours, session) revient avec l'ancien titre.
export function adoptCustomTitle(incoming: AiConversation, known: AiConversation | null | undefined): AiConversation {
  if (!known || known.id !== incoming.id || known.titleCustom !== true) return incoming;
  if (incoming.titleCustom === true && titleStamp(incoming) >= titleStamp(known)) return incoming;
  return {
    ...incoming,
    title: known.title,
    titleCustom: true,
    ...(known.titleUpdatedAt ? { titleUpdatedAt: known.titleUpdatedAt } : {}),
  };
}

// Renomme une conversation. Nom vide : rien ne change (renamed = null).
// `updatedAt` avance pour que la synchro considère la conversation modifiée.
export function renameConversation(
  conversations: readonly AiConversation[],
  conversationId: string,
  rawTitle: string,
  now = new Date(),
): { conversations: AiConversation[]; renamed: AiConversation | null } {
  const title = normalizeConversationTitle(rawTitle);
  const target = conversations.find((c) => c.id === conversationId);
  if (!title || !target) return { conversations: [...conversations], renamed: null };
  const at = now.toISOString();
  const renamed: AiConversation = { ...target, title, titleCustom: true, titleUpdatedAt: at, updatedAt: at };
  return { conversations: conversations.map((c) => (c.id === conversationId ? renamed : c)), renamed };
}

export function upsertConversation(
  conversations: readonly AiConversation[],
  conversation: AiConversation,
): AiConversation[] {
  const trimmed: AiConversation = {
    ...conversation,
    messages: conversation.messages.slice(-AI_MESSAGES_MAX),
    updatedAt: conversation.updatedAt,
  };
  const without = conversations.filter((c) => c.id !== trimmed.id);
  return [trimmed, ...without].slice(0, AI_CONVERSATIONS_MAX);
}

export function newConversation(now = new Date(), vaultId?: string | null): AiConversation {
  const at = now.toISOString();
  const cleanVaultId = typeof vaultId === 'string' && vaultId.trim() ? vaultId.trim() : undefined;
  return {
    id: `conv_${now.getTime().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`,
    title: 'Nouvelle conversation',
    createdAt: at,
    updatedAt: at,
    ...(cleanVaultId ? { vaultId: cleanVaultId } : {}),
    messages: [],
  };
}

// Rattache en douceur les anciennes conversations sans vaultId au coffre ouvert,
// et filtre toute conversation qui appartiendrait explicitement à un autre coffre.
export function scopeConversationsToVault(
  conversations: readonly AiConversation[],
  vaultId: string | null | undefined,
): AiConversation[] {
  const clean = typeof vaultId === 'string' && vaultId.trim() ? vaultId.trim() : null;
  if (!clean) return [...conversations];
  const out: AiConversation[] = [];
  for (const c of conversations) {
    if (c.vaultId && c.vaultId !== clean) continue;
    out.push(c.vaultId === clean ? c : { ...c, vaultId: clean });
  }
  return out;
}

// Supprime une conversation de la liste. Si c'était la conversation active,
// bascule sur la conversation suivante du même coffre (ou une nouvelle vide).
export function deleteConversation(
  conversations: readonly AiConversation[],
  conversationId: string,
  active: AiConversation,
  vaultId?: string | null,
  now = new Date(),
): { conversations: AiConversation[]; nextActive: AiConversation; deletedActive: boolean } {
  const idx = conversations.findIndex((c) => c.id === conversationId);
  const remaining = conversations.filter((c) => c.id !== conversationId);
  const deletedActive = active.id === conversationId;
  if (!deletedActive) {
    return { conversations: remaining, nextActive: active, deletedActive: false };
  }
  const fallback =
    remaining.length > 0
      ? remaining[Math.min(Math.max(0, idx), remaining.length - 1)]
      : newConversation(now, vaultId ?? active.vaultId);
  return { conversations: remaining, nextActive: fallback, deletedActive: true };
}

export function newAiMessageId(now = Date.now()): string {
  return `m_${now.toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function lastMessageIsPendingUser(conversation: AiConversation): boolean {
  return conversation.messages.at(-1)?.role === 'user';
}

export function isAiInterruptedMessage(message: AiStoredMessage): boolean {
  return message.role === 'assistant' && message.status === 'interrupted';
}

// Ajoute une réponse « interrompue » si le dernier message est encore
// celui de l'utilisatrice (génération coupée, ou appli fermée).
export function withInterruptedReply(
  conversation: AiConversation,
  draft?: string,
  now = new Date(),
  progress?: { steps: readonly AiStep[]; reasoning?: string },
): AiConversation {
  if (!lastMessageIsPendingUser(conversation)) return conversation;
  const at = now.toISOString();
  const trimmed = draft?.trim() ?? '';
  return {
    ...conversation,
    updatedAt: at,
    messages: [
      ...conversation.messages,
      {
        id: newAiMessageId(now.getTime()),
        role: 'assistant',
        content: trimmed || AI_INTERRUPTED_TEXT,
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
  conversations: readonly AiConversation[],
  runningConversationId: string | null,
  now = new Date(),
): { list: AiConversation[]; changed: boolean } {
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
  mine: readonly AiConversation[],
  removedIds: readonly string[] = [],
): AiConversation[] {
  const mineText = serializeAiConversations(mine);
  const mergedText = diskText ? mergeAiConversationsText(null, diskText, mineText) : null;
  const merged = parseAiConversations(mergedText ?? mineText);
  return removedIds.length > 0 ? merged.filter((c) => !removedIds.includes(c.id)) : merged;
}

// True si la mémoire contient une conversation avec des messages que le
// fichier n'a pas (encore), ou une version plus récente. Sert au chargement
// du panneau : réécrire le fichier plutôt que de perdre l'historique au
// prochain redémarrage (écriture précédente échouée, ou réponse orpheline).
export function aiHistoryNeedsWrite(
  disk: readonly AiConversation[],
  memory: readonly AiConversation[],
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
