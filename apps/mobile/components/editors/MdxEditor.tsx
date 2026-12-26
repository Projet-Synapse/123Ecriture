import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import CodeMirror, { EditorView, ExternalChange, type ReactCodeMirrorRef } from '@uiw/react-codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { autocompletion } from '@codemirror/autocomplete';
import { search as searchExtension, searchKeymap } from '@codemirror/search';
import { keymap } from '@codemirror/view';
import { Prec } from '@codemirror/state';

import { attachmentPasteExtension } from '../../lib/editor/attachmentPaste';
import { DocSync } from '../../lib/editor/docSync';
import { createLivePreviewExtension } from '../../lib/editor/mdxLivePreview';
import { tableKeymap } from '../../lib/editor/tableKeymap';
import { enableOsEmojiInsertion } from '../../lib/editor/osEmojiInsertion';
import { occurrenceAutoCreate, occurrenceCompletionSource } from '../../lib/editor/occurrenceAutocomplete';
import { occurrencePreviewExtension, type OccurrencePreviewSettings } from '../../lib/editor/occurrencePreview';
import { wikilinkCompletionSource } from '../../lib/editor/wikilinkAutocomplete';
import { slashAddToOptions, slashCompletionSource, slashMenuStyles, type SlashMenuEnv } from '../../lib/editor/slashMenu';
import type { SlashAppId } from '../../lib/editor/slashCommands';
import { editorHighlightExtensions } from '../../lib/editor/codemirrorHighlight';
import { createSupertagHighlight } from '../../lib/editor/supertagHighlight';
import { useSupertags } from '../../lib/supertags';
import type { FormattingResult, Selection } from '../../lib/editor/mdxFormatting';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/editors/MdxEditor.tsx — l'éditeur CodeMirror des notes (Source + Intermédiaire)
//////////////////////////////////////////////////////////////////////////////
//
// Wrapper CodeMirror (@uiw/react-codemirror) utilisé par NotesScreen pour
// les modes Source (`livePreview=false`, texte brut) et Intermédiaire
// (`livePreview=true`, décorations façon Obsidian via lib/mdxLivePreview.ts).
// Compose les extensions : autocomplétion `{{occurrences}}` et `[[notes]]`
// (une seule instance `autocompletion()`, sources à déclencheurs
// disjoints), recherche dans la note (Ctrl/Cmd+F), raccourcis de la barre
// de formatage en Prec.highest, contournement du blocage du panneau emoji
// Windows. S'intègre directement dans l'arbre React Native — l'app tourne
// en react-dom, ce wrapper « DOM pur » n'a besoin d'aucune échappatoire
// ref+useEffect.
//
// Invariants du fichier :
//   • Un seul composant pour les deux modes : pas deux widgets à
//     synchroniser ; l'Aperçu (lecture seule) reste NoteRenderer.tsx.
//   • Les useMemo des extensions ne se recréent qu'au changement RÉEL de
//     leurs entrées (thème, listes de complétion) — jamais à chaque frappe.
//   • Le `style` posé sur CodeMirror corrige le flexbug de hauteur du div
//     wrapper (`flex:1` + `minHeight:0` + `flexDirection:'column'`) :
//     sans lui, .cm-scroller grandit à la hauteur du contenu entier et
//     l'éditeur perd tout scroll.
//
// SOMMAIRE :
//   1. Plugins exportés (emoji, piles de polices)
//   2. Le composant : props, thèmes et extensions
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Plugins exportés (emoji, piles de polices) /////////////////////

// Panneau emoji Windows (Win+.) : `autocorrect="on"` sur la zone éditable
// (voir lib/editor/osEmojiInsertion.ts — l'ancien ViewPlugin qui retirait
// l'attribut ne s'appliquait jamais). RÉEXPORTÉ ici : CodeEditor.tsx
// l'importe depuis ce module.
export { enableOsEmojiInsertion };

// Piles de police web-safe pour Paramètres → Éditeur → Police d'écriture.
// 'system' garde le comportement d'origine ('inherit', hérite de la police
// système du thème global) ; les autres sont des piles CSS classiques —
// aucune n'a besoin d'un fichier de police embarqué.
export const EDITOR_FONT_STACKS: Record<EditorFontFamily, string> = {
  system: 'inherit',
  sans: '"Segoe UI", Helvetica, Arial, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: '"Fira Code", "JetBrains Mono", Consolas, monospace',
  dyslexic: '"OpenDyslexic", "Comic Sans MS", sans-serif',
};

