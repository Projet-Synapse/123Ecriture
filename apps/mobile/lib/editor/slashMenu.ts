// ✒️ 123ECRITURE — lib/editor/slashMenu.ts — menu des commandes slash (intégration CodeMirror)
//////////////////////////////////////////////////////////////////////////////
//
// Branche les commandes slash (lib/editor/slashCommands.ts) sur
// CodeMirror comme une SOURCE D'AUTOCOMPLÉTION de plus — celle des
// [[liens]] et des {{occurrences}} vit dans le même `autocompletion()`
// (MdxEditor.tsx sur desktop/web, webview/editor-entry.tsx sur Android) :
// on récupère gratuitement le popup flottant près du curseur, ↑ ↓ Entrée
// Échap, le clic/toucher sur une entrée et le repositionnement.
//
// Invariants du fichier :
//   • Une seule instance d'`autocompletion()` par éditeur : ce module ne
//     la crée pas, il fournit la source, les icônes (addToOptions) et les
//     styles.
//   • Choisir une commande retire le `/requête` puis applique la commande
//     dans UNE transaction (un seul Ctrl+Z annule tout) ; le changement est
//     minimal (docSync.minimalChange), pas un remplacement du document.
//   • openSlashMenu (bouton « / » de la barre) écrit un « / » au curseur —
//     précédé d'une espace si on est collé à un mot — puis ouvre le MÊME
//     menu : filtrage et clavier identiques à la frappe. Il ne remplace
//     jamais la sélection. Dans un code/lien/URL il n'écrit rien.
//   • Sans pont pour les actions de l'appli (`onAppCommand`), les commandes
//     « pièce jointe / modèle / formater » ne sont pas proposées.
//
// SOMMAIRE :
//   1. La source d'autocomplétion
//   2. Ouverture depuis la barre d'outils
//   3. Icônes et styles du menu
//
//////////////////////////////////////////////////////////////////////////////

import {
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSection,
} from '@codemirror/autocomplete';
import type { EditorView } from '@codemirror/view';

import { minimalChange } from './docSync';
import {
  applySlashCommand,
  availableSlashCommands,
  filterSlashCommands,
  findSlashTrigger,
  isSlashBlocked,
  SLASH_SECTIONS,
  type SlashAppId,
  type SlashCommand,
} from './slashCommands';

//////// 1. La source d'autocomplétion /////////////////////////////////////////

export type SlashMenuEnv = {
  // Lance une action de l'appli (pièce jointe, modèle, formatage) — le
  // `/xxx` est déjà retiré du texte. Absent = ces commandes sont masquées.
  onAppCommand?: (id: SlashAppId) => void;
  // Horloge injectable (tests) pour « Date du jour » / « Heure actuelle ».
  now?: () => Date;
};

type SlashCompletion = Completion & { slashGlyph?: string };

// Une section par rubrique, dans l'ordre du catalogue (affichées seulement
// quand la saisie est vide : filtrée, la liste est triée par pertinence).
const SECTION_BY_NAME = new Map<string, CompletionSection>(
  SLASH_SECTIONS.map((name, rank) => [name, { name, rank }]),
);

function runSlashCommand(view: EditorView, command: SlashCommand, from: number, to: number, env: SlashMenuEnv): void {
  const doc = view.state.doc.toString();
  const applied = applySlashCommand(doc, { from, to }, command, env.now?.() ?? new Date());
  const change = minimalChange(doc, applied.text);
  const length = applied.text.length;
  view.dispatch({
    changes: change ?? undefined,
    selection: {
      anchor: Math.min(applied.selection.start, length),
      head: Math.min(applied.selection.end, length),
    },
    scrollIntoView: true,
    userEvent: 'input.complete',
  });
  if (applied.app) env.onAppCommand?.(applied.app);
  // Lien interne / occurrence : le curseur est entre les délimiteurs, on
  // enchaîne sur l'autocomplétion des notes / des mots.
  else if (applied.thenComplete) setTimeout(() => startCompletion(view), 0);
}

