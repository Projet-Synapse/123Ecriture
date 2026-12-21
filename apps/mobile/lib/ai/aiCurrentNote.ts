// ✒️ 123ECRITURE — lib/ai/aiCurrentNote.ts — « note ouverte » partagée avec la page Assistant
//////////////////////////////////////////////////////////////////////////////
//
// La page Assistant est une section à part : NotesScreen est démonté pendant
// qu'on y est. NotesScreen publie donc ici la note ouverte (chemin + nom),
// et la page la relit depuis le coffre. On ne vide PAS à la fermeture de
// l'écran Notes : la dernière note ouverte reste « la note ouverte » tant
// qu'aucune autre n'est choisie ou que la note n'est pas fermée.
//
// Store minimal : lecture, écriture, abonnement. Testé.
//
//////////////////////////////////////////////////////////////////////////////

export type AiOpenNote = { relPath: string; name: string };

type Listener = (note: AiOpenNote | null) => void;

let current: AiOpenNote | null = null;
const listeners = new Set<Listener>();

export function getAiOpenNote(): AiOpenNote | null {
  return current;
}

export function setAiOpenNote(note: AiOpenNote | null): void {
  const same = current?.relPath === note?.relPath && current?.name === note?.name;
  if (same) return;
  current = note;
  for (const listener of [...listeners]) listener(note);
}

export function subscribeAiOpenNote(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
