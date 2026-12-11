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
  newId: () => string;
};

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
        const pattern = legacyPattern(renamed.from, 'g');
        for (const relPath of await deps.listNotes()) {
          let content: string;
          try {
            content = await deps.readText(relPath);
          } catch {
            continue;
          }
          pattern.lastIndex = 0;
          if (!pattern.test(content)) continue;
          pattern.lastIndex = 0;
          const updated = content.replace(pattern, `{{${renamed.to}}}`);
          if (updated !== content) await deps.writeText(relPath, updated);
        }
      }
      return write(entries);
    },
    remove: async (id: string) => {
      const entries = await read();
      const next = entries.filter((e) => e.id !== id);
      return next.length === entries.length ? entries : write(next);
    },
    findNotes: async (word: string) => {
      const pattern = legacyPattern(word ?? '');
      const out: string[] = [];
      for (const relPath of await deps.listNotes()) {
        try {
          if (pattern.test(await deps.readText(relPath))) out.push(relPath);
        } catch {
          // note illisible : ignorée
        }
      }
      return out;
    },
  };
}
