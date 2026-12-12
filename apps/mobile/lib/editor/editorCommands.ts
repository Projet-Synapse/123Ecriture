// ✒️ 123ECRITURE — lib/editor/editorCommands.ts — commandes de la barre d'outils vers l'éditeur WebView
//////////////////////////////////////////////////////////////////////////////
//
// Sur Android/iOS, l'éditeur CodeMirror vit dans une WebView
// (MdxEditorWeb.tsx + webview/editor-entry.tsx) : NotesScreen n'a pas
// d'EditorView sous la main (viewRef reste null). Les boutons de la barre
// d'outils passent donc par le pont RN → web sous forme de COMMANDES
// sérialisables (une fonction ne traverse pas injectJavaScript) ; la page
// web les applique sur SON EditorView avec la MÊME logique que le desktop
// (NOTES_TOOLBAR_ACTIONS / mdxFormatting.ts).
//
// Invariants du fichier :
//   • Une commande est du JSON pur : `format` (id d'action de la barre),
//     `undo`/`redo`, `insert` (texte inséré à la place de la sélection —
//     pièce jointe, modèle), `select` (saut à un offset, ex. résultat de
//     recherche — ne modifie pas le texte).
//   • parseEditorCommand rejette tout ce qui n'est pas une commande connue
//     (la page web n'exécute jamais un message arbitraire).
//   • applyTextCommand est PURE (texte + sélection → texte + sélection) ;
//     null = rien à appliquer (id inconnu, undo/redo traités à part).
//
// SOMMAIRE :
//   1. Types et (dé)sérialisation
//   2. Application pure (format / insert)
//   3. Routage des boutons natifs
//
//////////////////////////////////////////////////////////////////////////////

import type { FormattingResult, Selection } from './mdxFormatting';
import { NOTES_TOOLBAR_ACTIONS } from './notesToolbarActions';

//////// 1. Types et (dé)sérialisation /////////////////////////////////////

export type EditorCommand =
  | { kind: 'format'; id: string }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'insert'; text: string }
  // « ✨ Formater le fichier » (lib/editor/formatter.ts) appliqué DANS
  // l'éditeur, en un changement minimal : annulable par Ctrl+Z / ↶.
  | { kind: 'formatDoc'; settings: unknown }
  | { kind: 'select'; from: number; to: number }
  // Donne le focus à l'éditeur SANS changer la sélection (Tab depuis le
  // titre de la note).
  | { kind: 'focus' }
  // Bouton « / » de la barre : ouvre le menu des commandes slash à la
  // position du curseur (lib/editor/slashMenu.ts, openSlashMenu).
  | { kind: 'slashMenu' };

export function parseEditorCommand(raw: unknown): EditorCommand | null {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object') return null;
  const cmd = value as Record<string, unknown>;
  if (cmd.kind === 'undo' || cmd.kind === 'redo' || cmd.kind === 'focus' || cmd.kind === 'slashMenu') return { kind: cmd.kind };
  if (cmd.kind === 'format' && typeof cmd.id === 'string') return { kind: 'format', id: cmd.id };
  if (cmd.kind === 'insert' && typeof cmd.text === 'string') return { kind: 'insert', text: cmd.text };
  if (cmd.kind === 'formatDoc') return { kind: 'formatDoc', settings: cmd.settings };
  if (
    cmd.kind === 'select' &&
    typeof cmd.from === 'number' &&
    Number.isFinite(cmd.from) &&
    typeof cmd.to === 'number' &&
    Number.isFinite(cmd.to)
  ) {
    return { kind: 'select', from: cmd.from, to: cmd.to };
  }
  return null;
}

// Script injecté dans la WebView (MdxEditorWeb) : double JSON.stringify →
// la page reçoit une CHAÎNE, jamais du code interprété.
export function editorCommandScript(cmd: EditorCommand): string {
  return `window.__editorApi && window.__editorApi.runCommand && window.__editorApi.runCommand(${JSON.stringify(JSON.stringify(cmd))});`;
}

//////// 2. Application pure (format / insert) ///////////////////////////////

export function applyTextCommand(text: string, selection: Selection, cmd: EditorCommand): FormattingResult | null {
  if (cmd.kind === 'insert') {
    const start = Math.min(selection.start, selection.end);
    const end = Math.max(selection.start, selection.end);
    const cursor = start + cmd.text.length;
    return { text: text.slice(0, start) + cmd.text + text.slice(end), selection: { start: cursor, end: cursor } };
  }
  if (cmd.kind === 'format') {
    const action = NOTES_TOOLBAR_ACTIONS.find((candidate) => candidate.id === cmd.id);
    if (!action || NATIVE_SPECIAL_IDS.has(action.id)) return null;
    return action.run(text, selection);
  }
  return null;
}

//////// 3. Routage des boutons natifs /////////////////////////////////////////

// Boutons qui ne sont PAS une mise en forme du texte : traités par
// NotesScreen (sélecteur de fichier, menu des modèles, correcteur) ou par
// l'historique de CodeMirror (undo/redo).
const NATIVE_SPECIAL_IDS = new Set(['attach', 'template', 'lint', 'undo', 'redo', 'slash']);

export type ToolbarRoute = 'format' | 'undo' | 'redo' | 'attach' | 'template' | 'lint' | 'slash';

export function toolbarRoute(id: string): ToolbarRoute {
  if (id === 'undo' || id === 'redo' || id === 'attach' || id === 'template' || id === 'lint' || id === 'slash') return id;
  return 'format';
}
