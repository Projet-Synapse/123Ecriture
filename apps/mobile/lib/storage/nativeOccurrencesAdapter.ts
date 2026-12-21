// ✒️ 123ECRITURE — lib/storage/nativeOccurrencesAdapter.ts — pont Occurrences natif (Android)
//////////////////////////////////////////////////////////////////////////////
//
// `window.occurrences` sur Android : même `.123ecriture/occurrences.json`
// DU COFFRE ACTIF que desktop/web, lu/écrit via readNote/writeNote (comme
// properties.json, voir nativePropertiesAdapter.ts) — synchronisé avec le
// reste du coffre. Logique dans lib/occurrences/occurrencesBridgeCore.ts.
//
//////////////////////////////////////////////////////////////////////////////

import { vaultLinkIndex } from '../linkIndex';
import { flattenNotes } from '../notes/vaultTree';
import { createOccurrencesBridge } from '../occurrences/occurrencesBridgeCore';
import { activeVaultAdapter as vault } from './vaultBackend';
import { writeNoteIfChanged } from './writeIfChanged';

// Hermes n'expose pas crypto.randomUUID — identifiant local suffisant.
let idCounter = 0;
function newId(): string {
  idCounter += 1;
  return `o-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export const nativeOccurrencesBridge: OccurrencesBridge = createOccurrencesBridge({
  readText: (relPath) => vault.readNote(relPath),
  writeText: async (relPath, content) => {
    await writeNoteIfChanged(
      (p) => vault.readNote(p),
      (p, c) => vault.writeNote(p, c),
      relPath,
      content,
    );
  },
  getIndexedWords: (relPath) => {
    const entry = vaultLinkIndex.getSnapshot().entries.get(relPath);
    return typeof entry?.words === 'string' && entry.words.length > 0 ? entry.words : undefined;
  },
  listNotes: async () =>
    flattenNotes(await vault.listTree())
      .map((note) => note.relPath)
      .filter((relPath) => /\.mdx$/i.test(relPath) && !relPath.startsWith('.trash/')),
  newId,
});
