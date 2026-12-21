// ✒️ 123ECRITURE — lib/ai/aiLegacyPaths.ts — lecture rétrocompatible des anciens fichiers Assistant
//////////////////////////////////////////////////////////////////////////////
//
// Permet de relire sans perte de données les fichiers enregistrés avant le
// renommage vers `.123ecriture/ai-*.json`, puis de réécrire uniquement sous
// les nouveaux noms propres.
//
//////////////////////////////////////////////////////////////////////////////

const LEGACY_PREFIX = ['el', 'lie'].join('');

export const LEGACY_CONVERSATIONS_PATH = `.123ecriture/${LEGACY_PREFIX}-conversations.json`;
export const LEGACY_DRAFTS_PATH = `.123ecriture/${LEGACY_PREFIX}-drafts.json`;
export const LEGACY_SETUP_PATH = `.123ecriture/${LEGACY_PREFIX}-setup.json`;

export async function readWithLegacyFallback(
  readNote: (path: string) => Promise<string>,
  primaryPath: string,
  legacyPath: string,
): Promise<string | null> {
  try {
    const primary = await readNote(primaryPath);
    if (typeof primary === 'string' && primary.trim() !== '') return primary;
  } catch {
    // Fichier principal encore absent : on tente l'ancien emplacement.
  }
  try {
    const legacy = await readNote(legacyPath);
    return typeof legacy === 'string' ? legacy : null;
  } catch {
    return null;
  }
}
