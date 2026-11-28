// ✒️ 123ECRITURE — lib/ai/ellieSession.ts — mémoire de session du chat Ellie
//////////////////////////////////////////////////////////////////////////////
//
// Le panneau 💬 (dans Notes) et la page Ellie (section de la barre
// latérale) sont démontés quand on change d'écran. Cette petite mémoire de
// session (en RAM, jamais écrite) garde la conversation active, y compris
// une conversation vide tout juste créée par « Nouvelle conversation », pour
// que revenir sur la page retrouve exactement ce qu'on y avait laissé.
// L'historique complet, lui, est persisté dans
// `.123ecriture/ellie-conversations.json` (ellieStore.ts).
//
// Module PUR côté logique (`resolveInitialConversation`), testé.
//
//////////////////////////////////////////////////////////////////////////////

import type { EllieConversation } from './ellieStore';

let sessionActive: EllieConversation | null = null;

export function getEllieSessionConversation(): EllieConversation | null {
  return sessionActive;
}

export function setEllieSessionConversation(conversation: EllieConversation | null): void {
  sessionActive = conversation;
}

// Choisit la conversation à afficher une fois le fichier relu :
//   • la conversation de session si elle existe (la version du fichier si
//     elle y figure et contient au moins autant de messages — l'autre
//     fenêtre a pu la poursuivre) ;
//   • sinon la plus récente du fichier ;
//   • sinon `null` (l'appelant garde sa conversation vide).
export function resolveInitialConversation(
  stored: readonly EllieConversation[],
  session: EllieConversation | null,
): EllieConversation | null {
  if (session) {
    const fromFile = stored.find((c) => c.id === session.id);
    if (fromFile && fromFile.messages.length >= session.messages.length) return fromFile;
    return session;
  }
  return stored[0] ?? null;
}
