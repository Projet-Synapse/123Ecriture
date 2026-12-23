// ✒️ 123ECRITURE — lib/notes/activeNoteBuffer.ts — tampon atomique note active + propriétaire du contenu
//////////////////////////////////////////////////////////////////////////////
//
// Invariant : `note`, `content` et `ownerPath` évoluent ENSEMBLE, de façon
// synchrone. Aucune sauvegarde, aucun flush et aucune réécriture de liens en
// arrière-plan ne lit ni n'écrit `content` sans vérifier que `ownerPath`
// correspond bien au chemin cible (et ne re-vérifie après chaque `await`).
//
// Empêche le mélange de contenu lors d'un renommage suivi d'un clic rapide
// sur une autre note : même si un lot de `updateLinksAfterRename` ou un
// timer d'autosauvegarde se réveille en plein milieu, il ne peut jamais
// écrire le texte de la note B dans la note renommée A' (ni l'inverse).
//
//////////////////////////////////////////////////////////////////////////////

import { isPathAffected, remapPath } from './openTabs';
import { shouldWriteSave } from './saveGuard';

export type ActiveNoteBuffer<TNote extends { relPath: string; name?: string }> = {
  note: TNote | null;
  content: string;
  ownerPath: string | null;
};

export function emptyActiveNoteBuffer<TNote extends { relPath: string; name?: string }>(): ActiveNoteBuffer<TNote> {
  return { note: null, content: '', ownerPath: null };
}

export function openActiveNoteBuffer<TNote extends { relPath: string; name?: string }>(
  note: TNote,
  content: string,
): ActiveNoteBuffer<TNote> {
  return { note, content, ownerPath: note.relPath };
}

export function remapActiveNoteBuffer<TNote extends { relPath: string; name?: string }>(
  buffer: ActiveNoteBuffer<TNote>,
  oldRelPath: string,
  newRelPath: string,
  newName?: string,
): { buffer: ActiveNoteBuffer<TNote>; changed: boolean; closed: boolean } {
  if (!buffer.note) return { buffer, changed: false, closed: false };
  if (buffer.note.relPath === oldRelPath) {
    const nextNote: TNote = {
      ...buffer.note,
      relPath: newRelPath,
      ...(newName !== undefined ? { name: newName } : {}),
    };
    const nextOwner = buffer.ownerPath === oldRelPath ? newRelPath : buffer.ownerPath;
    return {
      buffer: { note: nextNote, content: buffer.content, ownerPath: nextOwner },
      changed: true,
      closed: false,
    };
  }
  if (isPathAffected(buffer.note.relPath, oldRelPath)) {
    const remapped = remapPath(buffer.note.relPath, oldRelPath, newRelPath);
    if (remapped) {
      const nextNote: TNote = { ...buffer.note, relPath: remapped };
      const nextOwner = buffer.ownerPath === buffer.note.relPath ? remapped : buffer.ownerPath;
      return {
        buffer: { note: nextNote, content: buffer.content, ownerPath: nextOwner },
        changed: true,
        closed: false,
      };
    }
    return { buffer: emptyActiveNoteBuffer<TNote>(), changed: true, closed: true };
  }
  return { buffer, changed: false, closed: false };
}

export function readOwnedBufferContent<TNote extends { relPath: string }>(
  buffer: ActiveNoteBuffer<TNote>,
  targetPath: string,
): string | null {
  if (buffer.note?.relPath !== targetPath || buffer.ownerPath !== targetPath) return null;
  return buffer.content;
}

export function updateOwnedBufferContent<TNote extends { relPath: string }>(
  buffer: ActiveNoteBuffer<TNote>,
  expectedOwnerPath: string,
  nextContent: string,
): { buffer: ActiveNoteBuffer<TNote>; accepted: boolean } {
  if (buffer.note?.relPath !== expectedOwnerPath || buffer.ownerPath !== expectedOwnerPath) {
    return { buffer, accepted: false };
  }
  return {
    buffer: { ...buffer, content: nextContent },
    accepted: true,
  };
}

export function canWriteOwnedSave(args: {
  targetPath: string;
  activePath: string | null | undefined;
  ownerPath: string | null | undefined;
  changing: ReadonlySet<string>;
}): boolean {
  return (
    args.ownerPath === args.targetPath &&
    shouldWriteSave({
      targetPath: args.targetPath,
      activePath: args.activePath,
      changing: args.changing,
    })
  );
}

/**
 * Attend une promesse (ex. `saveInFlightRef`) sans jamais bloquer au-delà de
 * `timeoutMs`. Les erreurs éventuelles de la promesse sont ignorées ici
 * (l'appelant d'origine les journalise déjà).
 */
export async function awaitWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<'resolved' | 'timeout'> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise.then(
        () => 'resolved' as const,
        () => 'resolved' as const,
      ),
      new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), Math.max(0, timeoutMs));
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
