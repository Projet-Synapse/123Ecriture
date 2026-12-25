import type { AiAttachmentRef } from './aiAttachments';

// ✒️ 123ECRITURE — lib/ai/aiDrafts.ts — brouillons du champ de saisie Assistant
//////////////////////////////////////////////////////////////////////////////
//
// Texte non envoyé (et notes 📎 sélectionnées) du compositeur Assistant, par
// conversation. Le panneau 💬 et la page Assistant sont démontés quand on
// change d'écran : sans cette mémoire, le champ se vide.
//
// Deux couches :
//   • une mémoire de session (en RAM, partagée par le panneau et la page)
//     pour retrouver le brouillon dès qu'on revient dans la même session ;
//   • un fichier LOCAL du coffre (`.123ecriture/ai-drafts.json`, jamais
//     synchronisé — comme le journal IA, pas comme les conversations) pour
//     survivre à un redémarrage.
//
// Module PUR pour parse / serialize / upsert ; la session est un petit
// cache mutable, réinitialisable dans les tests.
//
//////////////////////////////////////////////////////////////////////////////

export const AI_DRAFTS_PATH = '.123ecriture/ai-drafts.json';
export const AI_DRAFTS_MAX = 50;
export const AI_DRAFT_TEXT_MAX = 32_000;

export type AiDraftAttachment = AiAttachmentRef;

export type AiDraft = {
  conversationId: string;
  text: string;
  attachments?: AiDraftAttachment[];
  updatedAt: string;
};

export type AiComposerState = {
  text: string;
  attachments: AiDraftAttachment[];
};

function parseAttachments(raw: unknown): AiDraftAttachment[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const refs: AiDraftAttachment[] = [];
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

export function isAiDraftEmpty(text: string, attachments?: readonly AiDraftAttachment[]): boolean {
  return text.trim() === '' && (!attachments || attachments.length === 0);
}

export function composerFromDraft(draft: AiDraft | undefined): AiComposerState {
  return {
    text: draft?.text ?? '',
    attachments: draft?.attachments ? [...draft.attachments] : [],
  };
}

export function parseAiDrafts(text: string | null | undefined): AiDraft[] {
  if (!text) return [];
  try {
    const data = JSON.parse(text) as unknown;
    if (!Array.isArray(data)) return [];
    return data
      .filter(
        (d): d is AiDraft =>
          !!d && typeof d === 'object' && typeof (d as AiDraft).conversationId === 'string' && (d as AiDraft).conversationId.trim() !== '',
      )
      .map((d) => ({
        conversationId: d.conversationId,
        text: typeof d.text === 'string' ? d.text : '',
        updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : '',
        attachments: parseAttachments(d.attachments),
      }))
      .filter((d) => !isAiDraftEmpty(d.text, d.attachments))
      .map((d) => ({
        ...d,
        text: d.text.length > AI_DRAFT_TEXT_MAX ? d.text.slice(0, AI_DRAFT_TEXT_MAX) : d.text,
      }));
  } catch {
    return [];
  }
}

export function serializeAiDrafts(drafts: readonly AiDraft[]): string {
  return `${JSON.stringify(drafts.slice(0, AI_DRAFTS_MAX), null, 2)}\n`;
}

export function getAiDraft(drafts: readonly AiDraft[], conversationId: string): AiDraft | undefined {
  return drafts.find((d) => d.conversationId === conversationId);
}

export function upsertAiDraft(drafts: readonly AiDraft[], draft: AiDraft): AiDraft[] {
  if (isAiDraftEmpty(draft.text, draft.attachments)) {
    return drafts.filter((d) => d.conversationId !== draft.conversationId);
  }
  const trimmed: AiDraft = {
    conversationId: draft.conversationId,
    text: draft.text.length > AI_DRAFT_TEXT_MAX ? draft.text.slice(0, AI_DRAFT_TEXT_MAX) : draft.text,
    updatedAt: draft.updatedAt,
    attachments: draft.attachments && draft.attachments.length > 0 ? [...draft.attachments] : undefined,
  };
  return [trimmed, ...drafts.filter((d) => d.conversationId !== trimmed.conversationId)].slice(0, AI_DRAFTS_MAX);
}

//////// Session (RAM, isolée par coffre) /////////////////////////////////

const DEFAULT_DRAFT_VAULT = 'default';
const sessionDraftsByVault = new Map<string, AiDraft[]>();

function draftVaultKey(vaultId?: string | null): string {
  return typeof vaultId === 'string' && vaultId.trim() ? vaultId.trim() : DEFAULT_DRAFT_VAULT;
}

export function listAiSessionDrafts(vaultId?: string | null): AiDraft[] {
  return sessionDraftsByVault.get(draftVaultKey(vaultId)) ?? [];
}

export function getAiSessionDraft(conversationId: string, vaultId?: string | null): AiDraft | undefined {
  return getAiDraft(listAiSessionDrafts(vaultId), conversationId);
}

export function setAiSessionDraft(
  conversationId: string,
  text: string,
  attachments: readonly AiDraftAttachment[] = [],
  now = new Date(),
  vaultId?: string | null,
): void {
  const key = draftVaultKey(vaultId);
  const current = sessionDraftsByVault.get(key) ?? [];
  const next = upsertAiDraft(current, {
    conversationId,
    text,
    attachments: [...attachments],
    updatedAt: now.toISOString(),
  });
  sessionDraftsByVault.set(key, next);
}

export function clearAiSessionDraft(conversationId: string, vaultId?: string | null): void {
  const key = draftVaultKey(vaultId);
  const current = sessionDraftsByVault.get(key);
  if (!current) return;
  sessionDraftsByVault.set(key, current.filter((d) => d.conversationId !== conversationId));
}

export function resetAiSessionDrafts(drafts: readonly AiDraft[] = [], vaultId?: string | null): void {
  if (vaultId === undefined) {
    sessionDraftsByVault.clear();
    if (drafts.length > 0) sessionDraftsByVault.set(DEFAULT_DRAFT_VAULT, [...drafts]);
    return;
  }
  sessionDraftsByVault.set(draftVaultKey(vaultId), [...drafts]);
}

// Remplit les trous depuis le fichier : un brouillon déjà en session
// (frappes plus récentes) l'emporte toujours.
export function mergeAiDraftsFromFile(stored: readonly AiDraft[], vaultId?: string | null): void {
  const key = draftVaultKey(vaultId);
  const current = sessionDraftsByVault.get(key) ?? [];
  const present = new Set(current.map((d) => d.conversationId));
  const incoming = stored.filter((d) => !present.has(d.conversationId));
  if (incoming.length === 0) return;
  sessionDraftsByVault.set(key, [...current, ...incoming].slice(0, AI_DRAFTS_MAX));
}