//////// 2. Le composant : props, thèmes et extensions /////////////////////

// Éditeur MDX — remplace l'ancien `TextInput` brut pour les modes "Source"
// et "Intermédiaire" (voir NotesScreen.tsx). Un seul composant pour les
// deux modes : `livePreview=false` = CodeMirror nu (texte brut, comme un
// éditeur de code classique) ; `livePreview=true` = même éditeur + le
// `ViewPlugin` de lib/mdxLivePreview.ts (décorations façon Obsidian —
// gras/italique/titres stylés, liens/tags/occurrences/embeds en pastilles,
// tout révélé en texte brut quand le curseur est dedans). "Aperçu" (lecture
// seule, rendu complet) reste `NoteRenderer.tsx`, inchangé.
//
// S'intègre directement dans l'arbre React Native — l'app tourne comme une
// vraie appli react-dom (web export Expo compilé par react-native-web),
// donc un composant React « DOM pur » comme ce wrapper CodeMirror n'a besoin
// d'aucune échappatoire ref+useEffect (contrairement à SvgOverlay.tsx/
// AudioEmbed.tsx, qui injectent du DOM brut pour des primitives que RN
// n'expose pas du tout).
type Props = {
  value: string;
  onChange: (text: string) => void;
  livePreview: boolean;
  // Contenu (React) rendu AU-DESSUS du texte, DANS le scroller CodeMirror
  // (le bloc Propriétés fait partie du scroll en mode Intermédiaire, comme
  // Obsidian) : rendu via un portail React dans un widget CM position 0.
  // null/absent = rien (mode Source par ex.).
  headerContent?: React.ReactNode;
  // CM sans hauteur fixe (le PARENT scrolle) — sert au mode Intermédiaire
  // où le bloc Propriétés fait partie du même scroll que le texte. En mode
  // Source, false = CM garde son propre scroll interne.
  autoHeight?: boolean;
  theme: Theme;
  onOpenWikilink: (target: string) => void;
  onOpenOccurrence?: (word: string) => void;
  // Mots du dictionnaire personnel (casse d'origine, voir
  // OccurrencesPanel.tsx) et création à la volée depuis l'autocomplétion
  // `{{` — voir lib/occurrenceAutocomplete.ts. Optionnels : sans eux,
  // taper `{{` ne propose simplement aucune suggestion.
  occurrenceWords?: string[];
  onCreateOccurrence?: (word: string) => Promise<void>;
  // Dictionnaire complet (mots-clés, définitions) + réglages : aperçu de la
  // définition sous le curseur (lib/editor/occurrencePreview.ts). Absent =
  // pas d'aperçu.
  occurrenceEntries?: OccurrenceEntry[];
  occurrencePreview?: OccurrencePreviewSettings;
  // Chemin de la note ouverte : clé du choix « Ignorer » de la suggestion
  // de lien (lib/occurrences/linkSuggestIgnore.ts).
  currentRelPath?: string | null;
  // Noms des notes du coffre pour l'autocomplétion `[[` (voir
  // lib/wikilinkAutocomplete.ts) — la résolution d'un wikilink se fait par
  // NOM (comme handleOpenWikilink dans NotesScreen.tsx), pas par chemin.
  // Optionnel pour la même raison qu'occurrenceWords.
  noteNames?: string[];
  // Résolution d'un embed `![[...]]` en data URL affichable dans le flux
  // (widget image du Live Preview) — fournie par NotesScreen.tsx AVEC son
  // cache de session (le widget est recréé à chaque frappe : sans cache,
  // chaque caractère tapé relirait le fichier image). Optionnel : sans
  // elle, les embeds image gardent la pastille 📎 historique.
  resolveEmbedUrl?: (target: string) => Promise<string | null>;
  // Cible d'un [[lien]] existante ? false = pastille atténuée (voir
  // mdxLivePreview.ts). Nouvelle fonction à chaque changement de l'arbre :
  // l'aperçu vivant est alors recréé (pastilles recalculées).
  isWikilinkResolved?: (target: string) => boolean;
  onReady?: (ref: ReactCodeMirrorRef) => void;
  // Commandes slash (« / » en début de ligne ou après un espace) : actions de
  // l'appli proposées par le menu (pièce jointe, modèle, formater le
  // fichier), lancées par NotesScreen APRÈS retrait du `/xxx`. Absent = ces
  // trois commandes ne sont pas proposées (lib/editor/slashMenu.ts).
  onSlashAppCommand?: (id: SlashAppId) => void;
  // Paramètres → Éditeur (voir PreferencesContext.tsx). Valeurs par défaut
  // alignées sur DEFAULT_PREFERENCES pour rester utilisable si le composant
  // est monté sans ces props (ex. anciens appelants, tests).
  fontSize?: number;
  fontFamily?: EditorFontFamily;
  closeBrackets?: boolean;
  // Raccourcis clavier de la barre de formatage (voir
  // lib/notesToolbarActions.ts, NOTES_TOOLBAR_ACTIONS[].shortcut) — même
  // fonction `run` que le clic sur le bouton correspondant, exécutée ici
  // directement sur l'EditorView plutôt que via NotesScreen.applyFormatting
  // (MdxEditor est le seul à détenir la vraie instance CodeMirror avant que
  // `onReady` ne la remonte). Optionnel : sans cette prop, seuls les
  // raccourcis par défaut de CodeMirror s'appliquent, comme avant.
  shortcuts?: { key: string; run: (text: string, selection: Selection) => FormattingResult }[];
};

