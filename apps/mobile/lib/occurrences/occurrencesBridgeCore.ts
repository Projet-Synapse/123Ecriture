// ✒️ 123ECRITURE — lib/occurrences/occurrencesBridgeCore.ts — pont Occurrences générique (natif Android)
//////////////////////////////////////////////////////////////////////////////
//
// `window.occurrences` sur Android était ABSENT (panneau « Disponible sur
// la version desktop »). Même fichier `.123ecriture/occurrences.json` que
// desktop/web, lu/écrit par les fonctions fournies (readNote/writeNote du
// coffre actif), sur le modèle de lib/properties/propertiesBridgeCore.ts.
//
// Invariants :
//   • Écriture SEULEMENT si le contenu change (writeText est censé passer
//     par writeNoteIfChanged) : jamais de réécriture à vide du fichier
//     synchronisé.
//   • Renommer une entrée ne réécrit que les notes qui contiennent
//     réellement `{{ancien}}` (syntaxe historique) — jamais tout le coffre.
//
//////////////////////////////////////////////////////////////////////////////

import { decodeWordSet, hasAllHashes, termHashes } from '../mentions/wordIndex';
import {
  applyOccurrencePatch,
  createOccurrenceRecord,
  parseOccurrencesText,
  serializeOccurrences,
  type OccurrenceRecord,
  type OccurrenceRecordPatch,
} from './occurrenceModel';

export const OCCURRENCES_PATH = '.123ecriture/occurrences.json';

export type OccurrencesBridgeDeps = {
  readText: (relPath: string) => Promise<string>;
  writeText: (relPath: string, content: string) => Promise<void>;
  listNotes: () => Promise<string[]>;
  // Empreintes de mots déjà en mémoire (vaultLinkIndex) : pré-filtre sûr
  // (zéro faux négatif) évitant de relire les notes qui ne contiennent pas le mot.
  getIndexedWords?: (relPath: string) => string | undefined;
  concurrency?: number;
  newId: () => string;
};

const DEFAULT_OCC_CONCURRENCY = 8;

async function runBoundedOcc<T>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<void>): Promise<void> {
  if (items.length === 0) return;
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const item = items[cursor++];
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, worker));
}

function mightContainWord(encodedWords: string | undefined, needles: readonly number[]): boolean {
  if (!encodedWords || needles.length === 0) return true;
  return hasAllHashes(decodeWordSet(encodedWords), needles);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function createOccurrencesBridge(deps: OccurrencesBridgeDeps) {
  const read = async (): Promise<OccurrenceRecord[]> => {
    try {
      return parseOccurrencesText(await deps.readText(OCCURRENCES_PATH));
    } catch {
      return [];
    }
  };
  const write = async (entries: OccurrenceRecord[]): Promise<OccurrenceRecord[]> => {
    await deps.writeText(OCCURRENCES_PATH, serializeOccurrences(entries));
    return entries;
  };
  const legacyPattern = (word: string, flags = '') => new RegExp(`\\{\\{\\s*${escapeRegExp(word)}\\s*\\}\\}`, flags);

  return {
    list: read,
    create: async (word: string, description?: string) => write(createOccurrenceRecord(await read(), word, description, deps.newId())),
    update: async (id: string, patch: OccurrenceRecordPatch) => {
      const { entries, renamed } = applyOccurrencePatch(await read(), id, patch);
      if (renamed) {
        const needles = termHashes(renamed.from);
        const candidates = (await deps.listNotes()).filter((relPath) =>
          mightContainWord(deps.getIndexedWords?.(relPath), needles),
        );
        const concurrency = deps.concurrency ?? DEFAULT_OCC_CONCURRENCY;
        await runBoundedOcc(candidates, concurrency, async (relPath) => {
          let content: string;
          try {
            content = await deps.readText(relPath);
          } catch {
            return;
          }
          const pattern = legacyPattern(renamed.from, 'g');
          if (!pattern.test(content)) return;
          pattern.lastIndex = 0;
          const updated = content.replace(pattern, `{{${renamed.to}}}`);
          if (updated !== content) await deps.writeText(relPath, updated);
        });
      }
      return write(entries);
    },
    remove: async (id: string) => {
      const entries = await read();
      const next = entries.filter((e) => e.id !== id);
      return next.length === entries.length ? entries : write(next);
    },
    findNotes: async (word: string) => {
      const target = word ?? '';
      const needles = termHashes(target);
      const candidates = (await deps.listNotes()).filter((relPath) =>
        mightContainWord(deps.getIndexedWords?.(relPath), needles),
      );
      const matched = new Array<boolean>(candidates.length).fill(false);
      const concurrency = deps.concurrency ?? DEFAULT_OCC_CONCURRENCY;
      await runBoundedOcc(
        candidates.map((relPath, idx) => ({ relPath, idx })),
        concurrency,
        async ({ relPath, idx }) => {
          try {
            const pattern = legacyPattern(target);
            if (pattern.test(await deps.readText(relPath))) matched[idx] = true;
          } catch {
            // note illisible : ignorée
          }
        },
      );
      return candidates.filter((_, idx) => matched[idx]);
    },
  };
}
