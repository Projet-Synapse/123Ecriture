// ✒️ 123ECRITURE — lib/ai/aiInsert.ts — petites règles de la page Assistant (insertion, touche Entrée)
//////////////////////////////////////////////////////////////////////////////
//
// Depuis la page Assistant, aucun éditeur n'est monté : « Insérer dans la
// note » ajoute donc la réponse À LA FIN de la note ouverte (fichier relu
// puis réécrit, uniquement sur clic). Le panneau 💬, lui, insère au curseur
// dans l'éditeur ouvert. Fonctions pures, testées (aiInsert.test.ts).
//
//////////////////////////////////////////////////////////////////////////////

// Ajoute `text` à la fin de `raw` : une ligne vide de séparation, une seule
// fin de ligne finale. Le contenu existant (frontmatter compris) est intact.
export function appendTextToNote(raw: string, text: string): string {
  const addition = text.trim();
  if (!addition) return raw;
  const base = raw.replace(/\s+$/, '');
  if (!base) return `${addition}\n`;
  return `${base}\n\n${addition}\n`;
}

// Entrée envoie, Maj+Entrée fait un retour à la ligne. Pas d'envoi pendant
// une composition (IME : Entrée valide le caractère en cours de saisie).
export function shouldSendOnEnter(event: { key?: string; shiftKey?: boolean; isComposing?: boolean }): boolean {
  return event.key === 'Enter' && !event.shiftKey && !event.isComposing;
}