// Bouton « Ouvrir » de la carte de repli des images non affichables
// (aperçu vivant) — pont du coffre (desktop : application par défaut ; web :
// téléchargement). Fonction de module : stable, pas de recréation de
// l'extension à chaque rendu.
function openAttachmentOutside(target: string): void {
  const open = typeof window !== 'undefined' ? window.vault?.openAttachment : undefined;
  if (!open) return;
  open(target).catch((err: unknown) => console.error('[embed] ouverture impossible :', err));
}

// Fichier COLLÉ ou GLISSÉ dans la note (lib/editor/attachmentPaste.ts) :
// copié dans `<attachmentsFolder>/` par le pont du coffre, puis `![[nom]]`.
// Extension de module (stable) ; absente si le coffre ne sait pas importer
// (coffre web) — le collage garde alors le comportement de CodeMirror.
// Lu à la création des extensions (pas au chargement du module : le pont
// peut être installé après).
let attachmentPaste: ReturnType<typeof attachmentPasteExtension> | null = null;
function attachmentPasteIfSupported() {
  if (attachmentPaste) return attachmentPaste;
  const vault = typeof window !== 'undefined' ? window.vault : undefined;
  if (!vault?.importAttachmentData) return null;
  attachmentPaste = attachmentPasteExtension(
    async ({ name, base64, mimeType }) => {
      const importData = window.vault?.importAttachmentData;
      if (!importData) return null;
      return (await importData(name, base64, mimeType)).name;
    },
    (message) => console.error('[pièces jointes]', message),
  );
  return attachmentPaste;
}

