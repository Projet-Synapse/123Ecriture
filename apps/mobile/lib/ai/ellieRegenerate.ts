// ✒️ 123ECRITURE — lib/ai/ellieRegenerate.ts — copier / régénérer une réponse Ellie
//////////////////////////////////////////////////////////////////////////////
//
// Helpers purs pour la rangée d'actions sous une réponse : trouver le
// dernier tour régénérable (message utilisateur + réponse), historiser
// les variantes, et en choisir une. L'UI (ElliePanel) s'en sert pour
// renvoyer le même message (pièces jointes 📎 comprises) et remplacer
// la dernière réponse, tout en gardant les versions précédentes.
//
//////////////////////////////////////////////////////////////////////////////

import type { EllieStoredProcess } from './ellieProcess';
import type { EllieStoredMessage } from './ellieStore';

export type EllieRegenerableTurn = {
  userIndex: number;
  assistantIndex: number;
  user: EllieStoredMessage;
  assistant: EllieStoredMessage;
};

// Dernier message = réponse d'Ellie, précédé d'un message utilisateur
// (texte et/ou notes jointes). Une suggestion 💡 toute seule n'est pas
// régénérable : on n'a pas le message d'origine à renvoyer.
export function findRegenerableTurn(messages: readonly EllieStoredMessage[]): EllieRegenerableTurn | null {
  if (messages.length < 2) return null;
  const assistantIndex = messages.length - 1;
  const assistant = messages[assistantIndex];
  if (assistant.role !== 'assistant') return null;
  const userIndex = assistantIndex - 1;
  const user = messages[userIndex];
  if (user.role !== 'user') return null;
  if (!user.content.trim() && (user.attachments?.length ?? 0) === 0) return null;
  return { userIndex, assistantIndex, user, assistant };
}

export function userTextForRegenerate(user: EllieStoredMessage): string {
  return user.content.trim() || 'Voici des notes jointes.';
}

export function applyRegeneratedReply(
  messages: readonly EllieStoredMessage[],
  newContent: string,
  at: string,
  assistantId?: string,
  // Démarche (étapes, raisonnement) de la nouvelle variante.
  process?: EllieStoredProcess,
): EllieStoredMessage[] {
  const assistantIndex = assistantId
    ? messages.findIndex((item) => item.id === assistantId && item.role === 'assistant')
    : (findRegenerableTurn(messages)?.assistantIndex ?? -1);
  if (assistantIndex < 0) return [...messages];
  const assistant = messages[assistantIndex];
  const body = newContent.trim() ? newContent : '(réponse vide)';
  const existing = assistant.variants && assistant.variants.length > 0 ? assistant.variants : [assistant.content];
  const variants = [...existing, body];
  const before = assistant.processVariants && assistant.processVariants.length === existing.length ? assistant.processVariants : existing.map((_, i) => (i === (assistant.variantIndex ?? existing.length - 1) ? (assistant.process ?? null) : null));
  const processVariants = [...before, process ?? null];
  const next: EllieStoredMessage = {
    ...assistant,
    content: body,
    at,
    variants,
    variantIndex: variants.length - 1,
    process,
    processVariants: processVariants.some(Boolean) ? processVariants : undefined,
  };
  return [...messages.slice(0, assistantIndex), next, ...messages.slice(assistantIndex + 1)];
}

export function selectEllieVariant(message: EllieStoredMessage, index: number): EllieStoredMessage {
  const variants = message.variants;
  if (!variants || index < 0 || index >= variants.length) return message;
  return { ...message, variantIndex: index, content: variants[index], process: message.processVariants?.[index] ?? undefined };
}

export function variantCount(message: EllieStoredMessage): number {
  return message.variants && message.variants.length >= 2 ? message.variants.length : 0;
}

export function currentVariantIndex(message: EllieStoredMessage): number {
  const count = variantCount(message);
  if (count === 0) return 0;
  const index = message.variantIndex;
  if (typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < count) return index;
  return count - 1;
}
