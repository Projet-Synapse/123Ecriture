// ✒️ 123ECRITURE — lib/ai/aiSession.ts — mémoire de session Assistant (par coffre)
//////////////////////////////////////////////////////////////////////////////
//
// Garde en RAM la conversation active de CHAQUE coffre pour qu'elle ne se
// perde pas quand on ferme le panneau 💬 ou qu'on change de section, tout en
// isolant strictement les conversations entre deux coffres différents.
//
//////////////////////////////////////////////////////////////////////////////

import { newConversation, type AiConversation } from './aiStore';

const DEFAULT_VAULT_KEY = 'default';
const sessionByVault = new Map<string, AiConversation | null>();

function keyOf(vaultId?: string | null): string {
  return typeof vaultId === 'string' && vaultId.trim() ? vaultId.trim() : DEFAULT_VAULT_KEY;
}

export function getAiSessionConversation(vaultId?: string | null): AiConversation | null {
  return sessionByVault.get(keyOf(vaultId)) ?? null;
}

export function setAiSessionConversation(conversation: AiConversation | null, vaultId?: string | null): void {
  const key = keyOf(vaultId ?? conversation?.vaultId);
  if (conversation === null) {
    sessionByVault.delete(key);
  } else {
    sessionByVault.set(key, conversation);
  }
}

export function resetAiSession(): void {
  sessionByVault.clear();
}

// Choisit la conversation à afficher une fois le fichier relu :
//   • la conversation de session de CE coffre si elle existe (la version du
//     fichier si elle y figure et contient au moins autant de messages) ;
//   • sinon la plus récente du fichier ;
//   • sinon `null` (l'appelant garde sa conversation vide).
export function resolveInitialConversation(
  stored: readonly AiConversation[],
  session: AiConversation | null,
): AiConversation | null {
  if (session) {
    const fromFile = stored.find((c) => c.id === session.id);
    if (fromFile && fromFile.messages.length >= session.messages.length) return fromFile;
    return session;
  }
  return stored[0] ?? null;
}

// « Nouvelle conversation » (bouton +, « Nouvelle », Ctrl/Cmd+N) : si la
// conversation active est déjà vide (aucun message) et sans brouillon
// (texte ou notes 📎), on la réutilise au lieu d'empiler des conversations
// vides. Sinon on en crée une nouvelle pour ce coffre.
export function resolveNewConversation(
  active: AiConversation,
  composer: { text: string; attachments: readonly unknown[] },
  now = new Date(),
  vaultId?: string | null,
): { conversation: AiConversation; reused: boolean } {
  const empty = active.messages.length === 0 && composer.text.trim() === '' && composer.attachments.length === 0;
  if (empty) return { conversation: active, reused: true };
  return { conversation: newConversation(now, vaultId ?? active.vaultId), reused: false };
}

// Raccourci Ctrl/Cmd+N (sans Alt ni Maj) : nouvelle conversation.
export function isNewConversationShortcut(event: {
  key?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false;
  return (event.key ?? '').toLowerCase() === 'n';
}