export function slashCompletionSource(getEnv: () => SlashMenuEnv) {
  return (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos);
    const trigger = findSlashTrigger(line.text.slice(0, context.pos - line.from));
    if (!trigger) return null;
    const from = line.from + trigger.index;
    // Test coûteux (document entier) seulement une fois le déclencheur reconnu.
    if (isSlashBlocked(context.state.doc.toString(), from)) return null;

    const env = getEnv();
    const commands = filterSlashCommands(availableSlashCommands(Boolean(env.onAppCommand)), trigger.query);
    if (commands.length === 0) return null;
    const grouped = trigger.query.trim() === '';

    return {
      from,
      options: commands.map(
        (command): SlashCompletion => ({
          label: command.label,
          detail: command.hint,
          slashGlyph: command.glyph,
          section: grouped ? SECTION_BY_NAME.get(command.section) : undefined,
          apply: (view, _completion, applyFrom, applyTo) => runSlashCommand(view, command, applyFrom, applyTo, env),
        }),
      ),
      // Déjà filtrée et triée par filterSlashCommands : CodeMirror ne doit pas la re-trier.
      filter: false,
    };
  };
}

//////// 2. Ouverture depuis la barre d'outils ///////////////////////////////////

// Bouton « / » : écrit un « / » au curseur (sans toucher à la sélection) et
// ouvre le menu. Faux si la position est dans un code/lien/URL (rien écrit).
export function openSlashMenu(view: EditorView): boolean {
  const position = view.state.selection.main.to;
  const line = view.state.doc.lineAt(position);
  const before = line.text.slice(0, position - line.from);
  view.focus();
  // Déjà un « /requête » en cours au curseur : on rouvre juste le menu.
  const pending = findSlashTrigger(before);
  if (pending && !isSlashBlocked(view.state.doc.toString(), line.from + pending.index)) {
    startCompletion(view);
    return true;
  }
  const needsSpace = before.length > 0 && !/\s$/.test(before);
  const insert = needsSpace ? ' /' : '/';
  if (isSlashBlocked(view.state.doc.toString(), position + insert.length - 1)) return false;
  view.dispatch({
    changes: { from: position, to: position, insert },
    selection: { anchor: position + insert.length },
    scrollIntoView: true,
    userEvent: 'input.type',
  });
  startCompletion(view);
  return true;
}

//////// 3. Icônes et styles du menu //////////////////////////////////////////////

// À passer à `autocompletion({ addToOptions })` : le glyphe de la commande,
// après l'icône de type et avant le nom.
export const slashAddToOptions = [
  {
    render(completion: Completion): Node | null {
      const glyph = (completion as SlashCompletion).slashGlyph;
      if (!glyph) return null;
      const element = document.createElement('span');
      element.className = 'cm-slash-glyph';
      element.setAttribute('aria-hidden', 'true');
      element.textContent = glyph;
      return element;
    },
    position: 25,
  },
];

export type SlashMenuColors = { accent: string; surface: string; border: string; text: string; textMuted: string };

// Règles à ajouter à l'EditorView.theme de l'éditeur (en plus de celles du
// popup d'autocomplétion) : glyphe, en-têtes de rubrique, description.
export function slashMenuStyles(colors: SlashMenuColors): Record<string, Record<string, string>> {
  return {
    '.cm-slash-glyph': {
      display: 'inline-block',
      minWidth: '1.8em',
      marginRight: '0.4em',
      textAlign: 'center',
      fontSize: '0.9em',
      fontWeight: '600',
      color: colors.textMuted,
    },
    '.cm-tooltip-autocomplete ul li[aria-selected] .cm-slash-glyph': { color: colors.accent },
    '.cm-tooltip-autocomplete completion-section': {
      color: colors.textMuted,
      fontSize: '0.75em',
      letterSpacing: '0.04em',
      textTransform: 'uppercase',
      padding: '4px 10px 2px',
    },
  };
}
