// ✒️ 123ECRITURE — lib/ai/ellieCurrentNote.ts — « note ouverte » partagée avec la page Ellie
//////////////////////////////////////////////////////////////////////////////
//
// La page Ellie est une section à part : NotesScreen est démonté pendant
// qu'on y est. NotesScreen publie donc ici la note ouverte (chemin + nom),
// et la page la relit depuis le coffre. On ne vide PAS à la fermeture de
// l'écran Notes : la dernière note ouverte reste « la note ouverte » tant
// qu'aucune autre n'est choisie ou que la note n'est pas fermée.
//
// Store minimal : lecture, écriture, abonnement. Testé.
//
//////////////////////////////////////////////////////////////////////////////

export type EllieOpenNote = { relPath: string; name: string };

type Listener = (note: EllieOpenNote | null) => void;

let current: EllieOpenNote | null = null;
const listeners = new Set<Listener>();

export function getEllieOpenNote(): EllieOpenNote | null {
  return current;
}

export function setEllieOpenNote(note: EllieOpenNote | null): void {
  const same = current?.relPath === note?.relPath && current?.name === note?.name;
  if (same) return;
  current = note;
  for (const listener of [...listeners]) listener(note);
}

export function subscribeEllieOpenNote(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
