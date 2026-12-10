// ✒️ 123ECRITURE — lib/notes/editorTitleRename.ts — titre de la note toujours éditable
//////////////////////////////////////////////////////////////////////////////
//
// Logique PURE (testée, voir editorTitleRename.test.ts) du titre en haut de
// l'éditeur, devenu un champ de saisie permanent (comme Obsidian) : plus de
// « mode renommage » à ouvrir, plus de boutons ✓/✕. Le renommage n'est
// JAMAIS fait à la frappe : seulement quand le champ est validé (Entrée,
// perte du focus, Tab).
//
// Invariants du fichier :
//   • Le titre EST le nom du fichier sans extension (voir noteTitle.ts).
//   • Un nom inchangé (aux espaces de bord près) ne déclenche rien.
//   • Nom vide ou caractère interdit par les systèmes de fichiers
//     (/ \ : * ? " < > | et caractères de contrôle) : refusé AVANT tout
//     appel au coffre — l'ancien renommage supprimait silencieusement les
//     « / » et « \ » (renameTarget.ts), ce qui changeait le nom sans le dire.
//
//////////////////////////////////////////////////////////////////////////////

// Caractères interdits dans un nom de fichier (Windows ; « / » l'est partout).
const FORBIDDEN_CHARS = /[\\/:*?"<>|]/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export type TitleCommitDecision =
  | { kind: 'unchanged' }
  | { kind: 'invalid'; message: string }
  | { kind: 'rename'; name: string };

export function decideTitleCommit(currentName: string, draft: string): TitleCommitDecision {
  const trimmed = (draft ?? '').trim();
  if (trimmed === currentName.trim()) return { kind: 'unchanged' };
  if (!trimmed) {
    return { kind: 'invalid', message: 'Le titre ne peut pas être vide. L’ancien titre a été rétabli.' };
  }
  const found = new Set<string>();
  for (const char of trimmed) {
    if (FORBIDDEN_CHARS.test(char)) found.add(char);
    else if (CONTROL_CHARS.test(char)) found.add('caractère de contrôle');
  }
  if (found.size > 0) {
    const list = [...found].map((c) => (c === 'caractère de contrôle' ? c : `« ${c} »`)).join(', ');
    return {
      kind: 'invalid',
      message: `Le titre contient un caractère interdit : ${list}. L’ancien titre a été rétabli.`,
    };
  }
  return { kind: 'rename', name: trimmed };
}

// Message affiché quand le coffre refuse le renommage (nom déjà pris…).
export function titleRenameFailureMessage(errorMessage: string): string {
  const base = (errorMessage || 'Le renommage a échoué.').replace(/\s*$/, '');
  return `${base}${/[.!?]$/.test(base) ? '' : '.'} L’ancien titre a été rétabli.`;
}
