// ✒️ 123ECRITURE — lib/editor/occurrenceAutocomplete.ts — autocomplétion des {{occurrences}}
//////////////////////////////////////////////////////////////////////////////
//
// Autocomplétion des {{occurrences}} dans MdxEditor.tsx et la WebView
// Android — se déclenche dès `{{`, propose les mots déjà dans le
// dictionnaire personnel (voir OccurrencesPanel.tsx) plus une option
// "Créer" en dernier si le texte tapé ne correspond à aucun mot connu.
//
// Valider ce qu'on a tapé crée (ou relie) DIRECTEMENT l'occurrence :
//   • Entrée / clic sur une suggestion : remplace le texte tapé par le mot
//     choisi ET absorbe les `}}` déjà présents après le curseur (posés par
//     closeBrackets ou la commande slash `{{ }}`) — jamais de `}}}}`.
//   • Fermer soi-même les accolades (`{{méta-humain}}`) : l'extension
//     occurrenceAutoCreate crée l'entrée si le mot n'existe pas encore.
//
// Bug corrigé (2026-12, « ça fait une sorte de duplication ») : l'option
// "Créer" attendait la création côté stockage AVANT d'écrire dans la note,
// avec des positions capturées au moment du clic. Pendant l'attente la
// note continuait de vivre (frappe, rafraîchissement du dictionnaire → la
// pastille apparaissait), puis l'insertion différée remplaçait une plage
// périmée : on obtenait la pastille SUIVIE du texte brut « mot}} ». De
// plus les `}}` de closeBrackets n'étaient pas absorbés. Désormais
// l'insertion est SYNCHRONE et la création part en arrière-plan.
//
// Invariants du fichier :
//   • `getKnownWords`/`onCreateWord` sont des fonctions (pas des valeurs
//     figées) : l'extension CodeMirror est construite UNE FOIS et lit les
//     données les plus récentes à chaque frappe.
//   • On exporte la SOURCE (pas une extension `autocompletion()`
//     complète) : `autocompletion()` est singleton côté CodeMirror, or
//     l'éditeur propose AUSSI les [[wikilinks]] et les commandes slash.
//
// SOMMAIRE :
//   1. Utilitaires purs (mot connu, token fermé avant le curseur)
//   2. Source d'autocomplétion
//   3. Création à la fermeture des accolades
//
//////////////////////////////////////////////////////////////////////////////

import { type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

export type OccurrenceAutocompleteOptions = {
  getKnownWords: () => string[];
  onCreateWord: (word: string) => Promise<void>;
};

//////// 1. Utilitaires purs /////////////////////////////////////////////////

const norm = (word: string) => word.normalize('NFC').trim().toLowerCase();

// Mot déjà présent dans le dictionnaire (insensible à la casse/NFC) —
// renvoie la graphie du dictionnaire.
export function findKnownWord(words: readonly string[], typed: string): string | null {
  const t = norm(typed);
  if (!t) return null;
  return words.find((w) => norm(w) === t) ?? null;
}

// Si le texte de la ligne AVANT le curseur se termine par un token fermé
// `{{mot}}`, renvoie le mot (sans espaces autour), sinon null.
export function closedOccurrenceBefore(lineBefore: string): string | null {
  const m = /\{\{([^{}\n]+)\}\}$/.exec(lineBefore);
  if (!m) return null;
  const word = m[1].trim();
  return word || null;
}

// Nombre d'accolades fermantes (0, 1 ou 2) juste après le curseur, à
// absorber lors de l'application d'une suggestion.
export function closingBracesAfter(textAfter: string): number {
  if (textAfter.startsWith('}}')) return 2;
  if (textAfter.startsWith('}')) return 1;
  return 0;
}

//////// 2. Source d'autocomplétion /////////////////////////////////////////

function applyWord(view: EditorView, word: string, from: number, to: number) {
  const after = view.state.sliceDoc(to, Math.min(view.state.doc.length, to + 2));
  const end = to + closingBracesAfter(after);
  const insert = `${word}}}`;
  view.dispatch({
    changes: { from, to: end, insert },
    selection: { anchor: from + insert.length },
    userEvent: 'input.complete',
  });
}

export function occurrenceCompletionSource(options: OccurrenceAutocompleteOptions) {
  return (context: CompletionContext): CompletionResult | null => {
    const match = context.matchBefore(/\{\{[^{}\n]*/);
    if (!match) return null;

    const typed = match.text.slice(2).trim();
    const from = match.from + 2;
    const words = options.getKnownWords();
    const lowerTyped = norm(typed);

    const existing = words.filter((word) => norm(word).includes(lowerTyped));
    // Correspondance exacte en tête : Entrée relie au mot existant.
    existing.sort((a, b) => Number(norm(b) === lowerTyped) - Number(norm(a) === lowerTyped));
    const completions: Completion[] = existing.map((word) => ({
      label: word,
      detail: 'occurrence',
      apply: (view, _completion, applyFrom, applyTo) => applyWord(view, word, applyFrom, applyTo),
    }));

    if (typed && !findKnownWord(words, typed)) {
      // "Créer" EN TÊTE dès que le texte tapé n'est pas déjà un mot connu :
      // Entrée valide ce qu'on a écrit (pas un autre mot qui le contient) ;
      // les mots existants restent accessibles aux flèches / au clic.
      const create: Completion = {
        label: `➕ Créer « ${typed} »`,
        apply: (view, _completion, applyFrom, applyTo) => {
          applyWord(view, typed, applyFrom, applyTo);
          void options.onCreateWord(typed).catch(() => undefined);
        },
      };
      completions.unshift(create);
    }

    if (completions.length === 0) return null;
    return { from, options: completions, filter: false };
  };
}

//////// 3. Création à la fermeture des accolades ////////////////////////////

// Quand l'utilisatrice ferme elle-même `{{mot}}` (frappe de `}`, y
// compris le « saut » par-dessus le `}` posé par closeBrackets, qui est
// une transaction `input.type` sans modification du texte), l'occurrence
// est créée si elle n'existe pas encore. Rien n'est écrit dans la note.
export function occurrenceAutoCreate(options: OccurrenceAutocompleteOptions): Extension {
  const pending = new Set<string>();
  return EditorView.updateListener.of((update) => {
    if (!update.transactions.some((tr) => tr.isUserEvent('input.type'))) return;
    const state = update.state;
    const sel = state.selection.main;
    if (!sel.empty) return;
    const line = state.doc.lineAt(sel.head);
    const before = line.text.slice(0, sel.head - line.from);
    if (!before.endsWith('}')) return;
    const word = closedOccurrenceBefore(before);
    if (!word) return;
    if (findKnownWord(options.getKnownWords(), word)) return;
    const key = norm(word);
    if (pending.has(key)) return;
    pending.add(key);
    void options
      .onCreateWord(word)
      .catch(() => undefined)
      .finally(() => pending.delete(key));
  });
}
