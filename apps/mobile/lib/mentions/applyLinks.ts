// ✒️ 123ECRITURE — lib/mentions/applyLinks.ts — lier des mentions dans plusieurs notes
//////////////////////////////////////////////////////////////////////////////
//
// « Lier » (une mention) et « Tout lier » : parcourt les notes demandées une
// par une, et délègue chaque réécriture à `rewriteNote` (fournie par
// l'éditeur : elle lit la version à jour — celle de l'éditeur pour la note
// ouverte —, applique la transformation et n'écrit QUE si le texte change).
//
// Invariants du fichier :
//   • Rien n'est écrit sans appel explicite à `linkInNotes` (déclenché par un
//     bouton, « Tout lier » après confirmation).
//   • Une note qui échoue (illisible, écriture refusée) n'arrête pas les
//     suivantes : elle est listée dans `failed`.
//   • Rend la main à l'interface entre deux notes.
//
//////////////////////////////////////////////////////////////////////////////

import type { OccurrenceMatcher } from '../occurrences/occurrenceMatcher';
import { yieldToEventLoop } from '../search/yieldToEventLoop';
import { linkMentions, type LinkSelector, type Mention } from './mentionScan';

export type RewriteNote = (
  relPath: string,
  transform: (source: string) => { content: string; count: number } | null,
) => Promise<number>;

export type LinkOutcome = { notes: number; mentions: number; failed: string[] };

export async function linkInNotes(params: {
  relPaths: readonly string[];
  matcher: OccurrenceMatcher;
  replacementFor: (mention: Mention) => string;
  rewriteNote: RewriteNote;
  // Une seule mention (une seule note dans `relPaths`).
  only?: LinkSelector;
}): Promise<LinkOutcome> {
  const outcome: LinkOutcome = { notes: 0, mentions: 0, failed: [] };
  for (const relPath of params.relPaths) {
    try {
      const count = await params.rewriteNote(relPath, (source) => {
        const result = linkMentions(source, params.matcher, params.replacementFor, params.only);
        return result.count > 0 ? result : null;
      });
      if (count > 0) {
        outcome.notes += 1;
        outcome.mentions += count;
      }
    } catch (error) {
      console.error(`[mentions] « ${relPath} » non modifiée :`, error);
      outcome.failed.push(relPath);
    }
    await yieldToEventLoop();
  }
  return outcome;
}

export function outcomeMessage(outcome: LinkOutcome): string {
  const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
  if (outcome.mentions === 0 && outcome.failed.length === 0) return 'Rien à lier : le texte a changé depuis la recherche.';
  const done = outcome.mentions > 0 ? `${plural(outcome.mentions, 'mention liée', 'mentions liées')} dans ${plural(outcome.notes, 'note', 'notes')}.` : '';
  const failed = outcome.failed.length > 0 ? ` ${plural(outcome.failed.length, 'note a échoué', 'notes ont échoué')}.` : '';
  return (done + failed).trim();
}