export function MdxEditor({
  value,
  onChange,
  livePreview,
  autoHeight = false,
  theme,
  onOpenWikilink,
  onOpenOccurrence,
  occurrenceWords,
  onCreateOccurrence,
  occurrenceEntries,
  occurrencePreview,
  currentRelPath,
  noteNames,
  resolveEmbedUrl,
  isWikilinkResolved,
  onReady,
  onSlashAppCommand,
  fontSize = 15,
  fontFamily = 'system',
  closeBrackets = true,
  shortcuts,
}: Props) {
  // Synchro `value` → éditeur GARDÉE (lib/editor/docSync.ts) : le `value`
  // contrôlé de @uiw/react-codemirror remplaçait tout le doc dès qu'un
  // rendu en retard (ou un corps normalisé) différait du doc — et, pendant
  // la frappe, il différait cette mise à jour PÉRIMÉE puis l'appliquait à
  // la pause suivante : les dernières lettres tapées disparaissaient. On ne
  // lui passe donc que la valeur INITIALE ; les changements externes sont
  // appliqués ici, en diff, échos et versions antérieures ignorés.
  const [seedValue] = useState(value);
  const [docSync] = useState(() => new DocSync());
  const viewRef = useRef<EditorView | null>(null);
  const valueRef = useRef(value);
  const syncFromParent = useCallback(
    (view: EditorView, next: string) => {
      const change = docSync.incoming(next, view.state.doc.toString());
      if (change) view.dispatch({ changes: change, annotations: [ExternalChange.of(true)] });
    },
    [docSync],
  );
  useEffect(() => {
    valueRef.current = value;
    if (viewRef.current) syncFromParent(viewRef.current, value);
  }, [value, syncFromParent]);
  const handleChange = useCallback(
    (text: string) => {
      docSync.noteEmitted(text);
      onChange(text);
    },
    [docSync, onChange],
  );

  const editorTheme = useMemo(
    () =>
      EditorView.theme({
        '&': {
          // Fond de l'éditeur RÉGLABLE indépendamment (Paramètres →
          // Personnalisation) — retombe sur le fond du mode sinon.
          backgroundColor: theme.editorBackground ?? theme.background,
          color: theme.text,
          height: autoHeight ? 'auto' : '100%',
          fontSize: `${fontSize}px`,
        },
        '.cm-content': { padding: '16px', caretColor: theme.accent },
        '.cm-scroller': { fontFamily: EDITOR_FONT_STACKS[fontFamily], lineHeight: '1.6' },
        '&.cm-focused .cm-cursor': { borderLeftColor: theme.accent },
        '&.cm-focused .cm-selectionBackground, ::selection': { backgroundColor: `${theme.accent}33` },
        '.cm-gutters': { display: 'none' },
        '.cm-activeLine': { backgroundColor: 'transparent' },
        // Panneau de recherche dans la note (Ctrl/Cmd+F, voir
        // searchExtensions plus bas) : sans ça il reste blanc/gris CodeMirror
        // même en thème sombre — incohérent avec le reste de l'app.
        '.cm-panels': {
          backgroundColor: theme.surface,
          color: theme.text,
          borderColor: theme.border,
          fontFamily: 'inherit',
        },
        '.cm-panels input, .cm-panels button': {
          backgroundColor: theme.background,
          color: theme.text,
          borderColor: theme.border,
        },
        '.cm-panels label': { color: theme.textMuted },
        '.cm-searchMatch': { backgroundColor: `${theme.accent}44` },
        '.cm-searchMatch-selected': { backgroundColor: `${theme.accent}88` },
        // Mini-navigateur d'autocomplétion (popup flottant des sources
        // `[[` et `{{`, voir completionExtension plus bas) : sans ces
        // règles il sort dans les couleurs par défaut de CodeMirror —
        // blanc sur les deux thèmes, sélection grise — et passe pour un
        // élément étranger. Mêmes couleurs que le reste de l'app.
        '.cm-tooltip.cm-tooltip-autocomplete': {
          backgroundColor: theme.surface,
          border: `1px solid ${theme.border}`,
          borderRadius: '8px',
          overflow: 'hidden',
          boxShadow: '0 8px 24px rgba(0, 0, 0, 0.25)',
          fontFamily: 'inherit',
        },
        '.cm-tooltip-autocomplete ul li': {
          color: theme.text,
          padding: '5px 10px',
          fontSize: '0.92em',
        },
        '.cm-tooltip-autocomplete ul li[aria-selected]': {
          backgroundColor: `${theme.accent}26`,
          color: theme.accent,
        },
        '.cm-completionDetail': { color: theme.textMuted, fontStyle: 'normal' },
        ...slashMenuStyles(theme),
      }),
    [theme, fontSize, fontFamily, autoHeight],
  );

  const liveExtension = useMemo(
    () =>
      createLivePreviewExtension(
        { accent: theme.accent, surface: theme.surface, border: theme.border, textMuted: theme.textMuted },
        { onOpenWikilink, onOpenOccurrence, resolveEmbedUrl, isWikilinkResolved, onOpenAttachment: openAttachmentOutside },
      ),
    [theme, onOpenWikilink, onOpenOccurrence, resolveEmbedUrl, isWikilinkResolved],
  );

  // Aperçu des occurrences sous le curseur : recompilé seulement quand le
  // dictionnaire, les réglages ou le thème changent (jamais à la frappe).
  // Aperçu recompilé aussi au changement de note (clé du « Ignorer » de la
  // suggestion de lien) — rare, et la compilation du dictionnaire est légère.
  const occurrencePreviewExt = useMemo(
    () =>
      occurrenceEntries && occurrencePreview
        ? occurrencePreviewExtension({
            entries: occurrenceEntries,
            settings: occurrencePreview,
            colors: { accent: theme.accent, surface: theme.surface, border: theme.border, text: theme.text, textMuted: theme.textMuted },
            onOpenEntry: onOpenOccurrence ? (entry) => onOpenOccurrence(entry.word) : undefined,
            linkSuggest: { getNoteKey: () => currentRelPath ?? null },
          })
        : null,
    [occurrenceEntries, occurrencePreview, theme, onOpenOccurrence, currentRelPath],
  );

  // Recréée seulement quand le dictionnaire, la liste de notes ou les
  // callbacks changent VRAIMENT (une mutation — création/renommage/
  // suppression — pas à chaque frappe : ces listes ne bougent pas pendant
  // la frappe normale) : pas besoin de l'échappatoire "ref lue dans une
  // closure figée" pour rester à jour. UNE SEULE instance `autocompletion()`
  // (singleton côté CodeMirror) portant les DEUX sources — `{{occurrences}}`
  // (lib/occurrenceAutocomplete.ts) et [[wikilinks]] (lib/
  // wikilinkAutocomplete.ts) : déclencheurs disjoints, la 1re source qui
  // retourne non-null gagne.
  // Environnement du menu slash : recréé seulement si le callback change
  // (NotesScreen le garde stable avec useCallback).
  const slashSource = useMemo(
    () => slashCompletionSource((): SlashMenuEnv => ({ onAppCommand: onSlashAppCommand })),
    [onSlashAppCommand],
  );

  const completionExtension = useMemo(
    () => [
      autocompletion({
        addToOptions: slashAddToOptions,
        override: [
          // Commandes slash : « / » en début de ligne ou après un espace
          // (lib/editor/slashCommands.ts) — déclencheur disjoint de `[[`/`{{`.
          slashSource,
          occurrenceCompletionSource({
            getKnownWords: () => occurrenceWords ?? [],
            onCreateWord: async (word) => {
              await onCreateOccurrence?.(word);
            },
          }),
          wikilinkCompletionSource(() => noteNames ?? []),
        ],
      }),
      // Fermer soi-même {{mot}} crée l'occurrence (lib/editor/occurrenceAutocomplete.ts).
      occurrenceAutoCreate({
        getKnownWords: () => occurrenceWords ?? [],
        onCreateWord: async (word) => {
          await onCreateOccurrence?.(word);
        },
      }),
    ],
    [slashSource, occurrenceWords, onCreateOccurrence, noteNames],
  );

  // `Prec.highest` : garantit que ces raccourcis gagnent sur les bindings
  // par défaut de `basicSetup` (ex. historyKeymap) plutôt que de dépendre de
  // l'ordre d'enregistrement des extensions, qui n'est pas garanti stable.
  // La transaction dispatchée est strictement identique à celle
  // d'applyFormatting (NotesScreen.tsx) — même geste, juste déclenché au
  // clavier plutôt qu'au clic.
  const shortcutsExtension = useMemo(() => {
    if (!shortcuts || shortcuts.length === 0) return null;
    return Prec.highest(
      keymap.of(
        shortcuts.map(({ key, run }) => ({
          key,
          run: (view: EditorView) => {
            const sel = view.state.selection.main;
            const result = run(view.state.doc.toString(), { start: sel.from, end: sel.to });
            view.dispatch({
              changes: { from: 0, to: view.state.doc.length, insert: result.text },
              selection: { anchor: result.selection.start, head: result.selection.end },
            });
            return true;
          },
        })),
      ),
    );
  }, [shortcuts]);

  // Recherche/remplacement DANS la note (Ctrl/Cmd+F) — panneau natif
  // CodeMirror (@codemirror/search) : champ de recherche + remplacer,
  // navigation Occurrence suivant/précédent, surlignage des correspondances
  // dans le texte. `top: true` : le panneau s'ouvre au-dessus du contenu
  // (façon éditeur de texte classique) plutôt qu'en bas, où la barre de
  // formatage risque de le chevaucher. `searchKeymap` fournit Mod-f/F3/
  // Mod-g/Échap — aucun conflit avec les raccourcis maison (Mod-b/i/e/k,
  // Mod-1-6, Mod-Shift-7/8/9, Mod-Shift-T, voir lib/notesToolbarActions.ts),
  // et ces derniers gagnent de toute façon via Prec.highest ci-dessus.
  const searchExtensions = useMemo(() => [searchExtension({ top: true }), keymap.of(searchKeymap)], []);

  // #tags portant un supertag : couleur discrète (lib/editor/
  // supertagHighlight.ts). Clé = noms + couleurs : pas recréée à la frappe.
  const { file: supertagsFile } = useSupertags();
  const supertagKey = supertagsFile.supertags.map((t) => `${t.name.toLowerCase()}=${t.color ?? ''}`).join('|');
  const supertagExtension = useMemo(
    () =>
      createSupertagHighlight(
        supertagKey ? supertagKey.split('|').map((s) => ({ name: s.slice(0, s.lastIndexOf('=')), color: s.slice(s.lastIndexOf('=') + 1) || undefined })) : [],
        theme.accent,
      ),
    [supertagKey, theme.accent],
  );

  const extensions = useMemo(() => {
    const base = [markdown(), EditorView.lineWrapping, enableOsEmojiInsertion, completionExtension, ...searchExtensions];
    const paste = attachmentPasteIfSupported();
    if (paste) base.push(paste);
    if (occurrencePreviewExt) base.push(occurrencePreviewExt);
    const withShortcuts = shortcutsExtension ? [...base, shortcutsExtension] : base;
    // Mode Source : Tab / Entrée dans le texte brut d'un tableau (en
    // Intermédiaire, le même keymap vient de createLivePreviewExtension).
    const withLive = livePreview ? [...withShortcuts, liveExtension] : [...withShortcuts, tableKeymap()];
    // Titres SANS soulignement (voir lib/codemirrorHighlight.ts) — un
    // seul style, pas un override en cascade (l'union des classes
    // laissait le soulignement dépendre de l'ordre des feuilles CSS).
    return [...withLive, ...editorHighlightExtensions, supertagExtension];
  }, [livePreview, liveExtension, completionExtension, shortcutsExtension, searchExtensions, occurrencePreviewExt, supertagExtension]);

  return (
    <View style={[styles.container, { backgroundColor: theme.editorBackground ?? theme.background }]}>
      <CodeMirror
        value={seedValue}
        height="100%"
        // `style` n'est PAS dans la liste des props reconnues par
        // @uiw/react-codemirror (voir son `esm/index.js`, `_excluded`) —
        // il atterrit donc tel quel sur le <div className="cm-theme-none">
        // que le composant rend lui-même pour englober l'éditeur. Ce div
        // n'a autrement AUCUNE hauteur explicite (le prop `height="100%"`
        // ci-dessus ne s'applique qu'à `.cm-editor`/`.cm-scroller`, PAS à
        // ce wrapper, via `theme/dimensionTheme.js`) : par défaut, un item
        // flexible sans hauteur explicite grandit pour englober tout son
        // contenu (`min-height:auto`) plutôt que de respecter la place
        // disponible dans le `View` (`styles.container`, `flex:1`,
        // pourtant bien borné) qui l'entoure — exactement le classique
        // "flexbug" des hauteurs en % dans une chaîne flexbox :
        // `.cm-scroller` grandit alors à la hauteur du CONTENU entier de
        // la note au lieu de rester borné, et l'éditeur semble "figé"
        // (aucun scroll nulle part). `flex:1` + `minHeight:0` ici donnent
        // une hauteur DÉFINIE à ce wrapper, ce qui permet à `height:100%`
        // de `.cm-editor` de se résoudre normalement et à `.cm-scroller`
        // (overflow-y:auto déjà géré en interne par CodeMirror) de
        // redevenir réellement scrollable.
        // `flexDirection:'column'` est IMPÉRATIF ici : par défaut, un
        // `display:'flex'` brut (ce div n'est pas un `View` React Native,
        // ses props ne passent donc PAS par les défauts habituels de RN)
        // vaut `flex-direction:row` — l'unique enfant (`.cm-editor`) se
        // dimensionnerait à la largeur de SON CONTENU sur l'axe principal
        // (horizontal) au lieu de s'étirer sur toute la largeur disponible
        // (« le fichier ne s'affiche qu'à la moitié de la page »).
        style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
        theme="none"
        extensions={[editorTheme, ...extensions]}
        basicSetup={{
          lineNumbers: false,
          foldGutter: false,
          highlightActiveLine: false,
          autocompletion: false,
          closeBrackets,
          // Évite de monter le CSS de defaultHighlightStyle (titres
          // soulignés) : la coloration vient de editorHighlightExtensions.
          syntaxHighlighting: false,
        }}
        onChange={handleChange}
        onCreateEditor={(view) => {
          viewRef.current = view;
          syncFromParent(view, valueRef.current);
        }}
        ref={(ref) => {
          if (ref) onReady?.(ref);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
