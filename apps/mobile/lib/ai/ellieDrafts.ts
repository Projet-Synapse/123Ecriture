// ✒️ 123ECRITURE — lib/ai/ellieDrafts.ts — brouillons du champ de saisie Ellie
//////////////////////////////////////////////////////////////////////////////
//
// Texte non envoyé (et notes 📎 sélectionnées) du compositeur Ellie, par
// conversation. Le panneau 💬 et la page Ellie sont démontés quand on
// change d'écran : sans cette mémoire, le champ se vide.
//
// Deux couches :
//   • une mémoire de session (en RAM, partagée par le panneau et la page)
//     pour retrouver le brouillon dès qu'on revient dans la même session ;
//   • un fichier LOCAL du coffre (`.123ecriture/ellie-drafts.json`, jamais
//     synchronisé — comme le journal IA, pas comme les conversations) pour
//     survivre à un redémarrage.
//
// Module PUR pour parse / serialize / upsert ; la session est un petit
// cache mutable, réinitialisable dans les tests.
//
//////////////////////////////////////////////////////////////////////////////

export const ELLIE_DRAFTS_PATH = '.123ecriture/ellie-drafts.json';
export const ELLIE_DRAFTS_MAX = 50;
export const ELLIE_DRAFT_TEXT_MAX = 32_000;

export type EllieDraftAttachment = { relPath: string; name: string };

export type EllieDraft = {
  conversationId: string;
  text: string;
  attachments?: EllieDraftAttachment[];
  updatedAt: string;
};

export type EllieComposerState = {
  text: string;
  attachments: EllieDraftAttachment[];
};

function parseAttachments(raw: unknown): EllieDraftAttachment[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const refs = raw.filter(
    (item): item is EllieDraftAttachment =>
      !!item &&
      typeof item === 'object' &&
      typeof (item as EllieDraftAttachment).relPath === 'string' &&
      (item as EllieDraftAttachment).relPath.trim() !== '' &&
      typeof (item as EllieDraftAttachment).name === 'string',
  );
  return refs.length > 0 ? refs : undefined;
}

export function isEllieDraftEmpty(text: string, attachments?: readonly EllieDraftAttachment[]): boolean {
  return text.trim() === '' && (!attachments || attachments.length === 0);
}

export function composerFromDraft(draft: EllieDraft | undefined): EllieComposerState {
  return {
    text: draft?.text ?? '',
    attachments: draft?.attachments ? [...draft.attachments] : [],
  };
}

export function parseEllieDrafts(text: string | null | undefined): EllieDraft[] {
  if (!text) return [];
  try {
    const data = JSON.parse(text) as unknown;
    if (!Array.isArray(data)) return [];
    return data
      .filter(
        (d): d is EllieDraft =>
          !!d && typeof d === 'object' && typeof (d as EllieDraft).conversationId === 'string' && (d as EllieDraft).conversationId.trim() !== '',
      )
      .map((d) => ({
        conversationId: d.conversationId,
        text: typeof d.text === 'string' ? d.text : '',
        updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : '',
        attachments: parseAttachments(d.attachments),
      }))
      .filter((d) => !isEllieDraftEmpty(d.text, d.attachments))
      .map((d) => ({
        ...d,
        text: d.text.length > ELLIE_DRAFT_TEXT_MAX ? d.text.slice(0, ELLIE_DRAFT_TEXT_MAX) : d.text,
      }));
  } catch {
    return [];
  }
}

export function serializeEllieDrafts(drafts: readonly EllieDraft[]): string {
  return `${JSON.stringify(drafts.slice(0, ELLIE_DRAFTS_MAX), null, 2)}\n`;
}

export function getEllieDraft(drafts: readonly EllieDraft[], conversationId: string): EllieDraft | undefined {
  return drafts.find((d) => d.conversationId === conversationId);
}

export function upsertEllieDraft(drafts: readonly EllieDraft[], draft: EllieDraft): EllieDraft[] {
  if (isEllieDraftEmpty(draft.text, draft.attachments)) {
    return drafts.filter((d) => d.conversationId !== draft.conversationId);
  }
  const trimmed: EllieDraft = {
    conversationId: draft.conversationId,
    text: draft.text.length > ELLIE_DRAFT_TEXT_MAX ? draft.text.slice(0, ELLIE_DRAFT_TEXT_MAX) : draft.text,
    updatedAt: draft.updatedAt,
    attachments: draft.attachments && draft.attachments.length > 0 ? [...draft.attachments] : undefined,
  };
  return [trimmed, ...drafts.filter((d) => d.conversationId !== trimmed.conversationId)].slice(0, ELLIE_DRAFTS_MAX);
}

//////// Session (RAM) //////////////////////////////////////////////////////

let sessionDrafts: EllieDraft[] = [];

export function listEllieSessionDrafts(): EllieDraft[] {
  return sessionDrafts;
}

export function getEllieSessionDraft(conversationId: string): EllieDraft | undefined {
  return getEllieDraft(sessionDrafts, conversationId);
}

export function setEllieSessionDraft(
  conversationId: string,
  text: string,
  attachments: readonly EllieDraftAttachment[] = [],
  now = new Date(),
): void {
  sessionDrafts = upsertEllieDraft(sessionDrafts, {
    conversationId,
    text,
    attachments: [...attachments],
    updatedAt: now.toISOString(),
  });
}

export function clearEllieSessionDraft(conversationId: string): void {
  sessionDrafts = sessionDrafts.filter((d) => d.conversationId !== conversationId);
}

export function resetEllieSessionDrafts(drafts: readonly EllieDraft[] = []): void {
  sessionDrafts = [...drafts];
}

// Remplit les trous depuis le fichier : un brouillon déjà en session
// (frappes plus récentes) l'emporte toujours.
export function mergeEllieDraftsFromFile(stored: readonly EllieDraft[]): void {
  const present = new Set(sessionDrafts.map((d) => d.conversationId));
  const incoming = stored.filter((d) => !present.has(d.conversationId));
  if (incoming.length === 0) return;
  sessionDrafts = [...sessionDrafts, ...incoming].slice(0, ELLIE_DRAFTS_MAX);
}
