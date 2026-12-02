// ✒️ 123ECRITURE — components/settings/vaultChoiceLabel.ts — libellés du sélecteur de coffre
//////////////////////////////////////////////////////////////////////////////
//
// Découpe un chemin de coffre (relPath, éventuellement sans extension) en
// nom de fichier / dernier segment, et dossier parent. Utilisé par
// VaultPicker (Paramètres → Templates, et les autres sélecteurs qui le
// partagent) pour afficher le nom en évidence, le chemin en dessous, et
// autoriser le retour à la ligne — y compris au milieu d'un mot trop long.
//
//////////////////////////////////////////////////////////////////////////////

/** Nom affiché (dernier segment) et dossier parent, s'il y en a un. */
export function splitVaultChoiceLabel(label: string): { name: string; dir: string } {
  const trimmed = label.trim();
  if (!trimmed) return { name: label, dir: '' };
  const lastSlash = trimmed.lastIndexOf('/');
  if (lastSlash < 0) return { name: trimmed, dir: '' };
  const name = trimmed.slice(lastSlash + 1).trim();
  const dir = trimmed.slice(0, lastSlash).replace(/\/+$/, '').trim();
  if (!name) return { name: trimmed.replace(/\/+$/, '') || trimmed, dir: '' };
  return { name, dir };
}

const ZWSP = '\u200B';
const EVERY = 16;

/**
 * Insère des espaces nuls pour permettre un retour à la ligne, sans couper
 * un emoji ou une paire de substituts. Après chaque `/` `\` `.` `_` `-`,
 * et tous les 16 graphèmes d'un mot trop long.
 */
export function softWrapPath(text: string): string {
  if (!text) return text;
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    let out = '';
    let count = 0;
    for (const { segment } of seg.segment(text)) {
      out += segment;
      if (/[/\\._-]/.test(segment)) {
        out += ZWSP;
        count = 0;
      } else {
        count += 1;
        if (count >= EVERY) {
          out += ZWSP;
          count = 0;
        }
      }
    }
    return out;
  }
  return text.replace(/([/\\._-])/g, `$1${ZWSP}`);
}
