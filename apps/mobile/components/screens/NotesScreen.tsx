import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ensureVaultTreeReady, loadVaultTree, useVaultTreeEntry } from '../../lib/notes/useVaultTree';
import { explorerEmptyState, vaultTreeStore } from '../../lib/notes/vaultTreeStore';
import {
  AppState,
  GestureResponderEvent,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  Modal,
} from 'react-native';

import { EditorView, type ReactCodeMirrorRef } from '@uiw/react-codemirror';

import { rewriteFrontmatterPreserving } from '../../lib/properties/frontmatterReorder';
import {
  ensureTimestamps,
  joinFrontmatter,
  parseFrontmatter,
  replaceFrontmatterData,
  splitFrontmatter,
  type FrontmatterData,
} from '../../lib/properties/frontmatter';
import { applyFormulas, formulaContext, readFormulas } from '../../lib/properties/formulas/dynamicProperties';
import { vaultFormulasFor } from '../../lib/properties/formulas/vaultFormulaCache';
import { applyAutoVaultFormulas, applyAutoVaultFormulasToContent } from '../../lib/properties/formulas/vaultFormulas';
import { applyPathChange, isPathAffected, mergeRestoredOpenTabs, tabScrollOffset, visibleOpenTabs } from '../../lib/notes/openTabs';
import { aiLockMenuItem, normalizeLockedPaths } from '../../lib/ai/aiLock';
import { normalizeAiGateway } from '../../lib/ai/aiPolicy';
import { runAiTurn } from '../../lib/ai/aiChat';
import { resolveAiHttp } from '../../lib/ai/aiClient';
import { assistantSubject, normalizeAiChat } from '../../lib/ai/aiSettings';
import { resolveActiveAiChat } from '../../lib/ai/aiGeminiProfile';
import { loadGeminiProfile } from '../../lib/ai/aiGeminiStorage';
import {
  canRequestAiAnalysis,
  AI_ANALYZE_PROMPT,
  aiAnalysisToasts,
  parseAiAnalysis,
  queueAiSuggestion,
} from '../../lib/ai/aiSuggestions';
import { setAiOpenNote } from '../../lib/ai/aiCurrentNote';
import { createRendererAiVault } from '../../lib/ai/aiVault';
import { convertNoteFormat, formatConversionBetween, willConvertFormat } from '../../lib/notes/renameTarget';
import { linkRewriteKind, renamedPath, rewriteCanvasLinks, rewriteNoteLinks } from '../../lib/notes/linkRewrite';
import { notify, setToastActionHandler } from '../../lib/notify/notify';
import { linksUpdatedMessage } from '../../lib/notify/notifyCore';
import { noteTitlePlacement } from '../../lib/notes/noteTitle';
import { EditorNoteTitle, type EditorNoteTitleHandle } from '../editors/EditorNoteTitle';
import { isPathChanging } from '../../lib/notes/saveGuard';
import type { FormattingResult, Selection } from '../../lib/editor/mdxFormatting';
import { NOTES_TOOLBAR_ACTIONS, type ToolbarAction } from '../../lib/editor/notesToolbarActions';
import { toolbarRoute, type EditorCommand } from '../../lib/editor/editorCommands';
import { openSlashMenu } from '../../lib/editor/slashMenu';
import { buildNotesToolbarItems } from '../../lib/editor/toolbarItems';
import { resolveNewNoteParent, wikilinkCreationTarget } from '../../lib/notes/newNotePath';
import { openSearchResult } from '../../lib/notes/searchResults';
import { useResizablePanel } from '../../lib/ui/useResizablePanel';
import { CaretRevealContext, keyboardBottomPadding, revealScrollOffset } from '../../lib/ui/caretReveal';
import { useKeyboardFrame } from '../../lib/ui/useKeyboardHeight';
import { BACK_PRIORITY, popNoteHistory, pushNoteHistory } from '../../lib/ui/backStack';
import { useBackHandler } from '../../lib/ui/useBackHandler';
import {
  collapsedPathsForExpandMode,
  resolveExplorerCollapsedPaths,
} from '../../lib/notes/explorerCollapsed';
import { createWikilinkResolver, resolveWikilink } from '../../lib/notes/wikilinkResolution';
import {
  findNodeByPath,
  flattenNotes,
  flattenVisibleNotes,
  getAncestorRelPaths,
  getChildrenAt,
  getParentRelPath,
} from '../../lib/notes/vaultTree';
import {
  AUTO_EXPAND_DELAY_MS,
  buildNodeMap,
  computeAutoScrollDelta,
  isSameDragInsertion,
  applyOptimisticMove,
  applyOptimisticRename,
  applyOptimisticReorder,
  resolveDragInsertion,
  type DragInsertion,
} from '../../lib/explorer/dragDrop';
import {
  awaitWithTimeout,
  canWriteOwnedSave,
  remapActiveNoteBuffer,
} from '../../lib/notes/activeNoteBuffer';
import { createSequentialTaskQueue, runInBoundedBatches } from '../../lib/explorer/linkRewriteQueue';
import {
  canHandleExplorerClipboardShortcut,
  createCutClipboard,
  evaluatePaste,
  formatPasteMenuLabel,
  isEditableTarget,
  pruneClipboardAfterDelete,
  pruneClipboardAgainstTree,
  type ExplorerClipboard,
} from '../../lib/explorer/clipboard';
import { formatDragPreviewTarget } from '../../lib/explorer/dragPreview';
import { createExplorerDragPreview } from '../vault/explorerDragPreview';
import { countCharacters, countWords } from '../../lib/editor/wordCount';
import { useSyncStatus } from '../../lib/sync/SyncStatusContext';
import { markStartup } from '../../lib/startup/startupTrace';
import { useVaults } from '../../lib/sync/VaultsContext';
import { editorCanvasColor, type Theme } from '../../theme';
import type { AppearanceTokens } from '../../lib/theme/appearance';
import { usePreferences } from '../../preferences/PreferencesContext';
import type { NotesActions } from '../AppShell';
import { CanvasEditor } from '../editors/CanvasEditor';
import { ModelViewer } from '../models/ModelViewer';
import { CodeEditor } from '../editors/CodeEditor';
import { ChartEditor } from '../editors/ChartEditor';
import { EditorToolbar } from '../editors/EditorToolbar';
import { EditPathDialog } from '../dialogs/EditPathDialog';
import { ActionMenu } from '../dialogs/ActionMenu';
import { ExplorerCreateMenu } from '../vault/ExplorerCreateMenu';
import { CODE_LANGUAGE_CHOICES, type ExplorerCreateActionId, type MenuAnchor } from '../../lib/explorer/createMenu';
import { ExcalidrawEditor } from '../editors/ExcalidrawEditor';
import { MdxEditor } from '../editors/MdxEditor';
import { MdxEditorWeb } from '../editors/MdxEditorWeb';
import { MoveDialog } from '../dialogs/MoveDialog';
import { NoteRenderer } from '../vault/NoteRenderer';
import { NoteMentionsPanel } from '../mentions/NoteMentionsPanel';
import { OccurrencesPanel } from '../OccurrencesPanel';
import { resolveOccurrencePreviewSettings } from '../../lib/editor/occurrencePreview';
import { PropertiesBlock } from '../properties/PropertiesBlock';
import { PropertiesPanel } from '../properties/PropertiesPanel';
import { ResizeHandle } from '../ResizeHandle';
import { ExplorerPager, type ExplorerPagerHandle } from '../explorer/ExplorerPager';
import { PagerGestureContext } from '../explorer/pagerGesture';
import { chordOf, matchesShortcut, toCodeMirrorKey, editorActionId } from '../../lib/shortcuts/shortcutRegistry';
import { ExplorerToggleButton } from '../explorer/ExplorerToggleButton';
import { RightSidebar, type SidebarTab } from '../vault/RightSidebar';
import { AiAmpouleButton } from '../vault/AiAmpouleButton';
import { AiPanel } from '../vault/AiPanel';
import { OutlinePanel } from '../vault/OutlinePanel';
import { LocalGraphPanel } from '../vault/LocalGraphPanel';
import { SupertagsPanel } from '../supertags/SupertagsPanel';
import { withFocus } from '../../lib/graph/graphSettings';
import { ExplorerSearch } from '../vault/ExplorerSearch';
import { formatMarkdown, normalizeFormattingSettings } from '../../lib/editor/formatter';
import { minimalChange } from '../../lib/editor/docSync';
import {
  insertableTemplates,
  listTemplateNotes,
  normalizeTemplateRules,
  renderTemplate,
  templateForNewFile,
} from '../../lib/notes/templates';
import { attachmentEmbed } from '../../lib/notes/embedResolution';
import { createTypingCommitter, type TypingCommitter } from '../../lib/editor/typingCommit';
import { noteOwnEdit } from '../../lib/sync/ownWrites';
import { VaultTreeView } from '../vault/VaultTreeView';
import { NoteIconByKind } from '../vault/FileIcons';
import { FolderPreview } from '../vault/FolderPreview';
import { errorMessage } from '../../lib/errorMessage';
import { backlinkCountFor, NOTE_TAGS_SEPARATOR, useNoteTagsKey, vaultLinkIndex } from '../../lib/linkIndex';
import { useSupertags } from '../../lib/supertags';
import { supertagGuide } from '../../lib/supertags/guide';
import { refreshRendus } from '../../lib/smartBlocks/rendu';
import '../../lib/supertags/requete';
import { NoteTasksButton } from '../vault/NoteTasksButton';

// Trois modes d'affichage d'une note — "Source" (CodeMirror nu, texte brut,
// façon éditeur de code), "Intermédiaire" (même éditeur CodeMirror + le
// `ViewPlugin` de lib/mdxLivePreview.ts : VRAI Live Preview inline façon
// Obsidian — gras/italique/titres stylés et marqueurs masqués, liens/tags/
// occurrences/embeds en pastilles cliquables, tout révélé en brut quand le
// curseur est dedans), "Aperçu" (rendu Markdown complet en lecture seule,
// NoteRenderer). Les deux premiers modes sont le MÊME composant
// (MdxEditor.tsx) avec `livePreview` activé ou non — pas deux widgets
// séparés à synchroniser.
type ViewMode = 'source' | 'split' | 'reading';

// ✒️ 123ECRITURE — components/screens/NotesScreen.tsx — l'écran Notes : explorateur du coffre + édition de note
//////////////////////////////////////////////////////////////////////////////
//
// Écran central de l'app : à gauche l'explorateur de l'arborescence du
// coffre actif (VaultTreeView, dossiers repliables, favoris, vue Tags,
// multi-sélection, glisser-déposer), à droite la zone d'édition — MDX en
// trois modes (Source, Intermédiaire avec Live Preview façon Obsidian,
// Aperçu en lecture seule), plus canvas/graphique/excalidraw/code. Les
// modes markdown partagent le MÊME éditeur CodeMirror (MdxEditor.tsx,
// `livePreview` activé ou non) ; sur natif, Source/Intermédiaire passent
// par le même éditeur web embarqué dans une WebView (MdxEditorWeb.tsx) et
// l'Aperçu par NoteRenderer. S'ajoutent les onglets persistés par coffre,
// la barre d'outils personnalisable, le panneau latéral
// (propriétés/plan/occurrences), la recherche globale et les boîtes de
// dialogue renommer/déplacer/chemin.
//
// Invariants du fichier :
//   • Le contenu affiché vit dans le state `content`, miroité dans
//     `contentRef` ; les callbacks qui écrivent lisent la ref — jamais une
//     closure d'un rendu antérieur, jamais de deps qui gonflent à chaque
//     frappe.
//   • Toute écriture passe par l'autosave débouncée (scheduleSave) ou par
//     flushSave ; la note quittée est flushée AVANT d'en ouvrir une autre —
//     aucune frappe perdue, aucune écriture dans le mauvais fichier.
//   • La matérialisation des dates (created/modified) est markdown-only et
//     son texte n'est JAMAIS réinjecté dans l'éditeur : le disque et
//     l'éditeur restent deux vues distinctes du même contenu.
//   • Les états persistés par coffre (onglets, dossiers repliés, dernier
//     fichier ouvert) vivent dans .123ecriture/state.json côté main
//     process ; ici on ne garde que des chemins, re-résolus dans l'arbre
//     au rendu — un chemin obsolète disparaît, jamais de ligne fantôme.
//   • Les actions structurantes (suppression, renommage, déplacement,
//     modification de chemin) passent par runSyncExclusive : la synchro
//     passe APRÈS l'action, jamais pendant.
//   • Tout accès DOM (clic droit délégué, glisser-déposer, scrollIntoView,
//     attribut draggable) est desktop/web uniquement — garde
//     `Platform.OS !== 'web'` systématique.
//
// SOMMAIRE :
//   1. Modes d'affichage, types et état du composant
//   2. Chargement de l'arborescence et résolutions dérivées
//   3. Ouverture, création, onglets et démarrage du coffre
//   4. Renommage, déplacement, chemin et suppression
//   5. Menus, tri, modèles et glisser-déposer
//   6. Sauvegarde, formatage, liens et pièces jointes
//   7. Favoris, multi-sélection et vue Tags
//   8. Rendu (JSX), helpers natifs et feuille de styles
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Modes d'affichage, types et état du composant //////////////////
const AUTOSAVE_DELAY_MS = 600;

// Formatage fr-FR des compteurs (1 234 mots) — une seule instance pour tout
// le module, le format ne dépend pas du rendu.
const countFormatter = new Intl.NumberFormat('fr-FR');
const formatCount = (value: number) => countFormatter.format(value);

type Status = 'idle' | 'saving' | 'saved' | 'error';

// Les règles de cascade d'un changement de chemin (un renommage/déplacement
// de DOSSIER affecte tout ce qu'il contient) vivent dans lib/openTabs.ts
// (isPathAffected, applyPathChange) — partagées et testées.

type Props = {
  // Demande d'ouverture d'une note depuis un AUTRE écran (Calendrier,
  // Canvas — voir App.tsx) : relPath à ouvrir dès que possible.
  // `onOpenedPendingNote` prévient le parent une fois fait, pour qu'il
  // remette ce champ à null (sinon rebasculer sur l'onglet Notes sans
  // passer par un autre écran redéclencherait l'ouverture en boucle).
  pendingOpenRelPath?: string | null;
  onOpenedPendingNote?: () => void;
  // [[Lien]] demandé par un autre écran (pièce d'un plan de la Cartographie) :
  // résolu, ou créé, comme un clic de lien dans l'éditeur (handleOpenWikilink).
  pendingOpenWikilink?: string | null;
  onOpenedPendingWikilink?: () => void;
  // Dossier à révéler dans l'explorateur, demandé par un AUTRE écran (clic sur
  // un chemin de la démarche de l’Assistant, page Assistant) — même mécanique que
  // `pendingOpenRelPath`. `onOpenedPendingFolder` remet le champ à null.
  pendingOpenFolderRelPath?: string | null;
  onOpenedPendingFolder?: () => void;
  // Ouvrir un résultat de recherche globale "tâche"/"évènement" (voir
  // SearchDialog ci-dessous) bascule sur un AUTRE écran — cet écran ne sait
  // ouvrir que des notes, donc il remonte la demande à App.tsx via ces deux
  // callbacks (même généralisation que `onRequestOpenNote` de
  // CalendarScreen.tsx, voir lib/searchResults.ts `openSearchResult`).
  onRequestOpenTask?: (taskListId: string, taskId: string) => void;
  onRequestOpenCalendarDate?: (date: string) => void;
  // « Graphe complet » du graphe local (barre latérale droite) : bascule sur
  // la vue graphique ; le focus sur la note est déjà enregistré (réglages du
  // graphe), App.tsx n'a plus qu'à changer d'écran.
  onRequestOpenGraph?: () => void;
  // Ouvre la Frise, filtrée sur un supertag (bouton ⏳ de l'onglet Supertags).
  onRequestOpenTimeline?: (supertagId?: string) => void;
  // Enregistre "Nouvelle note"/"Nouveau dossier" auprès de App.tsx pour que
  // CommandPalette.tsx (Ctrl/Cmd+K, monté dans AppShell.tsx — donc HORS de
  // cet écran) puisse les déclencher quand Notes est l'écran actif. Solution
  // la plus simple qui reste correcte : un registre à UNE entrée (pas un
  // registre générique par écran), puisque seul Notes expose ce genre
  // d'action pour l'instant.
  onRegisterActions?: (actions: NotesActions) => void;
};

// Construit les items de la barre d'outils depuis les GROUPES (Paramètres →
// Éditeur) : groupe dépliant = un bouton qui déploie son menu au clic/tap
// (voir EditorToolbar) ; groupe ouvert = bloc de boutons, séparateur entre
// groupes seulement. Annuler/Rétablir (commands CodeMirror natives) et Pièce
// jointe (importAttachment + insertion au curseur) sont des ids de la
// config branchés sur leurs handlers réels. Fonction HORS composant : elle
// ne touche aucun ref — l'EditorView et l'insertion arrivent en paramètres
// (l'accès à viewRef.current pendant le rendu est interdit par
// react-hooks/refs, et la règle ne voit ici que des closures d'évènements
// passées en props).

// Thème du panneau explorateur, MÉMOÏSÉ par thème (VaultTreeView compare
// `theme` par référence — un nouvel objet à chaque rendu re-rendrait tout
// l'arbre à chaque frappe).
const explorerThemeCache = new WeakMap<object, Theme & AppearanceTokens>();
function explorerThemeOf(theme: Theme & AppearanceTokens): Theme & AppearanceTokens {
  const ex = theme.explorer;
  if (!ex) return theme;
  let cached = explorerThemeCache.get(theme);
  if (!cached) {
    cached = { ...theme, surface: ex.background, text: ex.text, textMuted: ex.textMuted };
    explorerThemeCache.set(theme, cached);
  }
  return cached;
}

// Noms des propriétés de type « Chemin » (schéma global) : leurs valeurs
// suivent un renommage comme les liens. Sans schéma lisible : aucune.
async function loadPathPropertyNames(): Promise<string[]> {
  try {
    const definitions = (await window.properties?.list()) ?? [];
    return definitions.filter((def) => def.type === 'path').map((def) => def.name);
  } catch (error) {
    console.warn('[vault] schéma des propriétés illisible :', error);
    return [];
  }
}

const LINK_INDEX_EDIT_DELAY_MS = 1500;

export function NotesScreen({
  pendingOpenRelPath,
  pendingOpenWikilink,
  onOpenedPendingWikilink,
  pendingOpenFolderRelPath,
  onOpenedPendingFolder,
  onOpenedPendingNote,
  onRequestOpenTask,
  onRequestOpenCalendarDate,
  onRequestOpenGraph,
  onRequestOpenTimeline,
  onRegisterActions,
}: Props = {}) {
  const {
    preferences,
    preferencesLoaded,
    vaultPreferencesLoaded,
    theme,
    setFileSortMode,
    setExplorerCollapsedRelPaths,
    toggleFavorite,
    remapFavoritesAfterRename,
    toggleAiLock,
    remapAiLocksAfterPathChange,
    updateGraphSettings,
  } = usePreferences();
  const aiLockedPaths = useMemo(() => normalizeLockedPaths(preferences.aiLockedPaths), [preferences.aiLockedPaths]);
  // Fond de la note (titre, propriétés, corps, marges) — distinct du
  // fond de l'app (explorateur, barres). Blanc en clair, sombre en sombre.
  const editorCanvas = editorCanvasColor(theme);
  const vault = typeof window !== 'undefined' ? window.vault : undefined;
  // Gel des cycles de synchronisation pendant les actions structurantes
  // (suppression, renommage, déplacement) : un cycle partant au milieu
  // d'une action crée l'effet « il ne se passe rien » — la synchro passe
  // APRÈS l'action, jamais pendant.
  const syncStatus = useSyncStatus();
  const contextMenuBridge = typeof window !== 'undefined' ? window.contextMenu : undefined;
  // Menu contextuel unifié : pont Electron desktop (`contextMenuBridge.show`,
  // menu natif du clic droit) OU carte tactile `ActionMenu` sur natif —
  // mêmes items, mêmes handlers, un seul point de branchement (presentMenu).
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [createMenuAnchor, setCreateMenuAnchor] = useState<MenuAnchor | null>(null);
  const createButtonRef = useRef<View | null>(null);
  const [nativeMenu, setNativeMenu] = useState<{ title?: string; items: { id: string; label: string }[] } | null>(null);
  const nativeMenuResolver = useRef<((choice: string | null) => void) | null>(null);
  const presentMenu = useCallback(
    (title: string | undefined, items: { id: string; label: string }[]): Promise<string | null> => {
      if (Platform.OS === 'web') {
        return contextMenuBridge ? contextMenuBridge.show(items) : Promise.resolve(null);
      }
      return new Promise((resolve) => {
        nativeMenuResolver.current = resolve;
        setNativeMenu({ title, items });
      });
    },
    [contextMenuBridge],
  );
  const closeNativeMenu = useCallback((choice: string | null) => {
    setNativeMenu(null);
    nativeMenuResolver.current?.(choice);
    nativeMenuResolver.current = null;
  }, []);
  const { vaults, switchVault, activeVaultPath: vaultPath } = useVaults();

  // L'arbre vit dans le magasin PARTAGÉ de l'app (lib/notes/vaultTreeStore.ts),
  // pas dans un état local : cet écran est démonté à chaque changement de
  // section, et un remontage repartait d'une liste vide + un scan complet du
  // disque (message « Aucune note » le temps du scan). Ici le remontage
  // relit simplement l'arbre déjà en mémoire (ou le snapshot de la dernière
  // session) : affichage immédiat, réconciliation en arrière-plan.
  const treeEntry = useVaultTreeEntry(vaultPath);
  const tree = treeEntry.tree;
  // Quoi afficher quand la liste est vide : « Chargement… » tant que le coffre
  // n'a pas été lu pour de bon, le message « Aucune note » SEULEMENT pour un
  // coffre réellement vide après lecture (voir explorerEmptyState).
  const emptyState = explorerEmptyState(treeEntry);
  const setTree = useCallback(
    (next: VaultTreeNode[]) => {
      if (vaultPath) vaultTreeStore.setTree(vaultPath, next);
    },
    [vaultPath],
  );
  // Miroir de l'arbre pour les effets qui doivent le lire SANS se
  // redéclencher à chaque rafraîchissement (voir l'effet du mode
  // d'ouverture des dossiers, plus bas — re-replier ce que l'utilisatrice
  // a ouvert depuis serait une régression).
  const treeRef = useRef<VaultTreeNode[]>(tree);
  useEffect(() => {
    treeRef.current = tree;
  }, [tree]);
  const [activeNote, setActiveNote] = useState<VaultEntry | null>(null);
  // Note active, contenu courant et propriétaire du contenu tenus à jour
  // ENSEMBLE de façon synchrone (voir lib/notes/activeNoteBuffer.ts) : évite
  // tout décalage entre contentRef (immédiat) et activeNoteRef (autrefois
  // mis à jour en useEffect après rendu), cause du mélange de contenu lors
  // d'un renommage suivi d'un clic rapide sur une autre note.
  const activeNoteRef = useRef<VaultEntry | null>(null);
  const contentOwnerRef = useRef<string | null>(null);
  const openNoteSeqRef = useRef(0);
  // APERÇU DE DOSSIER : quand un dossier est cliqué dans l'explorateur, son
  // chemin est mémorisé ici et la zone éditeur affiche FolderPreview au
  // lieu de l'éditeur de note. null = pas d'aperçu (une note est ouverte,
  // ou rien).
  const [previewFolderRelPath, setPreviewFolderRelPath] = useState<string | null>(null);
  // Historique des fichiers ouverts — bouton retour Android = fichier
  // précédent (lib/ui/backStack.ts). navigatingBack : l'ouverture en cours
  // vient du retour et ne doit pas ré-empiler la note quittée.
  const [noteHistory, setNoteHistory] = useState<string[]>([]);
  const navigatingBackRef = useRef(false);
  const [content, setContentState] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  // Contenu courant tenu à jour dans une ref : lue par la sauvegarde,
  // flushSave/openNote (sans les recréer à chaque frappe) et par les
  // éditeurs de propriétés. TOUJOURS à jour, même quand l'état React
  // `content` attend sa publication (frappe desktop, voir typingCommit).
  const contentRef = useRef('');
  // Desktop : publication de la frappe regroupée (lib/editor/typingCommit.ts)
  // — la frappe ne re-rend plus tout l'écran à chaque lettre. Créé à la
  // première frappe (jamais pendant le rendu).
  const typingCommitRef = useRef<TypingCommitter | null>(null);
  useEffect(() => () => typingCommitRef.current?.cancel(), []);
  // Ouverture atomique d'une note : activeNoteRef, contentRef et
  // contentOwnerRef basculent dans le même tour synchrone.
  const setActiveNoteAndContent = useCallback((note: VaultEntry, text: string) => {
    typingCommitRef.current?.cancel();
    activeNoteRef.current = note;
    contentRef.current = text;
    contentOwnerRef.current = note.relPath;
    setActiveNote(note);
    setContentState(text);
  }, []);
  // Fermeture atomique de l'éditeur (changement de coffre, suppression,
  // fermeture du dernier onglet…).
  const clearActiveNoteAndContent = useCallback(() => {
    typingCommitRef.current?.cancel();
    activeNoteRef.current = null;
    contentRef.current = '';
    contentOwnerRef.current = null;
    setActiveNote(null);
    setContentState('');
  }, []);
  // Suivi atomique d'un renommage ou déplacement sur la note active (ou un
  // dossier parent qui la contient) : met à jour activeNoteRef, contentOwnerRef
  // et synchronise immédiatement l'état React `content` (utile si l'éditeur
  // est remonté via sa clé `relPath`).
  const remapActiveNoteAtomic = useCallback(
    (oldRelPath: string, newRelPath: string, newName?: string) => {
      const current = {
        note: activeNoteRef.current,
        content: contentRef.current,
        ownerPath: contentOwnerRef.current,
      };
      const { buffer, changed, closed } = remapActiveNoteBuffer(current, oldRelPath, newRelPath, newName);
      if (!changed) return;
      typingCommitRef.current?.cancel();
      activeNoteRef.current = buffer.note;
      contentRef.current = buffer.content;
      contentOwnerRef.current = buffer.ownerPath;
      setActiveNote(buffer.note);
      setContentState(buffer.content);
      if (closed) setStatus('idle');
    },
    [],
  );
  // Écriture du tampon en mémoire conditionnée au propriétaire : ignore toute
  // mise à jour asynchrone tardive visant une note déjà quittée.
  const setOwnedContent = useCallback((targetPath: string, text: string): boolean => {
    if (activeNoteRef.current?.relPath !== targetPath || contentOwnerRef.current !== targetPath) {
      return false;
    }
    typingCommitRef.current?.cancel();
    contentRef.current = text;
    setContentState(text);
    return true;
  }, []);
  // Remplacement du contenu de la note active (propriétés, formatage, pièce
  // jointe…) : immédiat, vérifie que le tampon appartient bien à la note active.
  const setContent = useCallback((text: string) => {
    const active = activeNoteRef.current;
    if (!active || contentOwnerRef.current !== active.relPath) return;
    typingCommitRef.current?.cancel();
    contentRef.current = text;
    setContentState(text);
  }, []);
  // Index des liens internes (lib/linkIndex) : la note ouverte est
  // réanalysée depuis l'éditeur (pas de relecture du disque) après une
  // pause de frappe — rien n'est republié si ses liens/tags n'ont pas bougé.
  useEffect(() => {
    if (!activeNote) return;
    const relPath = activeNote.relPath;
    const timer = setTimeout(() => {
      if (activeNoteRef.current?.relPath === relPath && contentOwnerRef.current === relPath) {
        vaultLinkIndex.updateFromContent(relPath, contentRef.current);
      }
    }, LINK_INDEX_EDIT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [activeNote, content]);
  // Frappe dans l'éditeur : ref immédiate ; état React publié après une
  // courte pause sur desktop/web, tout de suite sur Android (éditeur en
  // WebView, fil séparé : le re-rendu n'y freine pas la frappe).
  const typeContent = useCallback((text: string) => {
    const active = activeNoteRef.current;
    if (!active || contentOwnerRef.current !== active.relPath) return;
    const ownerAtEdit = active.relPath;
    contentRef.current = text;
    if (Platform.OS !== 'web') {
      typingCommitRef.current?.cancel();
      setContentState(text);
      return;
    }
    if (!typingCommitRef.current) {
      typingCommitRef.current = createTypingCommitter({
        delayMs: 250,
        maxWaitMs: 1000,
        commit: () => {
          if (activeNoteRef.current?.relPath === contentOwnerRef.current) {
            setContentState(contentRef.current);
          }
        },
      });
    }
    if (contentOwnerRef.current === ownerAtEdit) {
      typingCommitRef.current.schedule();
    }
  }, []);
  const getContent = useCallback(() => contentRef.current, []);
  const [viewMode, setViewMode] = useState<ViewMode>(preferences.editorDefaultMode);
  // Sur natif, l'éditeur CodeMirror est du pur DOM (crash au montage) :
  // Source et Intermédiaire passent par le MÊME éditeur web que le desktop
  // dans une WebView (MdxEditorWeb — sans aperçu vivant en Source),
  // l'Aperçu reste le NoteRenderer natif.
  const isNativeNotes = Platform.OS !== 'web';
  // Barre d'outils native : envoie les commandes à l'éditeur WebView
  // (MdxEditorWeb, commandRef) — sur natif, viewRef reste null.
  const nativeEditorCommandRef = useRef<((cmd: EditorCommand) => void) | null>(null);
  const effectiveViewMode: ViewMode = viewMode;
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [wikilinkNotice, setWikilinkNotice] = useState<string | null>(null);
  // Repli des dossiers de l'explorateur — persisté PAR COFFRE dans
  // .123ecriture/preferences.json (synchronisé) et, en repli, dans
  // .123ecriture/state.json (voir lib/notes/explorerCollapsed.ts) pour
  // retrouver l'arborescence telle qu'elle a été laissée, y compris après
  // une mise à jour. Chargé après la première lecture de l'arbre ; les
  // chemins obsolètes (dossier renommé/supprimé depuis) sont ignorés.
  // L'état INITIAL dépend de la préférence `explorerExpandMode` (Paramètres
  // → Gestion des fichiers) — 'last' (défaut, replis persistés), 'all'
  // (tout déplié), 'none' (tout replié).
  // Dépliage de l'explorateur : repart de la dernière vue de ce coffre
  // (magasin partagé) au lieu de « tout déplié » — sinon, à chaque retour sur
  // Notes, tout l'arbre apparaissait déplié le temps de relire les
  // préférences, puis se repliait (régression visible de #287).
  const seededCollapsed = treeEntry.collapsed;
  const seededCollapsedMode = treeEntry.collapsedMode;
  const [collapsedPaths, setCollapsedPaths] = useState<Set<string>>(() => new Set(seededCollapsed ?? []));
  // Le coffre actif n'est connu qu'APRÈS le premier rendu (VaultsContext le
  // charge de façon asynchrone) : le dépliage du coffre est donc réglé
  // PENDANT le rendu qui voit changer le coffre (motif React « ajuster
  // l'état au rendu »), pas dans un effet — un effet laisserait peindre une
  // image « tout déplié » avant de replier.
  const [collapsedVaultKey, setCollapsedVaultKey] = useState(vaultPath);
  if (collapsedVaultKey !== vaultPath) {
    setCollapsedVaultKey(vaultPath);
    setCollapsedPaths(new Set(seededCollapsed ?? []));
  }
  // Mode d'ouverture déjà appliqué par la vue réutilisée (voir l'effet du
  // changement de mode) : le premier passage ne la recalcule pas.
  const seededModeRef = useRef<string | null>(seededCollapsed ? seededCollapsedMode : null);
  // La vue de dépliage n'est publiée dans le magasin qu'une fois la
  // résolution initiale du coffre terminée (sinon le « new Set() » de
  // réinitialisation écraserait la dernière vue connue).
  const collapsedPublishRef = useRef(Boolean(seededCollapsed));
  // Dossiers REPLIÉS À LA MAIN depuis le montage : seules ces bascules sont
  // fusionnées avec les replis persistés à la fin du chargement. Une vue
  // reprise de la dernière session (seed) n'est pas fusionnée : les
  // préférences font foi (sinon un repli défait depuis un autre appareil
  // resterait replié ici).
  const userCollapsedRef = useRef(new Set<string>());
  // Miroir du mode dans une ref : l'effet de chargement de l'arbre (deps
  // [vault, vaultPath]) le lit sans s'abonner à la préférence — la
  // réaction aux changements à chaud vit dans l'effet dédié plus bas.
  const expandModeRef = useRef<ExplorerExpandMode>(preferences.explorerExpandMode);
  // Miroir des préférences (dont les replis déjà migrés vers
  // preferences.json) : l'effet de chargement de l'arbre ne s'abonne pas
  // à l'objet `preferences`, il lit cette ref au moment de la résolution.
  const preferencesRef = useRef(preferences);
  // Onglets de notes ouverts — liste de relPaths, l'ordre du tableau
  // EST l'ordre des onglets, persisté PAR COFFRE dans .123ecriture/state.json
  // (voir vault:get/set-open-tabs) pour retrouver les onglets au
  // redémarrage/changement de coffre. Les métadonnées (nom/icône) sont
  // re-résolues dans l'arbre au rendu (`openTabs`, plus bas) : ici on ne
  // garde que les chemins, source de vérité de la persistance.
  const [openTabRelPaths, setOpenTabRelPaths] = useState<string[]>([]);
  const [renamingRelPath, setRenamingRelPath] = useState<string | null>(null);
  const [renamingValue, setRenamingValue] = useState('');
  const [movingNode, setMovingNode] = useState<VaultTreeNode | null>(null);
  const [editingPathNode, setEditingPathNode] = useState<VaultTreeNode | null>(null);
  const [editPathError, setEditPathError] = useState<string | null>(null);
  // Multi-sélection (voir `handleRowPress` plus bas) — `lastClickedRelPath`
  // sert d'ancre pour Shift+clic (étendre depuis LE DERNIER élément cliqué,
  // pas depuis le début de la sélection). `bulkMoveOpen` réutilise
  // MoveDialog en mode multi (voir `multiCount`) plutôt que de dupliquer une
  // boîte de dialogue de choix de dossier.
  const [selectedRelPaths, setSelectedRelPaths] = useState<Set<string>>(new Set());
  const [cutClipboardState, setCutClipboardState] = useState<{ vaultPath: string | null; clipboard: ExplorerClipboard } | null>(null);
  const cutClipboardRef = useRef<ExplorerClipboard | null>(null);
  const themeRef = useRef(theme);
  const [lastClickedRelPath, setLastClickedRelPath] = useState<string | null>(null);
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  // Bascule Fichiers/Tags de l'explorateur (voir toggleExplorerViewMode) — état
  // purement local (pas de préférence à persister, contrairement au mode de
  // tri), la liste de tags n'est chargée qu'À LA DEMANDE, au moment où on
  // bascule dessus.
  const [explorerViewMode, setExplorerViewMode] = useState<'files' | 'tags'>('files');
  const [tagGroups, setTagGroups] = useState<TagGroup[]>([]);
  const [tagsLoading, setTagsLoading] = useState(false);
  const [expandedTags, setExpandedTags] = useState<Set<string>>(new Set());
  // Barre latérale droite (Propriétés/Occurrences, voir RightSidebar.tsx) —
  // repliée par défaut, un seul état partagé pour tous les types de fichier
  // (markdown/canvas/chart) plutôt qu'un état par kind, puisqu'elle vit à
  // côté du contenu quel qu'il soit.
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('properties');
  const [aiSheetOpen, setAiSheetOpen] = useState(false);
  // Redimensionnement/repli au curseur des 2 barres latérales internes à
  // cet écran (voir lib/useResizablePanel.ts, components/ResizeHandle.tsx —
  // la 3e, la nav générale, est gérée par AppShell.tsx). Le panneau droit
  // n'a volontairement PAS son propre `collapsed` persisté : sa visibilité
  // reste entièrement pilotée par `sidebarOpen` ci-dessus (déjà exposé par
  // le bouton ◀/▶ de l'en-tête) — `onCollapseIntent` fait juste converger
  // le glisser-jusqu'à-zéro vers ce même bouton plutôt que d'introduire une
  // deuxième notion de "fermé" qui pourrait diverger.
  // Plafond de largeur de l'explorateur : la largeur persistée (jusqu'à
  // 480, pensée pour desktop) est plafonnée à 60 % de la fenêtre —
  // l'éditeur garde toujours ~40 %, le titre reste lisible sur téléphone.
  const { width: windowWidth } = useWindowDimensions();
  const explorerPanel = useResizablePanel('explorer', { min: 180, max: 480, edge: 1 });
  // Largeur RÉELLE de l'explorateur (la même que le style du panneau plus
  // bas) — pilote l'entassement des icônes de l'en-tête.
  // Mobile (natif) : l'explorateur occupe tout l'écran (pager, voir plus bas).
  const explorerWidth = Platform.OS !== 'web' ? windowWidth : Math.min(explorerPanel.width, windowWidth * 0.6);
  // Sous ~280 dp, la rangée de 5 icônes (créer, recherche, tri, actualiser,
  // tags) ne tient pas à 34 dp fixes (sur un téléphone l'explorateur fait
  // ~162 dp) : elles se partagent la largeur (searchButtonFlex).
  const explorerHeaderStacked = explorerWidth < 280;
  // MOBILE (natif) : l'explorateur n'a plus de largeur réglable — il prend
  // tout l'écran dans un pager horizontal (ExplorerPager) et l'éditeur est la
  // page suivante. « Masquer » = aller à l'éditeur. Desktop/web : repli
  // classique via useResizablePanel (inchangé).
  const isNativeLayout = Platform.OS !== 'web';
  const pagerRef = useRef<ExplorerPagerHandle>(null);
  const [pagerPage, setPagerPage] = useState<0 | 1>(0);
  const explorerHidden = isNativeLayout ? pagerPage === 1 : explorerPanel.collapsed;
  const hideExplorer = useCallback(() => {
    if (isNativeLayout) pagerRef.current?.showEditor();
    else if (!explorerPanel.collapsed) explorerPanel.toggleCollapsed();
  }, [isNativeLayout, explorerPanel]);
  const showExplorer = useCallback(() => {
    if (isNativeLayout) pagerRef.current?.showExplorer();
    else if (explorerPanel.collapsed) explorerPanel.toggleCollapsed();
  }, [isNativeLayout, explorerPanel]);
  // Ouvrir une note depuis l'explorateur (arbre, favoris, tags) fait
  // défiler jusqu'à l'éditeur sur mobile. No-op sur desktop.
  const revealEditor = useCallback(() => {
    if (isNativeLayout) pagerRef.current?.showEditor();
  }, [isNativeLayout]);
  const rightPanelWidth = useResizablePanel('rightPanel', {
    min: 220,
    max: 480,
    edge: -1,
    onCollapseIntent: () => setSidebarOpen(false),
  });
  // Recherche globale : champ inline en tête de l'explorateur
  // (ExplorerSearch.tsx), indépendante de `activeNote`, contrairement à
  // sidebarOpen/sidebarTab qui n'ont de sens qu'avec une note ouverte.
  const [searchOpen, setSearchOpen] = useState(false);
  const pendingRevealRef = useRef<{ relPath: string; offset: number } | null>(null);
  // Dictionnaire personnel des {{occurrences}} — chargé une fois ici (pas
  // dans OccurrencesPanel/NoteRenderer/MdxEditor séparément) puisque les
  // TROIS en ont besoin : NoteRenderer pour savoir quelles {{...}} styler
  // en pastille, MdxEditor pour l'autocomplétion `{{`, OccurrencesPanel
  // pour la gestion elle-même. `refreshOccurrences` est repassé à
  // OccurrencesPanel pour qu'il puisse déclencher un nouveau chargement
  // après une création/un renommage/une suppression (pas de `onChanged`
  // poussé par le main process pour ce module, comme calendar.js — voir
  // occurrences.js — plus simple de re-tirer la liste après chaque
  // mutation locale).
  const occurrencesBridge = typeof window !== 'undefined' ? window.occurrences : undefined;
  const [occurrenceEntries, setOccurrenceEntries] = useState<OccurrenceEntry[]>([]);
  const [focusedOccurrenceWord, setFocusedOccurrenceWord] = useState<string | null>(null);
  // État de glisser-pour-réordonner/déplacer, pour l'affichage
  // (VaultTreeView) — voir aussi draggingRelPathRef ci-dessous, qui porte
  // la même info pour la LOGIQUE (évite une closure périmée dans les
  // écouteurs DOM délégués). `dragOverInsertion` : sur quelle ligne
  // afficher l'indice de dépôt — 'above'/'below' = trait d'insertion entre
  // deux frères (réordonner), 'inside' = ligne entière teintée (dossier
  // ciblé, déplacer dedans).
  const [draggingRelPath, setDraggingRelPath] = useState<string | null>(null);
  const [dragOverInsertion, setDragOverInsertion] = useState<DragInsertion | null>(null);
  const draggingRelPathRef = useRef<string | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Renommage / déplacement en cours (lib/notes/saveGuard.ts) : aucune
  // sauvegarde ne doit écrire sur ces chemins — sinon l'ancien fichier
  // était RECRÉÉ après le déplacement (conversion .md → .mdx : les deux
  // fichiers). saveInFlight : écriture de sauvegarde en cours, attendue
  // avant de déplacer le fichier.
  const changingPathsRef = useRef<Set<string>>(new Set());
  const saveInFlightRef = useRef<Promise<void> | null>(null);
  // (activeNoteRef & contentOwnerRef : déclarées avec l'état `activeNote` plus haut, mises à jour de façon synchrone.)
  // Contenu courant tenu à jour dans une ref (plutôt qu'ajouté aux deps de
  // flushSave/openNote) : sinon elles changeraient d'identité à chaque
  // frappe, ce qui réenregistrerait l'écouteur clavier global à chaque
  // frappe pour rien (voir l'effet Ctrl/Cmd+S/K/N plus bas). Déclaré ici
  // (avant openNote qui le lit) : react-hooks/immutability exige que la
  // mutation de la ref précède sa capture par un hook.
  // (contentRef : déclarée avec l'état `content`, plus haut.)

  // Bulles de sauvegarde (lib/notify) : succès DISCRET — au plus une toutes
  // les 60 s, désactivable (Paramètres → Notifications) — ; échec toujours
  // signalé, et plus longtemps.
  const notifySaveSuccess = preferences.notifySaveSuccess;
  useEffect(() => {
    if (status === 'saved' && notifySaveSuccess) {
      notify({ type: 'success', message: 'Note enregistrée', key: 'save', duration: 1800, throttleMs: 60_000 });
    } else if (status === 'error') {
      const name = activeNoteRef.current?.name;
      notify({ type: 'error', key: 'save-error', message: name ? `Échec de la sauvegarde de « ${name} »` : 'Échec de la sauvegarde' });
    }
  }, [status, notifySaveSuccess]);

  // Matérialise les dates système `created`/`modified` DANS le frontmatter à
  // chaque sauvegarde — les lignes « Créé/Modifié » des vues sont de vraies
  // clés, cohérentes entre les modes source/intermédiaire/aperçu.
  // `created` n'est écrit qu'une fois
  // (date de création du fichier, jamais une valeur existante écrasée) ;
  // `modified` est actualisé à chaque enregistrement. Le texte retourné est
  // aussi réinjecté dans `content` par les appelants (les clés ajoutées
  // doivent être visibles à l'écran, pas seulement sur disque). Sans pont
  // getTimestamps (adaptateur natif Android) : pas de matérialisation.
  // Déclaré ICI (avant openNote qui l'appelle au flush de changement de
  // note) : react-hooks exige que le hook précède sa capture.
  // Frontmatter de chaque note tel que l'ÉDITEUR l'avait à l'ouverture
  // puis à chaque sauvegarde (par chemin) : permet à ensureTimestamps de
  // savoir si l'utilisatrice vient de modifier À LA MAIN sa propre clé de
  // date (`Modifié`...) — sa valeur est alors respectée au lieu d'être
  // remplacée par l'heure de la sauvegarde (bug v0.5.6, voir
  // lib/properties/systemDates.ts).
  const savedFrontmatterRef = useRef(new Map<string, FrontmatterData>());
  const materializeTimestamps = useCallback(
    // kind passé par chaque appelant (kind de la note SAUVEGARDÉE, qui peut
    // différer de la note active pendant un flush) : la matérialisation est
    // MARKDOWN-ONLY — sur un fichier code, elle insèrerait un frontmatter
    // YAML inventé dans un .py (fichier corrompu).
    async (relPath: string, text: string, kind?: VaultEntryKind): Promise<string> => {
      if (kind && kind !== 'markdown') return text;
      try {
        const { data, body } = parseFrontmatter(text);
        // Propriétés dynamiques (`_formules`, déclencheur « sauvegarde ») :
        // recalculées AVANT les dates système ; une clé pilotée par une
        // formule n'est jamais touchée par ensureTimestamps (skipKeys).
        // Elles tournent aussi sans pont getTimestamps (Android natif) —
        // dates du fichier alors approchées par l'heure courante.
        const formulaNames = Object.keys(readFormulas(data));
        // Fonctions de propriété du COFFRE en mise à jour auto (properties.json,
        // lib/properties/formulas/vaultFormulas.ts) : seulement les clés déjà
        // présentes, la formule de la note restant prioritaire.
        const vaultFormulas = await vaultFormulasFor(vaultPath);
        const hasVaultAuto = [...vaultFormulas].some(([name, f]) => f.auto && name in data);
        if (!vault?.getTimestamps && formulaNames.length === 0 && !hasVaultAuto) return text;
        const timestamps = vault?.getTimestamps ? await vault.getTimestamps(relPath).catch(() => null) : null;
        const nowMs = Date.now();
        let next = data;
        if (formulaNames.length > 0) {
          const ctx = { ...formulaContext(relPath, body, { createdAt: timestamps?.createdAt, modifiedAt: nowMs }, nowMs), backlinks: backlinkCountFor(relPath) };
          next = applyFormulas(data, ctx, ['sauvegarde']).data;
        }
        if (hasVaultAuto) {
          const ctx = { ...formulaContext(relPath, body, { createdAt: timestamps?.createdAt, modifiedAt: nowMs }, nowMs), backlinks: backlinkCountFor(relPath) };
          const applied = applyAutoVaultFormulas(next, vaultFormulas, ctx);
          next = applied.data;
          formulaNames.push(...applied.driven);
        }
        if (vault?.getTimestamps) {
          next = ensureTimestamps(next, timestamps?.createdAt ?? nowMs, nowMs, {
            previous: savedFrontmatterRef.current.get(relPath) ?? null,
            skipKeys: new Set(formulaNames),
          });
        }
        savedFrontmatterRef.current.set(relPath, data);
        // Seul le bloc est réécrit (BOM, CRLF et corps conservés).
        // Valeurs scalaires modifiées (dates système) : remplacées DANS le
        // texte d'origine — commentaires, guillemets, ordre… conservés
        // (sinon re-sérialisation classique).
        const serialized = rewriteFrontmatterPreserving(text, next);
        return serialized === text ? text : serialized;
      } catch (error) {
        console.error('[properties] échec de la matérialisation des dates :', error);
        return text;
      }
    },
    [vault, vaultPath],
  );
  // Onglets — même rôle que contentRef : lire la liste COURANTE depuis
  // openNote/closeTab/cycleOpenTabs (closures d'un rendu potentiellement
  // antérieur) sans les ajouter à leurs deps (elles se recréeraient à
  // chaque ouverture/fermeture d'onglet pour rien). Déclaré AVANT
  // applyOpenTabs qui le mute : react-hooks/immutability exige que la
  // mutation de la ref précède sa capture par un hook.
  const openTabRelPathsRef = useRef<string[]>([]);
  useEffect(() => {
    openTabRelPathsRef.current = openTabRelPaths;
  }, [openTabRelPaths]);
  // Seule voie d'écriture des onglets : met la ref en accord IMMÉDIATEMENT
  // (les callbacks qui lisent la ref ne doivent jamais voir une valeur
  // périmée), puis le state, puis la persistance disque (best-effort,
  // comme toggleCollapse plus bas).
  const applyOpenTabs = useCallback(
    (next: string[]) => {
      openTabRelPathsRef.current = next;
      setOpenTabRelPaths(next);
      void vault?.setOpenTabs(next).catch((error) => {
        console.error('[vault] échec de la persistance des onglets :', error);
      });
    },
    [vault],
  );
  // Renommage/déplacement/suppression (le leur OU celui d'un dossier qui
  // les contient) appliqué aux onglets — voir applyPathChange (lib/
  // openTabs.ts) pour les règles exactes. Appelé par submitRename/
  // performMove/submitEditPath/handleDeleteNode/submitBulkMove/
  // handleBulkDelete, en parallèle de la même logique sur activeNote.
  const updateOpenTabsAfterPathChange = useCallback(
    (oldRelPath: string, newRelPath?: string | null) => {
      const next = applyPathChange(openTabRelPathsRef.current, oldRelPath, newRelPath ?? null);
      if (next !== openTabRelPathsRef.current) applyOpenTabs(next);
      // Historique du bouton retour (#246) : mêmes règles que les onglets.
      setNoteHistory((history) => applyPathChange(history, oldRelPath, newRelPath ?? null));
      // Verrouillage IA : le verrou suit l'élément renommé/déplacé (et
      // tout ce qu'il contient). Suppression : le verrou reste (corbeille,
      // restauration possible au même chemin).
      if (newRelPath) void remapAiLocksAfterPathChange(oldRelPath, newRelPath);
      // Listes de tâches associées : l'association suit la note (ou le
      // dossier) renommé/déplacé. Suppression : l'association reste, orpheline.
      // Aucune écriture s'il n'y a aucune association concernée.
      if (newRelPath) {
        void window.taskLists?.remapNotePath(oldRelPath, newRelPath)?.catch((error: unknown) => {
          console.error('[tasks] suivi du renommage des notes associées :', error);
        });
      }
    },
    [applyOpenTabs, remapAiLocksAfterPathChange],
  );
  const listAreaRef = useRef<View>(null);
  const explorerScrollRef = useRef<ScrollView>(null);
  // "Fichier ouvert par défaut" (voir l'effet dédié plus bas) : ne doit
  // s'exécuter qu'UNE fois par coffre activé, pas à chaque re-render — une
  // ref plutôt qu'un state, puisque ce n'est qu'un verrou interne, pas
  // quelque chose que l'UI doit refléter.
  const defaultOpenAttemptedForVaultRef = useRef<string | null>(null);

  // Référence vers l'EditorView CodeMirror actif (voir MdxEditor.tsx,
  // prop `onReady`) — permet de dispatcher des transactions (barre
  // d'outils, pièce jointe) directement dessus. Contrairement à l'ancien
  // `TextInput`, CodeMirror gère nativement la sélection courante dans son
  // propre état (`view.state.selection`) : plus besoin de la dupliquer dans
  // un ref/state React ni de la "forcer" après coup.
  const viewRef = useRef<EditorView | null>(null);

  // Titre toujours éditable (EditorNoteTitle) : focus depuis le menu ⋯
  // « Renommer » de l'éditeur quand l'explorateur est masqué.
  const editorTitleRef = useRef<EditorNoteTitleHandle | null>(null);
  // Tab dans le titre → focus vers le corps de la note (CodeMirror desktop
  // via viewRef, éditeur WebView natif via la commande `focus`).
  const focusNoteBody = useCallback(() => {
    // viewRef n'est pas remis à null quand l'éditeur est démonté (mode
    // Aperçu) : on ignore une vue détachée du document.
    const view = viewRef.current;
    if (view && view.dom.isConnected) {
      view.focus();
      return;
    }
    nativeEditorCommandRef.current?.({ kind: 'focus' });
  }, []);


  // Raccourcis clavier de mise en forme (voir MdxEditor.tsx, prop
  // `shortcuts`) — dérivés de TOUTES les actions connues, pas seulement
  // `toolbarActions` (visibles) : masquer un bouton dans Paramètres est une
  // préférence d'affichage, pas une désactivation de la fonctionnalité —
  // le raccourci clavier continue de fonctionner même bouton masqué.
  const noteShortcuts = useMemo(
    () =>
      NOTES_TOOLBAR_ACTIONS.filter((action): action is ToolbarAction & { shortcut: string } =>
        Boolean(action.shortcut),
      ).map((action) => ({
        key: toCodeMirrorKey(chordOf(editorActionId(action.id), preferences.shortcutOverrides)),
        run: action.run,
      })),
    [preferences.shortcutOverrides],
  );

//////// 2. Chargement de l'arborescence et résolutions dérivées ///////////

  // Relit le coffre et publie l'arbre partagé (le résultat est attendu à
  // jour : une relecture déjà en cours est suivie d'une seconde).
  const refreshTree = useCallback(async () => {
    if (!vault || !vaultPath) return;
    await loadVaultTree(vaultPath);
  }, [vault, vaultPath]);

  // Relecture quand la fenêtre reprend le focus (desktop) / quand le
  // parcours natif se termine (Android) / quand la synchro a rapatrié des
  // fichiers : tout cela vit désormais dans VaultTreeLoader.tsx (monté au
  // niveau de l'app), pour que l'arbre reste à jour même hors de cet écran.

  useEffect(() => {
    preferencesRef.current = preferences;
  }, [preferences]);

  useEffect(() => {
    if (!vault || !vaultPath) return;
    // Changement de coffre : vide l'éditeur ET les onglets de session
    // AVANT toute restauration. Sans ça, la note (le contenu) du coffre
    // PRÉCÉDENT restait affichée sous le coffre actif — une frappe
    // enregistrait alors l'ancien contenu dans le NOUVEAU coffre (même
    // relPath, autre dossier). Écrasement LOCAL uniquement (pas
    // applyOpenTabs, qui persisterait) : l'écriture asynchrone de « [] »
    // pourrait arriver APRÈS le get-open-tabs de la restauration et
    // renvoyer une liste vide à celle-ci. Reset en réaction à un changement
    // d'état EXTERNE (coffre actif) — même exception documentée que le
    // reset de la multi-sélection plus bas.
     
    openTabRelPathsRef.current = [];
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpenTabRelPaths([]);
    // Les replis de l'ancien coffre ne doivent pas se mêler aux nouveaux
    // (la fusion "prev" plus bas ne garde que les bascules faites pendant
    // CE chargement).
     
    // Coffre déjà vu : on repart de SA dernière vue de dépliage (jamais de
    // « tout déplié » même un instant).
    // (Le dépliage du coffre est déjà réglé au rendu, voir collapsedVaultKey.)
    const seededFromMemory = vaultTreeStore.getEntry(vaultPath).collapsed !== null;
    collapsedPublishRef.current = seededFromMemory;
    userCollapsedRef.current = new Set();
     
    clearActiveNoteAndContent();
    setStatus('idle');
    let cancelled = false;
    void (async () => {
      let freshTree: VaultTreeNode[] = [];
      try {
        // Arbre FIABLE (jamais le snapshot) : déjà chargé en mémoire → aucun
        // scan du disque (c'est le cas à chaque retour sur Notes) ; sinon on
        // attend le chargement en cours. L'affichage, lui, n'attend rien :
        // il montre déjà l'arbre en mémoire ou le snapshot.
        freshTree = await ensureVaultTreeReady(vaultPath);
        if (cancelled) return;
      } catch (error) {
        console.error('[vault] échec du chargement de l’arborescence :', error);
      }
      if (cancelled) return;
      // État d'ouverture des dossiers — APRES l'arbre pour ne pas
      // s'afficher avant qu'il existe. Trois modes (préférence
      // `explorerExpandMode`, Paramètres → Gestion des fichiers) :
      // - 'all' : arbre entièrement déplié (aucun repli) ;
      // - 'none' : arbre entièrement replié (tous les dossiers), SAUF les
      //   ancêtres de la note déjà active — même protection que 'last',
      //   sans quoi un fichier ouvert par défaut démarrerait masqué ;
      // - 'last' (défaut) : replis persistés PAR COFFRE dans
      //   preferences.json, avec migration depuis state.json (voir
      //   lib/notes/explorerCollapsed.ts). Les dossiers ancêtres de la
      //   note active restent dépliés, sans quoi un chargement qui résout
      //   après une ouverture de note refermerait le dossier qu'on vient
      //   d'ouvrir. L'effet est annulé si le coffre change pendant l'attente
      //   — une lecture trop tôt (coffre pas encore prêt) renvoyait [] et
      //   réinitialisait l'arbre après une mise à jour.
      try {
        const mode = expandModeRef.current;
        const activeRelPath = activeNoteRef.current?.relPath ?? null;
        if (mode === 'all' || mode === 'none') {
          setCollapsedPaths(collapsedPathsForExpandMode(mode, freshTree, [], activeRelPath));
        } else {
          const legacy = vault.getCollapsedPaths ? await vault.getCollapsedPaths() : [];
          if (cancelled) return;
          const resolved = resolveExplorerCollapsedPaths(preferencesRef.current.explorerCollapsedRelPaths, legacy);
          setCollapsedPaths((prev) =>
            collapsedPathsForExpandMode(
              'last',
              freshTree,
              resolved.paths,
              activeRelPath,
              seededFromMemory ? userCollapsedRef.current : prev,
            ),
          );
        }
      } catch (error) {
        console.error('[vault] échec du chargement des dossiers repliés :', error);
      }
      if (cancelled) return;
      // Dépliage résolu : il peut désormais être mémorisé pour le prochain
      // retour sur cet écran.
      collapsedPublishRef.current = true;
      // Onglets persistés du coffre — APRES l'arbre (il faut le fraîchir
      // pour écarter les chemins périmés) et APRES les dossiers repliés
      // (l'effet de révélation de la note active, qui déplie ses
      // ancêtres, attend une liste de replis cohérente). Fusion avec les
      // onglets ouverts ENTRE-TEMPS : l'ouverture par défaut/le
      // pendingOpen ont pu ajouter un onglet pendant ce chargement
      // asynchrone — mergeRestoredOpenTabs le conserve au lieu de laisser
      // la restauration l'écraser.
      try {
        const restored = vault.getOpenTabs ? await vault.getOpenTabs() : [];
        const valid = restored.filter((relPath) => {
          const found = findNodeByPath(freshTree, relPath);
          return found !== null && found.type === 'note';
        });
        applyOpenTabs(mergeRestoredOpenTabs(valid, openTabRelPathsRef.current));
      } catch (error) {
        console.error('[vault] échec du chargement des onglets :', error);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Se redéclenche quand `vault` ou `vaultPath` changent (chargement
    // initial, changement de coffre actif via VaultsContext) pour
    // recharger l'arborescence ET restaurer l'état d'UI du coffre.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault, vaultPath]);

  // Mémorise la vue de dépliage dans le magasin partagé (relue au prochain
  // montage de cet écran) — seulement une fois la résolution initiale faite.
  useEffect(() => {
    if (!vaultPath || !collapsedPublishRef.current) return;
    vaultTreeStore.setCollapsed(vaultPath, collapsedPaths, preferences.explorerExpandMode);
  }, [vaultPath, collapsedPaths, preferences.explorerExpandMode]);

  // Changement à chaud du mode d'ouverture des dossiers (Paramètres →
  // Gestion des fichiers) — applique le nouvel état à l'arbre AFFICHÉ
  // sans attendre un changement de coffre. `tree` n'est PAS une dépendance
  // (lecture via treeRef) : un simple rafraîchissement de l'arbre ne doit
  // pas re-replier ce qui a été ouvert depuis.
  const explorerExpandMode = preferences.explorerExpandMode;
  useEffect(() => {
    expandModeRef.current = explorerExpandMode;
    // Sans coffre prêt, getCollapsedPaths() renvoyait [] et réinitialisait
    // l'arbre (course typique au premier lancement après une mise à jour).
    if (!vaultPath) return;
    let cancelled = false;
    void (async () => {
      // Un tick hors du passage synchrone de l'effet : les mises à jour
      // d'état ne doivent pas arriver en rafale pendant le rendu en cours
      // (règle react-hooks set-state-in-effect).
      await Promise.resolve();
      if (cancelled) return;
      // Retour sur l'écran avec la vue de dépliage de la dernière session et
      // le MÊME mode : rien à recalculer (sinon « tous fermés » replierait à
      // nouveau ce qui a été ouvert à la main avant de changer de section).
      // Seul le premier passage est concerné : un vrai changement de mode ou
      // de préférences relit tout comme avant.
      if (seededModeRef.current !== null) {
        const seededMode = seededModeRef.current;
        seededModeRef.current = null;
        if (seededMode === explorerExpandMode) return;
      }
      if (explorerExpandMode === 'all' || explorerExpandMode === 'none') {
        setCollapsedPaths(
          collapsedPathsForExpandMode(
            explorerExpandMode,
            treeRef.current,
            [],
            activeNoteRef.current?.relPath ?? null,
          ),
        );
        return;
      }
      // 'last' : relit l'état persisté du coffre actif (preferences.json,
      // sinon state.json). On attend aussi que les préférences du coffre
      // aient été lues/migrées, pour ne pas appliquer une liste vide au
      // moment où le pont n'a pas encore de chemin de coffre.
      if (!vaultPreferencesLoaded) return;
      try {
        const legacy = vault?.getCollapsedPaths ? await vault.getCollapsedPaths() : [];
        if (cancelled) return;
        const resolved = resolveExplorerCollapsedPaths(preferencesRef.current.explorerCollapsedRelPaths, legacy);
        setCollapsedPaths(
          collapsedPathsForExpandMode(
            'last',
            treeRef.current,
            resolved.paths,
            activeNoteRef.current?.relPath ?? null,
          ),
        );
      } catch (error) {
        console.error('[vault] échec de la relecture des dossiers repliés :', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [explorerExpandMode, vault, vaultPath, vaultPreferencesLoaded]);

  // (Ctrl/Cmd+K — palette de commandes/recherche globale — vit dans
  // AppShell.tsx, un seul écouteur pour toute l'app : cet écran n'en a
  // pas de propre. La loupe 🔍 de listHeaderActions reste le clic dédié
  // aux filtres par propriété.)

  // Mentions non liées (lib/mentions) : lecture à jour d'une note (celle de
  // l'ÉDITEUR pour la note ouverte, pas la version du disque) et réécriture
  // d'une note par « Lier » / « Tout lier ». Même précaution que le
  // renommage (réécriture des liens) : la note ouverte est modifiée dans
  // l'éditeur ET écrite ; les autres sont relues puis écrites SEULEMENT si le
  // texte change. L'index des liens est mis à jour sans relecture.
  const readNoteLive = useCallback(
    async (relPath: string): Promise<string> => {
      if (!vault) throw new Error('coffre indisponible');
      const isOwned = activeNoteRef.current?.relPath === relPath && contentOwnerRef.current === relPath;
      return isOwned ? contentRef.current : vault.readNote(relPath);
    },
    [vault],
  );
  const rewriteNoteForMentions = useCallback(
    async (relPath: string, transform: (source: string) => { content: string; count: number } | null): Promise<number> => {
      if (!vault) throw new Error('coffre indisponible');
      const isOwned = activeNoteRef.current?.relPath === relPath && contentOwnerRef.current === relPath;
      const source = isOwned ? contentRef.current : await vault.readNote(relPath);
      const result = transform(source);
      if (!result || result.count === 0 || result.content === source) return 0;
      setOwnedContent(relPath, result.content);
      await vault.writeNote(relPath, result.content);
      vaultLinkIndex.updateFromContent(relPath, result.content);
      return result.count;
    },
    [setOwnedContent, vault],
  );

  const refreshOccurrences = useCallback(async () => {
    if (!occurrencesBridge) return;
    setOccurrenceEntries(await occurrencesBridge.list());
  }, [occurrencesBridge]);

  useEffect(() => {
    if (!occurrencesBridge || !vaultPath) return;
    void (async () => {
      try {
        await refreshOccurrences();
      } catch (error) {
        console.error('[occurrences] échec du chargement initial :', error);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [occurrencesBridge, vaultPath]);

  // Dictionnaire modifié sur un AUTRE appareil : la synchro entrante
  // rafraîchit l'arborescence — on relit alors le petit occurrences.json
  // (lecture seule, aucune écriture).
  useEffect(() => {
    if (!occurrencesBridge || !vaultPath) return;
    const timer = setTimeout(() => {
      void refreshOccurrences().catch(() => undefined);
    }, 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree]);

  const knownOccurrenceWords = useMemo(
    () => new Set(occurrenceEntries.map((entry) => entry.word.toLowerCase())),
    [occurrenceEntries],
  );
  const occurrenceWordList = useMemo(() => occurrenceEntries.map((entry) => entry.word), [occurrenceEntries]);
  // Aperçu des définitions sous le curseur (lib/editor/occurrencePreview.ts) :
  // délai, survol souris et soulignement réglables (Paramètres → Éditeur).
  const occurrencePreviewSettings = useMemo(
    () => resolveOccurrencePreviewSettings(preferences.occurrencePreview),
    [preferences.occurrencePreview],
  );
  // Noms des notes pour l'autocomplétion `[[` (voir MdxEditor.tsx/
  // lib/wikilinkAutocomplete.ts) — recalculé quand l'arbre change
  // (création/renommage/déplacement), pas à la frappe.
  const noteNameList = useMemo(() => flattenNotes(tree).map((note) => note.name), [tree]);
  // Liens internes non résolus (affichés atténués, façon Obsidian) : MÊME
  // résolveur que le clic (handleOpenWikilink) — voir
  // lib/notes/wikilinkResolution.ts. Recréé quand l'arbre change
  // (création/renommage/suppression/synchro) ou quand la note courante
  // change (liens relatifs, homonymes) : les éditeurs reconstruisent alors
  // leurs pastilles, pas à chaque frappe.
  const notePathList = useMemo(() => flattenNotes(tree).map((note) => note.relPath), [tree]);
  const activeNoteRelPath = activeNote?.relPath ?? null;
  // La page Assistant (section de la barre latérale) ne voit pas cet écran :
  // on lui publie la note ouverte (notes texte uniquement — jamais un
  // canvas/graphique, où « Insérer dans la note » corromprait le fichier).
  const activeNoteName = activeNote?.name ?? null;
  const activeNoteIsText = activeNoteRelPath ? /\.mdx?$/i.test(activeNoteRelPath) : false;
  useEffect(() => {
    setAiOpenNote(activeNoteRelPath && activeNoteName !== null && activeNoteIsText ? { relPath: activeNoteRelPath, name: activeNoteName } : null);
  }, [activeNoteRelPath, activeNoteName, activeNoteIsText]);
  const isWikilinkResolved = useMemo(
    () => createWikilinkResolver(flattenNotes(tree), activeNoteRelPath).isResolved,
    [tree, activeNoteRelPath],
  );

  // Résolution des embeds `![[...]]` en data URL (widget image du Live
  // Preview, voir MdxEditor.tsx/mdxLivePreview.ts) — MÊME bridge que
  // NoteRenderer (readAttachmentDataUrl, qui cherche aussi par nom dans
  // tout le coffre). Cache par coffre dans un ref : le widget est recréé à
  // chaque frappe (chaque buildDecorations), sans cache chaque caractère
  // tapé relirait le fichier image sur le disque. Quand le coffre actif
  // change, le cache repart à zéro (les chemins relatifs changent de sens)
  // — c'est l'invalidation voulue.
  const embedCacheRef = useRef({ vaultPath: null as string | null, map: new Map<string, Promise<string | null>>() });
  const embedUrlResolver = useCallback(
    (target: string): Promise<string | null> => {
      const cache = embedCacheRef.current;
      if (cache.vaultPath !== vaultPath) {
        cache.vaultPath = vaultPath;
        cache.map.clear();
      }
      let pending = cache.map.get(target);
      if (!pending) {
        pending = vault?.readAttachmentDataUrl(target).catch(() => null) ?? Promise.resolve(null);
        cache.map.set(target, pending);
      }
      return pending;
    },
    [vault, vaultPath],
  );

  // Créer un mot à la volée depuis l'autocomplétion `{{` (voir
  // MdxEditor.tsx/lib/occurrenceAutocomplete.ts) — même bridge que
  // OccurrencesPanel, mais déclenché depuis l'éditeur plutôt que le
  // panneau ; on rafraîchit ensuite la liste partagée pour que la pastille
  // apparaisse dès la frappe suivante.
  const handleCreateOccurrence = useCallback(
    async (word: string) => {
      if (!occurrencesBridge) return;
      try {
        await occurrencesBridge.create(word);
        await refreshOccurrences();
      } catch (error) {
        console.error('[occurrences] échec de la création à la volée :', error);
      }
    },
    [occurrencesBridge, refreshOccurrences],
  );

  // Clic sur une pastille {{occurrence}} (NoteRenderer.tsx en lecture,
  // MdxEditor.tsx en Live Preview) — ouvre directement la fiche du mot dans
  // la barre latérale, quitte à la déplier/basculer sur cet onglet si ce
  // n'était pas déjà le cas.
  const handleOpenOccurrence = useCallback((word: string) => {
    setSidebarOpen(true);
    setSidebarTab('occurrences');
    setFocusedOccurrenceWord(word);
  }, []);

  const handleChooseFolder = async () => {
    if (!vault) return;
    try {
      // Ajoute+active le dossier choisi dans le registre multi-coffres (voir
      // apps/desktop/electron/vaults.js) — `vaultPath` ci-dessus se met à
      // jour via VaultsContext une fois l'évènement `vaults:changed` reçu,
      // ce qui redéclenche l'effet ci-dessus.
      await vault.chooseFolder();
    } catch (error) {
      console.error('[vault] échec du choix de dossier :', error);
    }
  };

//////// 3. Ouverture, création, onglets et démarrage du coffre ////////////

  const openFolder = useCallback((node: VaultFolderNode) => {
    setPreviewFolderRelPath(node.relPath);
  }, []);

  const openNote = useCallback(
    async (node: VaultNoteNode) => {
      if (!vault) return;
      const openSeq = ++openNoteSeqRef.current;
      try {
        // Sauvegarde débouncée en attente de la note QUITTÉE : flush AVANT
        // le changement, uniquement si le tampon en mémoire appartient bien à
        // cette note (contentOwnerRef) et qu'elle n'est pas en cours de renommage.
        if (saveTimer.current && activeNoteRef.current && activeNoteRef.current.relPath !== node.relPath) {
          clearTimeout(saveTimer.current);
          saveTimer.current = null;
          const leftNote = activeNoteRef.current;
          const leftContent = contentRef.current;
          if (
            canWriteOwnedSave({
              targetPath: leftNote.relPath,
              activePath: leftNote.relPath,
              ownerPath: contentOwnerRef.current,
              changing: changingPathsRef.current,
            })
          ) {
            void materializeTimestamps(leftNote.relPath, leftContent, leftNote.kind)
              .then((finalText) => {
                if (isPathChanging(leftNote.relPath, changingPathsRef.current)) return;
                noteOwnEdit(leftNote.relPath);
                return vault.writeNote(leftNote.relPath, finalText);
              })
              .catch((error) => {
                console.error('[vault] échec de la sauvegarde différée au changement de note :', error);
              });
          }
        }
        const leftRelPath = activeNoteRef.current?.relPath ?? null;
        let text = node.kind === 'model' ? '' : await vault.readNote(node.relPath);
        // Propriétés dynamiques « à l'ouverture » : recalculées et écrites
        // seulement si une valeur change (pas d'écriture ni de conflit de
        // synchro inutiles). Échec → la note s'ouvre telle quelle.
        if (node.kind === 'markdown' && text.includes('_formules')) {
          try {
            const { data, body } = parseFrontmatter(text);
            const times = vault.getTimestamps ? await vault.getTimestamps(node.relPath).catch(() => null) : null;
            const result = applyFormulas(data, { ...formulaContext(node.relPath, body, times, Date.now()), backlinks: backlinkCountFor(node.relPath) }, ['ouverture']);
            if (result.changed) {
              const updated = replaceFrontmatterData(text, result.data);
              noteOwnEdit(node.relPath);
              await vault.writeNote(node.relPath, updated);
              text = updated;
            }
          } catch (error) {
            console.error('[properties] échec des formules à l’ouverture :', error);
          }
        }
        // Fonctions de propriété du coffre en mise à jour auto : recalculées
        // à l'ouverture, écrites clé par clé (reste du fichier intact) et
        // seulement si une valeur change. Échec → la note s'ouvre telle quelle.
        if (node.kind === 'markdown') {
          try {
            const vaultFormulas = await vaultFormulasFor(vaultPath);
            const auto = new Map([...vaultFormulas].filter(([name, f]) => f.auto && text.includes(name)));
            if (auto.size > 0) {
              const times = vault.getTimestamps ? await vault.getTimestamps(node.relPath).catch(() => null) : null;
              const result = applyAutoVaultFormulasToContent(text, auto, (body) => ({
                ...formulaContext(node.relPath, body, times, Date.now()),
                backlinks: backlinkCountFor(node.relPath),
              }));
              if (result.changed) {
                noteOwnEdit(node.relPath);
                await vault.writeNote(node.relPath, result.content);
                text = result.content;
              }
            }
          } catch (error) {
            console.error('[properties] échec des fonctions du coffre à l’ouverture :', error);
          }
        }
        // Une autre ouverture (ou un changement de coffre) a eu lieu pendant
        // la lecture disque : abandonner ce résultat périmé pour ne pas
        // écraser la sélection plus récente.
        if (openSeq !== openNoteSeqRef.current) return;
        savedFrontmatterRef.current.set(node.relPath, parseFrontmatter(text).data);
        if (navigatingBackRef.current) navigatingBackRef.current = false;
        else setNoteHistory((history) => pushNoteHistory(history, leftRelPath, node.relPath));
        setPreviewFolderRelPath(null);
        setActiveNoteAndContent(node, text);
        setStatus('idle');
        // Paramètres → Éditeur → "Mode d'édition par défaut" : chaque note
        // rouverte repart de ce mode plutôt que de garder celui de la note
        // précédemment ouverte dans la session.
        setViewMode(preferences.editorDefaultMode);
        // Mémorisé PAR COFFRE (voir vault.ts) pour "Fichier ouvert par
        // défaut" = "Dernier ouvert" — best-effort, une erreur ici ne doit
        // pas empêcher l'ouverture elle-même (déjà réussie à ce stade).
        void vault.setLastOpened(node.relPath).catch((error) => {
          console.error('[vault] échec de la mémorisation du dernier fichier ouvert :', error);
        });
        // Onglets : la note ouverte devient un onglet si elle ne l'était
        // déjà — position STABLE (rouvrir une note déjà ouverte ne la
        // déplace pas en fin de barre, elle ne fait que l'activer).
        const tabs = openTabRelPathsRef.current;
        if (!tabs.includes(node.relPath)) {
          applyOpenTabs([...tabs, node.relPath]);
        }
      } catch (error) {
        navigatingBackRef.current = false;
        console.error('[vault] échec de lecture de la note :', error);
        setStatus('error');
      }
    },
    [vault, vaultPath, setActiveNoteAndContent, preferences.editorDefaultMode, materializeTimestamps, applyOpenTabs],
  );


  // Ferme un onglet (✕ de la barre ou Ctrl+W). S'il était actif : le
  // voisin — MÊME index après retrait, sinon le dernier — devient actif ;
  // la note quittée est flushée par openNote (même chemin que tout
  // changement de note). Sans voisin : flush manuel avant de vider
  // l'éditeur (aucun openNote ne le ferait).
  const closeTab = useCallback(
    (relPath: string) => {
      const tabs = openTabRelPathsRef.current;
      const index = tabs.indexOf(relPath);
      if (index === -1) return;
      const next = tabs.filter((p) => p !== relPath);
      applyOpenTabs(next);
      // Onglet fermé = plus proposé par le bouton retour (#246).
      setNoteHistory((history) => history.filter((p) => p !== relPath));
      if (activeNoteRef.current?.relPath !== relPath) return;

      const nextRelPath = next[Math.min(index, next.length - 1)] ?? null;
      const nextNode = nextRelPath ? findNodeByPath(tree, nextRelPath) : null;
      if (nextNode && nextNode.type === 'note') {
        void openNote(nextNode);
        return;
      }
      // Dernier onglet, ou voisin introuvable entre-temps : flush de la
      // note quittée puis éditeur vide ("Sélectionne ou crée une note").
      if (
        saveTimer.current &&
        activeNoteRef.current?.relPath === relPath &&
        contentOwnerRef.current === relPath &&
        !isPathChanging(relPath, changingPathsRef.current)
      ) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
        const textToFlush = contentRef.current;
        void vault?.writeNote(relPath, textToFlush).catch((error) => {
          console.error('[vault] échec de la sauvegarde différée à la fermeture du dernier onglet :', error);
        });
      }
      clearActiveNoteAndContent();
      setStatus('idle');
    },
    [applyOpenTabs, openNote, clearActiveNoteAndContent, tree, vault],
  );

  // Ctrl+Tab / Ctrl+Shift+Tab : onglet suivant/précédent, en boucle
  // (modulo) comme dans les navigateurs. Une note active sans onglet
  // (transitoire possible pendant un refreshTree) repart de l'extrémité
  // correspondant à la direction plutôt que de ne rien faire.
  const cycleOpenTabs = useCallback(
    (direction: 1 | -1) => {
      const tabs = openTabRelPathsRef.current;
      if (tabs.length < 2) return;
      const currentIndex = tabs.indexOf(activeNoteRef.current?.relPath ?? '');
      const base = currentIndex === -1 ? (direction === 1 ? -1 : tabs.length) : currentIndex;
      const found = findNodeByPath(tree, tabs[(base + direction + tabs.length) % tabs.length]);
      if (found && found.type === 'note') void openNote(found);
    },
    [openNote, tree],
  );

  // Notice wikilink (cible absente + création auto désactivée) — s'efface
  // seule après quelques secondes : une info ponctuelle qui ne disparaît
  // qu'au PROCHAIN clic de lien devient du bruit permanent sous l'éditeur.
  useEffect(() => {
    if (!wikilinkNotice) return;
    const timer = setTimeout(() => setWikilinkNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [wikilinkNotice]);

  // Ouvre une note demandée par un AUTRE écran (voir App.tsx,
  // `pendingOpenRelPath`) — ex. "Ouvrir la note du jour" du Calendrier, une
  // carte-note du Canvas. Relit l'arborescence directement (pas via `tree`
  // en state, qui pourrait être périmé si la note vient d'être créée par
  // l'écran appelant, ex. `vault:ensure-daily-note`) pour retrouver ses
  // vraies métadonnées ; à défaut, ouvre quand même avec un nœud minimal
  // plutôt que d'échouer silencieusement.
  useEffect(() => {
    if (!vault || !vaultPath || !pendingOpenRelPath) return;
    void (async () => {
      try {
        const freshTree = await loadVaultTree(vaultPath);
        const found = findNodeByPath(freshTree, pendingOpenRelPath);
        const noteNode: VaultNoteNode =
          found && found.type === 'note'
            ? found
            : {
                type: 'note',
                relPath: pendingOpenRelPath,
                name: (pendingOpenRelPath.split('/').pop() ?? pendingOpenRelPath).replace(/\.mdx?$/i, ''),
                modifiedAt: Date.now(),
                kind: 'markdown',
              };
        await openNote(noteNode);
      } catch (error) {
        console.error('[vault] échec de l’ouverture demandée :', error);
      } finally {
        onOpenedPendingNote?.();
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault, pendingOpenRelPath]);

  // Révèle un dossier dans l'explorateur : l'explorateur s'affiche, le dossier
  // (et ses parents) sont dépliés et mis en évidence ; son aperçu s'ouvre si
  // aucune note n'est ouverte (comportement du clic sur un dossier). La note
  // en cours d'édition n'est JAMAIS fermée ici (pas de risque pour la saisie).
  const revealFolder = useCallback(
    (relPath: string) => {
      const parts = relPath.split('/').filter(Boolean);
      const chain = parts.map((_, i) => parts.slice(0, i + 1).join('/'));
      setCollapsedPaths((prev) => {
        if (!chain.some((p) => prev.has(p))) return prev;
        const next = new Set(prev);
        chain.forEach((p) => next.delete(p));
        return next;
      });
      setPreviewFolderRelPath(relPath);
      showExplorer();
    },
    [showExplorer],
  );

  useEffect(() => {
    if (!vault || !pendingOpenFolderRelPath) return;
    // Réagit à une demande venue d'un autre écran (comme pendingOpenRelPath).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    revealFolder(pendingOpenFolderRelPath);
    onOpenedPendingFolder?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault, pendingOpenFolderRelPath]);

  // `kind` optionnel (défaut 'markdown') : "Nouveau canvas"/"Nouveau
  // graphique" du menu contextuel passent respectivement 'canvas'/'chart'
  // (voir showContextMenuFor) — même handler, seul le fichier créé change
  // (voir vault:create-note dans apps/desktop/electron/vault.js). Quand
  // AUCUN `parentRelPath` explicite n'est fourni (bouton "+ Nouvelle note",
  // "Nouvelle note"/"Nouveau canvas"/"Nouveau graphique" du menu contextuel
  // général — pas les variantes "...ici", qui passent toujours leur propre
  // dossier), l'emplacement est résolu depuis Paramètres → Gestion des
  // fichiers et des liens → "Emplacement par défaut des nouvelles notes".
  // Paramètres → Templates → « Modèle des nouveaux fichiers » : écrit le
  // modèle (variables {{title}}/{{date}}/{{time}} remplacées, frontmatter
  // du modèle CONSERVÉ — ses propriétés font partie du modèle) dans le
  // fichier tout juste créé, AVANT de l'ouvrir. Sans réglage, modèle
  // disparu, fichier non-Markdown ou créé dans le dossier des modèles :
  // rien (contenu initial habituel). Un échec n'empêche pas la création.
  const applyDefaultTemplate = useCallback(
    async (entry: VaultEntry) => {
      if (!vault) return;
      // Règle de chemin la plus spécifique, sinon template par défaut
      // (lib/notes/templates.ts, templateForNewFile).
      const templateRelPath = templateForNewFile({
        newRelPath: entry.relPath,
        kind: entry.kind,
        rules: normalizeTemplateRules(preferences.templateRules),
        defaultTemplate: preferences.defaultNewNoteTemplate,
        existingNotes: flattenNotes(tree).map((n) => n.relPath),
        templateNotes: listTemplateNotes(tree, preferences.templatesFolder),
      });
      if (!templateRelPath) return;
      try {
        const raw = await vault.readNote(templateRelPath);
        const title = entry.name.replace(/\.(mdx|md)$/i, '');
        await vault.writeNote(entry.relPath, renderTemplate(raw, { title }));
      } catch (error) {
        console.error('[modèles] échec du modèle par défaut :', error);
      }
    },
    [vault, tree, preferences.defaultNewNoteTemplate, preferences.templatesFolder, preferences.templateRules],
  );

  const handleCreateNote = useCallback(
    // `name` : nom EXPLICITE avec extension, utilisé par les fichiers code
    // (`Sans titre.py` — l'extension choisie dans le menu langage) ; les
    // autres kinds gardent « Sans titre » + leur extension fixe.
    async (parentRelPath?: string, kind?: VaultEntryKind, name?: string) => {
      if (!vault) return;
      // Réglage appliqué par la MÊME fonction que la création depuis un
      // [[lien]] (createNoteFromLink) — lib/notes/newNotePath.ts.
      const resolvedParent =
        parentRelPath ??
        resolveNewNoteParent(preferences.newNoteLocation, preferences.newNoteCustomFolder, activeNote?.relPath);
      try {
        const entry = await vault.createNote(name ?? 'Sans titre', resolvedParent, kind);
        await applyDefaultTemplate(entry);
        await refreshTree();
        await openNote({ type: 'note', ...entry });
      } catch (error) {
        console.error('[vault] échec de création de la note :', error);
      }
    },
    [
      vault,
      refreshTree,
      openNote,
      activeNote,
      preferences.newNoteLocation,
      preferences.newNoteCustomFolder,
      applyDefaultTemplate,
    ],
  );

  // Création d'une fiche depuis un [[lien]] vers une cible inexistante
  // (clic dans l'Aperçu, l'Intermédiaire ou la WebView Android — tous
  // passent par handleOpenWikilink ci-dessous). Avant : `createNote(cible)`
  // à la RACINE, réglage « Emplacement par défaut des nouvelles notes »
  // ignoré, et alias/ancre gardés dans le nom. Désormais : nom sans alias,
  // ancre ni extension ; chemin explicite du lien gardé, sinon le dossier
  // du réglage (MÊME fonction que le bouton « + Nouvelle note ») ; le
  // dossier manquant est créé par l'adaptateur. Si une fiche existe déjà à
  // ce chemin exact (casse ignorée), elle est ouverte au lieu d'en créer une
  // « Nom 2 ».
  const createNoteFromLink = useCallback(
    async (target: string) => {
      if (!vault) return;
      const currentRelPath = activeNoteRef.current?.relPath ?? null;
      const defaultParent = resolveNewNoteParent(
        preferences.newNoteLocation,
        preferences.newNoteCustomFolder,
        currentRelPath,
      );
      const destination = wikilinkCreationTarget(target, defaultParent, currentRelPath);
      if (!destination) return;
      const wanted = (
        destination.parentRelPath ? `${destination.parentRelPath}/${destination.name}` : destination.name
      ).toLowerCase();
      const already = flattenNotes(tree).find(
        (note) => note.relPath.toLowerCase().replace(/\.(mdx|md)$/, '') === wanted,
      );
      if (already) {
        await openNote(already);
        return;
      }
      const entry = await vault.createNote(destination.name, destination.parentRelPath, 'markdown');
      await applyDefaultTemplate(entry);
      await refreshTree();
      await openNote({ type: 'note', ...entry });
    },
    [
      vault,
      tree,
      openNote,
      refreshTree,
      preferences.newNoteLocation,
      preferences.newNoteCustomFolder,
      applyDefaultTemplate,
    ],
  );


  // "Fichier ouvert par défaut" (Paramètres → Gestion des fichiers et des
  // liens) : quoi ouvrir au tout premier affichage d'un coffre. Ne
  // s'exécute qu'UNE fois par coffre activé (`defaultOpenAttemptedForVaultRef`)
  // — sans ce verrou, ré-ouvrir la même note via un lien interne ensuite ne
  // redéclencherait rien de particulier, mais l'effet tournerait inutilement
  // à chaque changement de `tree`/préférence si on l'y avait fait dépendre.
  // Relit l'arborescence FRAÎCHE directement (comme l'effet
  // `pendingOpenRelPath` ci-dessus) plutôt que de dépendre du state `tree`,
  // qui pourrait ne pas encore être peuplé à ce stade.
  useEffect(() => {
    if (!vault || !vaultPath) return;
    // Attend le VRAI chargement des préférences avant de lire
    // `defaultOpenMode` — sinon cet effet s'exécutait avec
    // `DEFAULT_PREFERENCES` (mode 'lastOpened' par défaut) avant que
    // `bridge.get()` ait eu le temps de résoudre, posait quand même le
    // verrou ci-dessous, et le VRAI mode configuré (ex. 'specific')
    // n'avait alors plus jamais l'occasion de s'appliquer.
    if (!preferencesLoaded) return;
    if (defaultOpenAttemptedForVaultRef.current === vaultPath) return;
    defaultOpenAttemptedForVaultRef.current = vaultPath;

    void (async () => {
      try {
        if (preferences.defaultOpenMode === 'newNote') {
          await handleCreateNote();
          return;
        }

        const freshTree = await ensureVaultTreeReady(vaultPath);

        const canAutoOpen = (node: VaultNoteNode): boolean => {
          if (Platform.OS === 'android' && typeof node.size === 'number' && node.size > 2_000_000) {
            markStartup('notes:auto-open-skipped', `${node.relPath} (${Math.round(node.size / 1024)} Ko)`);
            return false;
          }
          return true;
        };

        if (preferences.defaultOpenMode === 'specific' && preferences.defaultOpenSpecificPath) {
          const found = findNodeByPath(freshTree, preferences.defaultOpenSpecificPath);
          if (found && found.type === 'note' && canAutoOpen(found)) {
            await openNote(found);
            return;
          }
          // Chemin configuré mais introuvable (renommé/supprimé depuis) —
          // repli silencieux sur "Sélectionne ou crée une note" plutôt
          // qu'une erreur, même esprit que le reste de l'app.
          return;
        }

        // 'lastOpened' (mode par défaut) : la dernière note ouverte DANS CE
        // COFFRE (voir vault.ts, .123ecriture/state.json).
        const lastRelPath = await vault.getLastOpened();
        if (lastRelPath) {
          const found = findNodeByPath(freshTree, lastRelPath);
          if (found && found.type === 'note' && canAutoOpen(found)) await openNote(found);
        }
      } catch (error) {
        console.error('[vault] échec de l’ouverture par défaut :', error);
      }
    })();
  }, [
    vault,
    vaultPath,
    preferencesLoaded,
    preferences.defaultOpenMode,
    preferences.defaultOpenSpecificPath,
    handleCreateNote,
    openNote,
  ]);

  // Quelle que soit la façon dont une note devient active (clic, lien
  // interne, "fichier ouvert par défaut" ci-dessus, Calendrier, Canvas...),
  // l'explorateur doit toujours la révéler : déplier ses dossiers ancêtres
  // s'ils étaient repliés, puis faire défiler jusqu'à sa ligne. `requestAnimationFrame`
  // laisse React peindre le déploiement AVANT de chercher la ligne dans le
  // DOM — sinon `querySelector` pourrait s'exécuter avant que la ligne
  // nouvellement dépliée n'existe.
  useEffect(() => {
    if (!activeNote) return;
    const ancestors = getAncestorRelPaths(activeNote.relPath);
    if (ancestors.length > 0) {
      // Réagit à un changement de note active (prop/état externe), pas un
      // état dérivable pendant le rendu : c'est exactement le rôle d'un
      // effet.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCollapsedPaths((prev) => {
        if (!ancestors.some((a) => prev.has(a))) return prev;
        const next = new Set(prev);
        ancestors.forEach((a) => next.delete(a));
        return next;
      });
    }

    const container = listAreaRef.current as unknown as HTMLElement | null;
    if (!container) return;
    // querySelector/scrollIntoView = DOM web uniquement (no-op natif : le
    // scroll vers la note active reviendra avec l'explorateur natif).
    if (Platform.OS !== 'web') return;
    const frame = requestAnimationFrame(() => {
      const row = container.querySelector(`[data-relpath="${CSS.escape(activeNote.relPath)}"]`);
      row?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
    // Volontairement keyé sur `activeNote?.relPath` (pas l'objet
    // `activeNote` entier, qui change d'identité à chaque `openNote` même
    // pour la MÊME note) : ne redéplier/rescroller que quand la note
    // active change VRAIMENT.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeNote?.relPath]);

  // Fraîcheur de l'arborescence :
  // - PC : l'arbre est relu au retour de focus de la fenêtre ;
  // - Android : retour au premier plan OU bouton Actualiser = rescan SAF
  //   complet en arrière-plan (~1 requête par entrée), l'arbre se met à
  //   jour quand il arrive sans geler l'interface.
  const [rescanEnCours, setRescanEnCours] = useState(false);
  const rescanVault = useCallback(async () => {
    if (Platform.OS === 'web') {
      await refreshTree();
      return;
    }
    const rescan = (vault as typeof vault & { rescan?: () => Promise<void> }).rescan;
    if (!rescan) return;
    setRescanEnCours(true);
    try {
      await rescan.call(vault);
      await refreshTree();
    } catch (error) {
      console.error('[vault] échec du rescan :', error);
    } finally {
      setRescanEnCours(false);
    }
  }, [vault, refreshTree]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !rescanEnCours) void rescanVault();
    });
    return () => subscription.remove();
  }, [rescanVault, rescanEnCours]);

  const handleCreateFolder = useCallback(
    async (parentRelPath?: string) => {
      if (!vault) return;
      try {
        await vault.createFolder('Nouveau dossier', parentRelPath);
        await refreshTree();
      } catch (error) {
        console.error('[vault] échec de création du dossier :', error);
      }
    },
    [vault, refreshTree],
  );

  // Enregistre "Nouvelle note"/"Nouveau dossier" pour CommandPalette.tsx
  // (voir Props.onRegisterActions ci-dessus) — sans argument explicite : la
  // palette de commandes déclenche toujours la création "générique" (même
  // résolution d'emplacement par défaut que le bouton "+ Nouvelle note" de
  // l'en-tête), jamais "...ici" (qui n'a de sens que depuis le menu
  // contextuel d'un élément précis de l'arborescence).
  useEffect(() => {
    onRegisterActions?.({
      createNote: () => void handleCreateNote(),
      createFolder: () => void handleCreateFolder(),
    });
  }, [onRegisterActions, handleCreateNote, handleCreateFolder]);

//////// 4. Renommage, déplacement, chemin et suppression //////////////////

  // Empêche `onBlur` de soumettre un renommage qui vient d'être annulé par Échap.
  const renameCancelledRef = useRef(false);

  const startRename = useCallback((node: VaultTreeNode) => {
    renameCancelledRef.current = false;
    setRenamingRelPath(node.relPath);
    setRenamingValue(node.name);
  }, []);

  // « Renommer » du menu ⋯ de l'éditeur : le titre de l'éditeur est
  // toujours un champ — on lui donne simplement le focus. Explorateur
  // visible : l'ancien renommage en ligne de l'explorateur (inchangé).
  const renameActiveNoteFromEditorMenu = useCallback(() => {
    if (!activeNote) return;
    if (explorerHidden && editorTitleRef.current) {
      editorTitleRef.current.focus();
      return;
    }
    startRename({ type: 'note', ...activeNote });
  }, [activeNote, explorerHidden, startRename]);

  const cancelRename = useCallback(() => {
    renameCancelledRef.current = true;
    setRenamingRelPath(null);
    setRenamingValue('');
  }, []);

  // Renommage / déplacement ATOMIQUE vis-à-vis des sauvegardes
  // (lib/notes/saveGuard.ts) : pendant l'opération, aucune sauvegarde
  // n'écrit sur les chemins touchés ; les frappes en attente de la note
  // ouverte sont écrites AVANT, sur l'ancien chemin (elles voyagent avec le
  // fichier, rien ne se perd), et une écriture déjà lancée est attendue.
  // Sans cela, une sauvegarde arrivée après le déplacement RECRÉAIT
  // l'ancien fichier (conversion .md → .mdx : les deux fichiers).
  const SAVE_IN_FLIGHT_TIMEOUT_MS = 5_000;

  const withPathChange = useCallback(
    async <T,>(relPaths: string[], operation: () => Promise<T>): Promise<T> => {
      for (const relPath of relPaths) changingPathsRef.current.add(relPath);
      try {
        const active = activeNoteRef.current;
        if (
          vault &&
          active &&
          saveTimer.current &&
          contentOwnerRef.current === active.relPath &&
          isPathChanging(active.relPath, new Set(relPaths))
        ) {
          clearTimeout(saveTimer.current);
          saveTimer.current = null;
          await vault.writeNote(active.relPath, contentRef.current);
        }
        if (saveInFlightRef.current) {
          const outcome = await awaitWithTimeout(saveInFlightRef.current, SAVE_IN_FLIGHT_TIMEOUT_MS);
          if (outcome === 'timeout') {
            console.warn('[vault] sauvegarde en cours trop longue (> 5 s), poursuite du changement de chemin');
          }
        }
        return await operation();
      } finally {
        for (const relPath of relPaths) changingPathsRef.current.delete(relPath);
      }
    },
    [vault],
  );

  // Changement de format par renommage (« Note.md » → « Note.mdx » ou
  // l'inverse) : le fichier a déjà été DÉPLACÉ par l'adaptateur (règle de
  // nom partagée, lib/notes/renameTarget.ts) ; ici, une seule fois pour
  // toutes les plateformes, le contenu est converti (frontmatter intact).
  // Note ouverte : on convertit le texte de l'ÉDITEUR (frappes pas encore
  // sauvegardées comprises) uniquement si contentOwnerRef correspond, sinon
  // on lit le disque.
  const convertRenamedNote = useCallback(
    async (oldRelPath: string, newRelPath: string) => {
      if (!vault) return;
      const conversion = formatConversionBetween(oldRelPath, newRelPath);
      if (!conversion) return;
      const activePath = activeNoteRef.current?.relPath;
      const ownerPath = contentOwnerRef.current;
      const isOwned =
        (activePath === oldRelPath || activePath === newRelPath) &&
        (ownerPath === oldRelPath || ownerPath === newRelPath);
      const source = isOwned ? contentRef.current : await vault.readNote(newRelPath);
      const converted = convertNoteFormat(source, conversion);
      const stillOwnedPath =
        activeNoteRef.current?.relPath === newRelPath && contentOwnerRef.current === newRelPath
          ? newRelPath
          : activeNoteRef.current?.relPath === oldRelPath && contentOwnerRef.current === oldRelPath
            ? oldRelPath
            : null;
      if (stillOwnedPath) {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        setOwnedContent(stillOwnedPath, converted);
      }
      if (isOwned || converted !== source) await vault.writeNote(newRelPath, converted);
    },
    [setOwnedContent, vault],
  );

  // Liens internes mis à jour dans tout le coffre (comme Obsidian, voir
  // lib/notes/linkRewrite.ts) : exécuté en arrière-plan via la file FIFO
  // `linkRewriteQueueRef` (jamais bloquant pour l'UI). Seuls les fichiers
  // dont le contenu change sont réécrits — écritures normales, synchronisées
  // comme une frappe. Avant toute lecture/écriture du tampon mémoire, vérifie
  // `contentOwnerRef` (et re-vérifie après chaque `await`) pour ne jamais
  // mélanger deux notes si l'utilisateur change de note pendant la passe.
  const linkRewriteQueueRef = useRef(createSequentialTaskQueue());

  const updateLinksAfterRename = useCallback(
    async (
      oldRelPath: string,
      newRelPath: string,
      // Lot (déplacement groupé) ou renommage optimiste : liste capturée AVANT
      // la mutation de l'arbre.
      knownFiles?: string[],
      // Lot : propriétés « Chemin » lues une fois par l'appelant.
      knownPathProperties?: string[],
      options?: { isFolder?: boolean; silentToast?: boolean },
    ): Promise<{ links: number; files: number; properties: number }> => {
      const total = { links: 0, files: 0, properties: 0 };
      if (!vault || oldRelPath === newRelPath) return total;
      const pathProperties = knownPathProperties ?? (await loadPathPropertyNames());
      const filesBefore = knownFiles ?? flattenNotes(treeRef.current).map((n) => n.relPath);
      const isFolder = options?.isFolder ?? findNodeByPath(treeRef.current, oldRelPath)?.type === 'folder';
      const ctx = { filesBefore, from: oldRelPath, to: newRelPath, isFolder };
      const oldName = oldRelPath.split('/').pop() ?? '';
      const oldStem = (isFolder ? oldName : oldName.replace(/\.[^.]+$/, ''))
        .normalize('NFC')
        .toLowerCase();
      const encodedStem = encodeURI(oldStem).toLowerCase();
      const candidates = filesBefore.filter((before) => !before.startsWith('.trash/') && Boolean(linkRewriteKind(before)));

      // Traitement par lots parallèles bornés (avec yield entre lots) :
      // accélère nettement la passe sur les gros coffres sans jamais sauter
      // aucun lien ni bloquer l'interface.
      await runInBoundedBatches(candidates, async (before) => {
        const kind = linkRewriteKind(before);
        if (!kind) return;
        const after = renamedPath(before, ctx) ?? before;
        const movedItself = after !== before;
        const ownedPathNow = (): string | null => {
          const cur = activeNoteRef.current?.relPath;
          const own = contentOwnerRef.current;
          if (!cur || cur !== own) return null;
          if (cur === after || cur === before) return cur;
          return null;
        };
        try {
          const readOwned = ownedPathNow();
          let source = readOwned ? contentRef.current : await vault.readNote(after);
          // Si l'utilisateur a ouvert cette note pendant la lecture disque,
          // repartir de son tampon vivant plutôt que d'écraser ses frappes.
          const ownedAfterRead = ownedPathNow();
          if (!readOwned && ownedAfterRead) {
            source = contentRef.current;
          }
          // Filtre rapide : sans le nom renommé dans le texte (et sans
          // déplacement de la note elle-même), aucun lien ne peut changer.
          const haystack = source.normalize('NFC').toLowerCase();
          if (!movedItself && !haystack.includes(oldStem) && !haystack.includes(encodedStem)) return;
          const result =
            kind === 'canvas'
              ? { ...rewriteCanvasLinks(source, ctx), properties: 0 }
              : rewriteNoteLinks(source, before, ctx, { pathProperties });
          if (result.count === 0 || result.content === source) return;
          const ownedBeforeWrite = ownedPathNow();
          if (ownedBeforeWrite) {
            setOwnedContent(ownedBeforeWrite, result.content);
          }
          await vault.writeNote(after, result.content);
          total.links += result.count;
          total.files += 1;
          total.properties += result.properties;
        } catch (error) {
          // Un fichier illisible n'empêche pas les suivants.
          console.error(`[vault] liens non mis à jour dans « ${after} » :`, error);
        }
      });

      if (total.links > 0) {
        console.info(`[vault] ${total.links} lien(s) mis à jour dans ${total.files} fichier(s)`);
        // Même clé pour un lot (déplacement groupé) : une seule bulle,
        // remplacée au fil des éléments.
        const silentToast = options?.silentToast ?? Boolean(knownFiles);
        if (!silentToast) {
          const message = linksUpdatedMessage(total.links, total.files, total.properties);
          notify({ type: 'success', key: 'links-updated', message });
        }
      }
      return total;
    },
    [setOwnedContent, vault],
  );

  // Suites rapides d'un renommage réussi : onglets, verrous IA, tâches, note
  // active (y compris si un dossier parent est renommé), favoris et éventuelle
  // conversion .md ⇄ .mdx. La réécriture des liens dans tout le coffre est
  // mise en file d'arrière-plan (`linkRewriteQueueRef`) par l'appelant pour
  // ne jamais figer l'interface.
  const applyRenameResult = useCallback(
    async (oldRelPath: string, result: { relPath: string; name: string }) => {
      updateOpenTabsAfterPathChange(oldRelPath, result.relPath);
      remapActiveNoteAtomic(oldRelPath, result.relPath, result.name);
      void remapFavoritesAfterRename(oldRelPath, result.relPath);
      try {
        await convertRenamedNote(oldRelPath, result.relPath);
      } catch (error) {
        // Le déplacement a réussi : le contenu reste lisible dans l'ancien
        // format, seule la conversion a échoué — on le dit, au lieu de
        // laisser croire que rien ne s'est passé.
        console.error('[vault] échec de la conversion de format :', error);
        notify({
          type: 'error',
          key: 'format-conversion',
          message: `La conversion de format a échoué : ${errorMessage(error)}`,
        });
      }
    },
    [updateOpenTabsAfterPathChange, remapActiveNoteAtomic, remapFavoritesAfterRename, convertRenamedNote],
  );

  // Renommage optimiste immédiat sur l'arbre (+ rollback en cas d'erreur),
  // puis réécriture des liens en arrière-plan via `linkRewriteQueueRef`
  // (exactement comme `performMove`) : plus aucun gel de l'explorateur ni
  // de l'éditeur.
  const renameEntry = useCallback(
    async (
      relPath: string,
      value: string,
    ): Promise<{ ok: true; result: { relPath: string; name: string } } | { ok: false; error: unknown }> => {
      if (!vault) return { ok: false, error: new Error('Aucun coffre ouvert.') };
      const prevTree = treeRef.current;
      const filesBefore = flattenNotes(prevTree).map((n) => n.relPath);
      const isFolder = findNodeByPath(prevTree, relPath)?.type === 'folder';
      const prevActive = activeNoteRef.current;
      const prevOwner = contentOwnerRef.current;

      const optimistic = applyOptimisticRename(prevTree, relPath, value);
      let optimisticActivePath: string | null = null;
      if (optimistic) {
        treeRef.current = optimistic.tree;
        setTree(optimistic.tree);
        if (prevActive && isPathAffected(prevActive.relPath, relPath)) {
          remapActiveNoteAtomic(relPath, optimistic.renamedRelPath, optimistic.renamedName);
          optimisticActivePath = activeNoteRef.current?.relPath ?? null;
        }
      }

      try {
        let renamed: { relPath: string; name: string } = { relPath, name: value };
        const changingPaths = optimistic ? [relPath, optimistic.renamedRelPath] : [relPath];
        const run = () =>
          withPathChange(changingPaths, async () => {
            const result = await vault.rename(relPath, value);
            renamed = result;
            // Si la note active avait déjà été basculée de façon optimiste
            // vers un chemin différent du résultat réel, on la réconcilie.
            if (
              optimistic &&
              optimisticActivePath !== null &&
              activeNoteRef.current?.relPath === optimisticActivePath &&
              result.relPath !== optimistic.renamedRelPath
            ) {
              remapActiveNoteAtomic(optimistic.renamedRelPath, result.relPath, result.name);
            }
            await applyRenameResult(relPath, result);
          });
        // Changement de format : exclusif avec la synchro — le déplacement ET
        // la conversion forment un seul changement vu par le cycle suivant
        // (jamais un état « déplacé, pas encore converti » poussé entre deux).
        // Renommage simple : inchangé (pas d'attente d'un cycle en cours).
        if (willConvertFormat(relPath, value)) await syncStatus.runSyncExclusive(run);
        else await run();

        if (!optimistic || renamed.relPath !== optimistic.renamedRelPath) {
          await refreshTree();
        } else {
          void refreshTree();
        }

        const finalResult = renamed;
        void linkRewriteQueueRef.current.enqueue(() =>
          updateLinksAfterRename(relPath, finalResult.relPath, filesBefore, undefined, {
            isFolder,
            silentToast: false,
          }),
        );

        return { ok: true, result: renamed };
      } catch (error) {
        if (optimistic) {
          treeRef.current = prevTree;
          setTree(prevTree);
          if (optimisticActivePath !== null && activeNoteRef.current?.relPath === optimisticActivePath) {
            activeNoteRef.current = prevActive;
            contentOwnerRef.current = prevOwner;
            setActiveNote(prevActive);
          }
        }
        return { ok: false, error };
      }
    },
    [
      vault,
      syncStatus,
      applyRenameResult,
      withPathChange,
      remapActiveNoteAtomic,
      refreshTree,
      setTree,
      updateLinksAfterRename,
    ],
  );

  const submitRename = useCallback(async () => {
    if (renameCancelledRef.current) {
      renameCancelledRef.current = false;
      return;
    }
    if (!vault || !renamingRelPath) return;
    const relPath = renamingRelPath;
    const value = renamingValue;
    // Relâche l'état de renommage tout de suite (avant l'appel async) :
    // évite un double-submit si onBlur et onSubmitEditing se déclenchent
    // tous les deux pour la même validation.
    setRenamingRelPath(null);
    setRenamingValue('');

    const outcome = await renameEntry(relPath, value);
    if (!outcome.ok) {
      const error = outcome.error;
      console.error('[vault] échec du renommage :', error);
      // Collision de nom, format non convertible… : le dialogue habituel
      // « Modifier le chemin » s'ouvre avec le message, pour corriger sans
      // tout retaper (au lieu d'un échec silencieux).
      const node = findNodeByPath(tree, relPath) ?? findNodeByPath(treeRef.current, relPath);
      if (node) {
        setEditPathError(errorMessage(error));
        setEditingPathNode(node);
      } else {
        notify({ type: 'error', key: 'rename-error', message: errorMessage(error) });
        await refreshTree();
      }
    }
  }, [vault, tree, renamingRelPath, renamingValue, renameEntry, refreshTree]);

  // Titre de l'éditeur (toujours éditable, EditorNoteTitle) : même renommage
  // que l'explorateur, mais en cas d'échec (nom déjà pris…) on ne rouvre PAS
  // le dialogue « Modifier le chemin » — le titre affiche le message et
  // reprend l'ancien nom.
  const renameFromEditorTitle = useCallback(
    async (
      relPath: string,
      value: string,
    ): Promise<{ ok: true; name: string; noteKey: string } | { ok: false; message: string }> => {
      const outcome = await renameEntry(relPath, value);
      if (outcome.ok) return { ok: true, name: outcome.result.name, noteKey: outcome.result.relPath };
      console.error('[vault] échec du renommage depuis le titre :', outcome.error);
      return { ok: false, message: errorMessage(outcome.error) };
    },
    [renameEntry],
  );

  const startMove = useCallback((node: VaultTreeNode) => {
    setMovingNode(node);
  }, []);

  const cancelMove = useCallback(() => setMovingNode(null), []);

  // Effet commun à "Déplacer vers…" (MoveDialog) ET au glisser-déposer —
  // même opération, deux façons de choisir la destination.
  // Déplacement optimiste immédiat sur l'arbre affiché (+ rollback en cas
  // d'erreur disque), puis réécriture des liens en arrière-plan via file
  // séquentielle FIFO pour ne jamais bloquer l'interface.
  const performMove = useCallback(
    async (node: VaultTreeNode, destinationRelPath?: string) => {
      if (!vault) return;
      const prevTree = treeRef.current;
      const filesBefore = flattenNotes(prevTree).map((n) => n.relPath);
      const isFolder = node.type === 'folder';
      const prevActive = activeNoteRef.current;
      const prevOwner = contentOwnerRef.current;

      const optimistic = applyOptimisticMove(prevTree, node.relPath, destinationRelPath);
      let optimisticActivePath: string | null = null;
      if (optimistic) {
        treeRef.current = optimistic.tree;
        setTree(optimistic.tree);
        if (prevActive && isPathAffected(prevActive.relPath, node.relPath)) {
          remapActiveNoteAtomic(node.relPath, optimistic.movedRelPath);
          optimisticActivePath = activeNoteRef.current?.relPath ?? null;
        }
      }

      try {
        const changingPaths = optimistic ? [node.relPath, optimistic.movedRelPath] : [node.relPath];
        const result = await withPathChange(changingPaths, () => vault.move(node.relPath, destinationRelPath));
        const opened = activeNoteRef.current;
        if (opened) {
          const isTrackedOptimistic = optimisticActivePath !== null && opened.relPath === optimisticActivePath;
          if (isTrackedOptimistic && optimistic) {
            if (result.relPath !== optimistic.movedRelPath) {
              remapActiveNoteAtomic(optimistic.movedRelPath, result.relPath, result.name);
            } else if (opened.relPath === result.relPath && opened.name !== result.name) {
              remapActiveNoteAtomic(result.relPath, result.relPath, result.name);
            }
          } else {
            remapActiveNoteAtomic(node.relPath, result.relPath, result.name);
          }
        }
        updateOpenTabsAfterPathChange(node.relPath, result.relPath);

        if (!optimistic || result.relPath !== optimistic.movedRelPath) {
          await refreshTree();
        } else {
          void refreshTree();
        }

        void linkRewriteQueueRef.current.enqueue(() =>
          updateLinksAfterRename(node.relPath, result.relPath, filesBefore, undefined, {
            isFolder,
            silentToast: false,
          }),
        );
      } catch (error) {
        if (optimistic) {
          treeRef.current = prevTree;
          setTree(prevTree);
          if (optimisticActivePath !== null && activeNoteRef.current?.relPath === optimisticActivePath) {
            activeNoteRef.current = prevActive;
            contentOwnerRef.current = prevOwner;
            setActiveNote(prevActive);
          }
        }
        console.error('[vault] échec du déplacement :', error);
        notify({ type: 'error', key: 'move-error', message: errorMessage(error) });
        void refreshTree();
      }
    },
    [vault, withPathChange, remapActiveNoteAtomic, updateOpenTabsAfterPathChange, updateLinksAfterRename, refreshTree, setTree],
  );

  // Rangement suggéré des supertags (Propriétés) : sur CLIC seulement. Crée
  // les dossiers manquants (arbre relu une fois), puis le déplacement
  // habituel (liens mis à jour comme pour un renommage).
  const moveActiveToFolder = useCallback(
    async (folder: string) => {
      const relPath = activeNoteRef.current?.relPath;
      if (!vault || !relPath) return;
      const fresh = await vault.listTree();
      let parent = '';
      for (const segment of folder.split('/')) {
        const path = parent ? parent + '/' + segment : segment;
        const found = findNodeByPath(fresh, path);
        if (found && found.type !== 'folder') throw new Error('« ' + path + ' » existe déjà et n’est pas un dossier.');
        if (!found) await vault.createFolder(segment, parent || undefined);
        parent = path;
      }
      const node = findNodeByPath(fresh, relPath) ?? findNodeByPath(treeRef.current, relPath);
      if (node) await performMove(node, folder);
    },
    [vault, performMove],
  );

  const submitMove = useCallback(
    async (destinationRelPath?: string) => {
      if (!movingNode) return;
      const node = movingNode;
      setMovingNode(null);
      await performMove(node, destinationRelPath);
    },
    [movingNode, performMove],
  );

  // Confirmation NATIVE gérée côté main process (vault.ts, `vault:delete`) —
  // ce handler n'a qu'à réagir au résultat : rafraîchir l'arborescence, et
  // fermer l'éditeur si la note ouverte (ou un dossier qui la contenait)
  // vient de disparaître, même logique que rename/move/setPath ci-dessus
  // (`isPathAffected`).
  const handleDeleteNode = useCallback(
    async (node: VaultTreeNode) => {
      if (!vault) return;
      try {
        const { deleted } = await syncStatus.runSyncExclusive(() => vault.delete(node.relPath));
        if (!deleted) return; // annulé dans la boîte de confirmation
        setCutClipboardState((prev) => {
          if (!prev) return null;
          const next = pruneClipboardAfterDelete(prev.clipboard, node.relPath);
          return next ? { ...prev, clipboard: next } : null;
        });
        updateOpenTabsAfterPathChange(node.relPath, null);
        if (activeNoteRef.current && isPathAffected(activeNoteRef.current.relPath, node.relPath)) {
          clearActiveNoteAndContent();
        }
        await refreshTree();
      } catch (error) {
        console.error('[vault] échec de la suppression :', error);
      }
    },
    [vault, syncStatus, updateOpenTabsAfterPathChange, clearActiveNoteAndContent, refreshTree],
  );

  // "Dupliquer" (menu contextuel) — copie DANS LE MÊME dossier (voir
  // vault:duplicate, apps/desktop/electron/vault.ts, qui gère déjà le
  // suffixe " (copie)"/" (copie 2)"...), puis ouvre directement la copie :
  // même geste qu'après une création (`handleCreateNote` ci-dessus), pour
  // qu'on puisse enchaîner immédiatement dessus sans revenir cliquer dans
  // l'arborescence.
  const handleDuplicateNode = useCallback(
    async (node: VaultTreeNode) => {
      if (!vault) return;
      try {
        const entry = await vault.duplicate(node.relPath);
        await refreshTree();
        await openNote({ type: 'note', ...entry });
      } catch (error) {
        console.error('[vault] échec de la duplication :', error);
      }
    },
    [vault, refreshTree, openNote],
  );

  const startEditPath = useCallback((node: VaultTreeNode) => {
    setEditPathError(null);
    setEditingPathNode(node);
  }, []);

  const cancelEditPath = useCallback(() => {
    setEditingPathNode(null);
    setEditPathError(null);
  }, []);

  const submitEditPath = useCallback(
    async (newRelPath: string) => {
      if (!vault || !editingPathNode) return;
      const node = editingPathNode;
      const filesBefore = flattenNotes(treeRef.current).map((n) => n.relPath);
      const isFolder = node.type === 'folder';
      try {
        let movedResult: { relPath: string; name: string } | null = null;
        await syncStatus.runSyncExclusive(() => withPathChange([node.relPath], async () => {
          const result = await vault.setPath(node.relPath, newRelPath);
          movedResult = result;
          await applyRenameResult(node.relPath, result);
          setEditingPathNode(null);
          setEditPathError(null);
        }));
        await refreshTree();
        if (movedResult) {
          const finalResult: { relPath: string; name: string } = movedResult;
          void linkRewriteQueueRef.current.enqueue(() =>
            updateLinksAfterRename(node.relPath, finalResult.relPath, filesBefore, undefined, {
              isFolder,
              silentToast: false,
            }),
          );
        }
      } catch (error) {
        console.error('[vault] échec de la modification du chemin :', error);
        setEditPathError(errorMessage(error));
        notify({ type: 'error', key: 'edit-path-error', message: errorMessage(error) });
        await refreshTree();
      }
    },
    [vault, syncStatus, editingPathNode, applyRenameResult, withPathChange, refreshTree, updateLinksAfterRename],
  );

  const toggleCollapse = useCallback(
    (relPath: string) => {
      const next = new Set(collapsedPaths);
      if (next.has(relPath)) {
        next.delete(relPath);
        userCollapsedRef.current.delete(relPath);
      } else {
        next.add(relPath);
        userCollapsedRef.current.add(relPath);
      }
      setCollapsedPaths(next);
      // Persistance immédiate, best-effort — chaque bascule réécrit la
      // liste complète (quelques dizaines de chemins au plus) : plus
      // simple et plus sûr qu'un debounce, et l'ordre d'arrivée des
      // écritures n'importe pas (dernière = la plus récente de toute
      // façon).
      const list = [...next];
      // Double écriture : state.json (repli / versions antérieures) ET
      // preferences.json (synchronisé, survit aux mises à jour).
      void vault?.setCollapsedPaths(list).catch((error) => {
        console.error('[vault] échec de la persistance des dossiers repliés :', error);
      });
      void setExplorerCollapsedRelPaths(list).catch((error) => {
        console.error('[vault] échec de la persistance des dossiers repliés (préférences) :', error);
      });
    },
    [collapsedPaths, vault, setExplorerCollapsedRelPaths],
  );

  // Bouton "ordre de tri" en haut de l'explorateur — même mécanisme de
  // choix contextuel que le sélecteur de liste de TasksScreen.tsx : une
  // entrée par mode, celle active préfixée ✅. Paramètres → Gestion des
  // fichiers et des liens propose déjà ce réglage ; ce bouton n'en est
  // qu'un accès direct depuis l'explorateur lui-même, pas un doublon de
  // logique.

//////// 5. Menus, tri, modèles et glisser-déposer /////////////////////////

  const showSortMenu = useCallback(() => {
    const options: { id: FileSortMode; label: string }[] = [
      { id: 'alphabetical', label: 'Alphabétique' },
      { id: 'recent', label: 'Plus récent d’abord' },
      { id: 'oldest', label: 'Moins récent d’abord' },
      { id: 'manual', label: 'Personnalisé (glisser-déposer)' },
    ];
    void presentMenu(undefined, options.map((o) => ({ id: o.id, label: o.id === preferences.fileSortMode ? `✅ ${o.label}` : o.label }))).then((choice) => {
      if (choice) void setFileSortMode(choice as FileSortMode);
    });
  }, [presentMenu, preferences.fileSortMode, setFileSortMode]);

  const handleCutNode = useCallback(
    (node: VaultTreeNode) => {
      const next = createCutClipboard(node.relPath, selectedRelPaths);
      setCutClipboardState(next ? { vaultPath: vaultPath ?? null, clipboard: next } : null);
    },
    [selectedRelPaths, vaultPath],
  );

  const handlePasteAt = useCallback(
    async (targetNode: VaultTreeNode | null) => {
      const currentClipboard = cutClipboardRef.current;
      const nodeMap = buildNodeMap(treeRef.current);
      const evaluation = evaluatePaste(currentClipboard, targetNode, nodeMap);
      if (!evaluation.canPaste) return;
      setCutClipboardState(null);
      if (evaluation.movableRelPaths.length > 1) {
        setSelectedRelPaths(new Set());
      }
      const destination = evaluation.destinationRelPath || undefined;
      for (const relPath of evaluation.movableRelPaths) {
        const currentMap = buildNodeMap(treeRef.current);
        const nodeToMove = currentMap.get(relPath);
        if (!nodeToMove) continue;
        await performMove(nodeToMove, destination);
      }
    },
    [performMove],
  );

  const showContextMenuFor = useCallback(
    (node: VaultTreeNode | null) => {
      // « Nouveau fichier de code » : deuxième menu pour choisir le LANGAGE
      // (l'extension est ce qui détermine coloration + soulignements — voir
      // lib/codeLanguages.ts). Le nom devient `Sans titre.<ext>`, modifiable
      // ensuite par renommage inline comme pour toutes les notes.
      const createCodeFile = (parentRelPath: string | undefined) => {
        const languageChoices = CODE_LANGUAGE_CHOICES.map((c) => ({ id: c.id, label: c.label }));
        void presentMenu('Quel langage ?', languageChoices).then((choice) => {
          if (choice) void handleCreateNote(parentRelPath, 'code', `Sans titre${choice}`);
        });
      };
      const currentNodeMap = buildNodeMap(treeRef.current);
      const pasteEval = evaluatePaste(cutClipboardRef.current, node, currentNodeMap);
      const pasteLabel = formatPasteMenuLabel(pasteEval, currentNodeMap);
      const pasteItems = pasteLabel ? [{ id: 'paste', label: pasteLabel }] : [];

      const items = !node
        ? [
            { id: 'new-note', label: 'Nouvelle note' },
            { id: 'new-canvas', label: 'Nouveau canvas' },
            { id: 'new-chart', label: 'Nouveau graphique' },
            { id: 'new-excalidraw', label: 'Nouveau excalidraw' },
            { id: 'new-code', label: 'Nouveau fichier de code…' },
            { id: 'new-folder', label: 'Nouveau dossier' },
            ...pasteItems,
          ]
        : node.type === 'folder'
          ? [
              { id: 'new-note-here', label: 'Nouvelle note ici' },
              { id: 'new-canvas-here', label: 'Nouveau canvas ici' },
              { id: 'new-chart-here', label: 'Nouveau graphique ici' },
              { id: 'new-excalidraw-here', label: 'Nouveau excalidraw ici' },
              { id: 'new-code-here', label: 'Nouveau fichier de code ici…' },
              { id: 'new-folder-here', label: 'Nouveau dossier ici' },
              { id: 'rename', label: 'Renommer' },
              { id: 'cut', label: 'Couper' },
              ...pasteItems,
              { id: 'move', label: 'Déplacer vers…' },
              { id: 'edit-path', label: 'Modifier le chemin' },
              aiLockMenuItem(node.relPath, aiLockedPaths),
              { id: 'delete', label: 'Supprimer' },
            ]
          : [
              { id: 'rename', label: 'Renommer' },
              { id: 'cut', label: 'Couper' },
              ...pasteItems,
              { id: 'move', label: 'Déplacer vers…' },
              { id: 'edit-path', label: 'Modifier le chemin' },
              { id: 'duplicate', label: 'Dupliquer' },
              {
                id: 'toggle-favorite',
                label: preferences.favoriteRelPaths.includes(node.relPath)
                  ? 'Retirer des favoris'
                  : 'Ajouter aux favoris',
              },
              aiLockMenuItem(node.relPath, aiLockedPaths),
              { id: 'delete', label: 'Supprimer' },
            ];

      void presentMenu(node?.name, items).then((choice) => {
        if (choice === 'new-note') void handleCreateNote();
        if (choice === 'new-canvas') void handleCreateNote(undefined, 'canvas');
        if (choice === 'new-chart') void handleCreateNote(undefined, 'chart');
        if (choice === 'new-excalidraw') void handleCreateNote(undefined, 'excalidraw');
        if (choice === 'new-code') createCodeFile(undefined);
        if (choice === 'new-folder') void handleCreateFolder();
        if (node && choice === 'new-note-here') void handleCreateNote(node.relPath);
        if (node && choice === 'new-canvas-here') void handleCreateNote(node.relPath, 'canvas');
        if (node && choice === 'new-chart-here') void handleCreateNote(node.relPath, 'chart');
        if (node && choice === 'new-excalidraw-here') void handleCreateNote(node.relPath, 'excalidraw');
        if (node && choice === 'new-code-here') createCodeFile(node.relPath);
        if (node && choice === 'new-folder-here') void handleCreateFolder(node.relPath);
        if (node && choice === 'rename') startRename(node);
        if (node && choice === 'cut') handleCutNode(node);
        if (choice === 'paste') void handlePasteAt(node);
        if (node && choice === 'move') startMove(node);
        if (node && choice === 'edit-path') startEditPath(node);
        if (node && choice === 'duplicate') void handleDuplicateNode(node);
        if (node && choice === 'toggle-favorite') void toggleFavorite(node.relPath);
        if (node && choice === 'toggle-ai-lock') void toggleAiLock(node.relPath);
        if (node && choice === 'delete') void handleDeleteNode(node);
      });
    },
    [
      presentMenu,
      handleCreateNote,
      handleCreateFolder,
      startRename,
      handleCutNode,
      handlePasteAt,
      startMove,
      startEditPath,
      handleDuplicateNode,
      toggleFavorite,
      preferences.favoriteRelPaths,
      aiLockedPaths,
      toggleAiLock,
      handleDeleteNode,
    ],
  );

  // Insertion du CONTENU d'un modèle au curseur (le frontmatter du modèle
  // est retiré — il n'a pas de sens dans la note cible). Nécessite
  // l'EditorView (Source/Intermédiaire). Déclarée AVANT showTemplateMenu,
  // qui l'appelle au choix du menu.
  const insertTemplateById = useCallback(
    async (relPath: string) => {
      if (!vault || !activeNote) return;
      try {
        const raw = await vault.readNote(relPath);
        // Même découpe que partout ailleurs (CRLF, BOM, espaces après ---).
        // Variables {{title}}/{{date}}/{{time}} remplacées (titre = note
        // CIBLE), comme pour le modèle par défaut des nouveaux fichiers.
        const body = renderTemplate(splitFrontmatter(raw).body, {
          title: activeNote.name.replace(/\.(mdx|md)$/i, ''),
        });
        const view = viewRef.current;
        if (!view) {
          // Natif : inséré au curseur dans l'éditeur WebView.
          if (nativeEditorCommandRef.current) {
            nativeEditorCommandRef.current({ kind: 'insert', text: body });
            return;
          }
          setWikilinkNotice("L'insertion se fait depuis un éditeur Source ou Intermédiaire.");
          return;
        }
        const sel = view.state.selection.main;
        const doc = view.state.doc.toString();
        view.dispatch({
          changes: { from: 0, to: doc.length, insert: doc.slice(0, sel.from) + body + doc.slice(sel.to) },
          selection: { anchor: sel.from + body.length },
        });
        view.focus();
      } catch (error) {
        console.error("[modèles] échec de l'insertion :", error);
        setWikilinkNotice("Échec de l'insertion du modèle.");
      }
    },
    [vault, activeNote],
  );

  // « 📋 Insérer un modèle » — liste les notes des dossiers
  // MODÈLES/TEMPLATES du coffre ; le choix insère le contenu du modèle au
  // curseur (via ActionMenu, natif ET desktop), en appelant
  // insertTemplateById ci-dessus.
  const showTemplateMenu = useCallback(() => {
    const notes = insertableTemplates(tree, preferences.templatesFolder, [
      ...normalizeTemplateRules(preferences.templateRules).map((rule) => rule.template),
      preferences.defaultNewNoteTemplate ?? '',
    ]);
    if (!activeNote) return;
    if (notes.length === 0) {
      setWikilinkNotice(
        preferences.templatesFolder
          ? `Aucun modèle dans « ${preferences.templatesFolder} » (Paramètres → Templates).`
          : 'Aucun modèle dans le coffre — place-les dans un dossier MODÈLES ou TEMPLATES, ou choisis le dossier dans Paramètres → Templates.',
      );
      return;
    }
    void presentMenu(
      'Insérer un modèle',
      notes.map((note) => ({ id: note.relPath, label: note.name })),
    ).then((choice) => {
      if (choice) void insertTemplateById(choice);
    });
  }, [
    tree,
    activeNote,
    presentMenu,
    insertTemplateById,
    preferences.templatesFolder,
    preferences.templateRules,
    preferences.defaultNewNoteTemplate,
  ]);

  // Un seul écouteur "contextmenu" délégué sur tout le conteneur de la
  // liste, plutôt qu'un handler par ligne : chaque ligne de VaultTreeView
  // porte juste un attribut data-relpath (voir dataSet), et on retrouve ici
  // quel élément précis a été visé via closest(). Passer onContextMenu
  // directement à un Pressable par ligne ne fonctionnait pas de façon
  // fiable (pas une prop RN officielle) — la délégation sur un seul nœud
  // DOM est un mécanisme bien plus robuste et déjà éprouvé (c'est ce qui
  // gérait déjà le clic droit "dans le vide").
  useEffect(() => {
    const container = listAreaRef.current as unknown as HTMLElement | null;
    if (!container || !contextMenuBridge) return;

    const handler = (event: MouseEvent) => {
      event.preventDefault();
      const target = event.target as HTMLElement | null;
      const rowEl = target?.closest ? (target.closest('[data-relpath]') as HTMLElement | null) : null;
      const relPath = rowEl?.getAttribute('data-relpath') ?? null;
      const node = relPath ? findNodeByPath(tree, relPath) : null;
      showContextMenuFor(node);
    };

    container.addEventListener('contextmenu', handler);
    return () => container.removeEventListener('contextmenu', handler);
  }, [vaultPath, tree, contextMenuBridge, showContextMenuFor]);


  // Index O(1) des nœuds de l'arbre (relPath → VaultTreeNode) pour éviter tout
  // parcours complet de l'arbre à chaque événement `dragover`.
  const treeNodeMap = useMemo(() => buildNodeMap(tree), [tree]);
  const cutClipboard = useMemo(
    () =>
      cutClipboardState && cutClipboardState.vaultPath === (vaultPath ?? null)
        ? pruneClipboardAgainstTree(cutClipboardState.clipboard, treeNodeMap)
        : null,
    [cutClipboardState, vaultPath, treeNodeMap],
  );
  const treeNodeMapRef = useRef(treeNodeMap);
  const collapsedPathsRef = useRef(collapsedPaths);
  const toggleCollapseRef = useRef(toggleCollapse);
  const performMoveRef = useRef(performMove);
  const fileSortModeRef = useRef(preferences.fileSortMode);
  useEffect(() => {
    treeNodeMapRef.current = treeNodeMap;
    collapsedPathsRef.current = collapsedPaths;
    toggleCollapseRef.current = toggleCollapse;
    performMoveRef.current = performMove;
    fileSortModeRef.current = preferences.fileSortMode;
    cutClipboardRef.current = cutClipboard;
    themeRef.current = theme;
  }, [treeNodeMap, collapsedPaths, toggleCollapse, performMove, preferences.fileSortMode, cutClipboard, theme]);



  // Glisser pour RÉORDONNER OU DÉPLACER DANS UN DOSSIER (curseur), même
  // mécanisme de délégation que le clic droit ci-dessus : un seul jeu
  // d'écouteurs DOM (dragstart/dragover/dragleave/drop/dragend) sur le
  // conteneur de la liste plutôt qu'un handler par ligne — chaque ligne porte
  // juste `draggable` (voir VaultTreeView.tsx) et son `data-relpath`.
  // Les données dynamiques (arbre, index O(1), dossiers repliés, handlers)
  // sont lues par ref : l'effet ne détache/réattache jamais ses écouteurs en
  // plein glissement (notamment lors d'un auto-dépli de dossier).
  useEffect(() => {
    // Glisser-déposer DOM = desktop/web uniquement — sur natif, les refs RN
    // ne sont pas des HTMLElement (crash au premier coffre actif). Le
    // réordonnancement tactile reste à implémenter en React Native.
    if (Platform.OS !== 'web') return;
    const container = listAreaRef.current as unknown as HTMLElement | null;
    if (!container || !vault) return;

    const dragPreview = createExplorerDragPreview();
    let lastInsertion: DragInsertion | null = null;
    let autoExpandTimer: ReturnType<typeof setTimeout> | null = null;
    let autoExpandTarget: string | null = null;
    let autoScrollRafId: number | null = null;
    let autoScrollDelta = 0;

    const getScrollContainer = (): HTMLElement | null => {
      const ref = explorerScrollRef.current as unknown as
        | { getScrollableNode?: () => HTMLElement | null }
        | HTMLElement
        | null;
      if (ref && typeof (ref as { getScrollableNode?: unknown }).getScrollableNode === 'function') {
        const node = (ref as { getScrollableNode: () => HTMLElement | null }).getScrollableNode();
        if (node) return node;
      }
      if (ref && typeof (ref as HTMLElement).getBoundingClientRect === 'function') {
        return ref as HTMLElement;
      }
      return container;
    };

    // Garde par ref : aucun setState (et aucun re-rendu) tant que la cible
    // d'insertion (relPath + edge) est identique.
    const updateDragOverInsertion = (next: DragInsertion | null) => {
      if (isSameDragInsertion(lastInsertion, next)) return;
      lastInsertion = next;
      dragPreview.setTarget(formatDragPreviewTarget(next, treeNodeMapRef.current));
      setDragOverInsertion(next);
    };

    const clearAutoExpand = () => {
      if (autoExpandTimer !== null) {
        clearTimeout(autoExpandTimer);
        autoExpandTimer = null;
      }
      autoExpandTarget = null;
    };

    const syncAutoExpand = (insertion: DragInsertion | null) => {
      const folderPath =
        insertion &&
        insertion.edge === 'inside' &&
        insertion.relPath !== '' &&
        treeNodeMapRef.current.get(insertion.relPath)?.type === 'folder' &&
        collapsedPathsRef.current.has(insertion.relPath)
          ? insertion.relPath
          : null;

      if (!folderPath) {
        clearAutoExpand();
        return;
      }
      if (autoExpandTarget === folderPath) return;
      clearAutoExpand();
      autoExpandTarget = folderPath;
      autoExpandTimer = setTimeout(() => {
        autoExpandTimer = null;
        autoExpandTarget = null;
        if (draggingRelPathRef.current && collapsedPathsRef.current.has(folderPath)) {
          toggleCollapseRef.current(folderPath);
        }
      }, AUTO_EXPAND_DELAY_MS);
    };

    const stopAutoScroll = () => {
      autoScrollDelta = 0;
      if (autoScrollRafId !== null) {
        cancelAnimationFrame(autoScrollRafId);
        autoScrollRafId = null;
      }
    };

    const runAutoScrollFrame = () => {
      autoScrollRafId = null;
      if (!draggingRelPathRef.current || autoScrollDelta === 0) {
        autoScrollDelta = 0;
        return;
      }
      const scrollEl = getScrollContainer();
      if (!scrollEl) {
        autoScrollDelta = 0;
        return;
      }
      const prevTop = scrollEl.scrollTop;
      scrollEl.scrollTop += autoScrollDelta;
      if (scrollEl.scrollTop === prevTop) {
        autoScrollDelta = 0;
        return;
      }
      autoScrollRafId = requestAnimationFrame(runAutoScrollFrame);
    };

    const updateAutoScroll = (clientY: number) => {
      const scrollEl = getScrollContainer();
      if (!scrollEl) {
        stopAutoScroll();
        return;
      }
      const rect = scrollEl.getBoundingClientRect();
      const delta = computeAutoScrollDelta({
        clientY,
        containerTop: rect.top,
        containerBottom: rect.bottom,
      });
      if (delta === 0) {
        stopAutoScroll();
        return;
      }
      autoScrollDelta = delta;
      if (autoScrollRafId === null) {
        autoScrollRafId = requestAnimationFrame(runAutoScrollFrame);
      }
    };

    const resetDragFeedback = () => {
      clearAutoExpand();
      stopAutoScroll();
      updateDragOverInsertion(null);
    };

    const resolveInsertion = (event: DragEvent, draggedRelPath: string): DragInsertion | null => {
      const target = event.target as HTMLElement | null;
      const slotEl = target?.closest ? (target.closest('[data-drop-relpath]') as HTMLElement | null) : null;
      if (slotEl) {
        const slotRelPath = slotEl.getAttribute('data-drop-relpath');
        const slotEdge = slotEl.getAttribute('data-drop-edge');
        if (slotRelPath && (slotEdge === 'above' || slotEdge === 'below')) {
          return { relPath: slotRelPath, edge: slotEdge };
        }
      }
      const rowEl = target?.closest ? (target.closest('[data-relpath]') as HTMLElement | null) : null;
      const hoveredRelPath = rowEl?.getAttribute('data-relpath') ?? null;
      if (!rowEl || !hoveredRelPath) return null;

      const rect = rowEl.getBoundingClientRect();
      return resolveDragInsertion({
        draggedRelPath,
        hoveredRelPath,
        relativeY: event.clientY - rect.top,
        rowHeight: rect.height,
        nodeMap: treeNodeMapRef.current,
      });
    };

    const handleDragStart = (event: DragEvent) => {
      const target = event.target as HTMLElement | null;
      const rowEl = target?.closest ? (target.closest('[data-relpath]') as HTMLElement | null) : null;
      const relPath = rowEl?.getAttribute('data-relpath') ?? null;
      if (!relPath) {
        event.preventDefault();
        return;
      }
      event.dataTransfer?.setData('text/plain', relPath);
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setDragImage(dragPreview.getEmptyDragImage(), 0, 0);
      }
      resetDragFeedback();
      draggingRelPathRef.current = relPath;
      setDraggingRelPath(relPath);
      const draggedNode = treeNodeMapRef.current.get(relPath);
      if (draggedNode) {
        dragPreview.show({
          node: draggedNode,
          clientX: event.clientX,
          clientY: event.clientY,
          theme: themeRef.current,
        });
      }
    };

    const handleDragOver = (event: DragEvent) => {
      const draggedRelPath = draggingRelPathRef.current;
      if (!draggedRelPath) return;
      updateAutoScroll(event.clientY);
      const insertion = resolveInsertion(event, draggedRelPath);
      if (!insertion) {
        clearAutoExpand();
        updateDragOverInsertion(null);
        return;
      }
      // Nécessaire pour autoriser le drop (comportement par défaut du
      // navigateur : refuser) — voir MDN sur l'API HTML5 Drag and Drop.
      // Seulement quand la cible est valide : sinon le curseur "refusé" du
      // navigateur sert lui-même d'indication.
      event.preventDefault();
      updateDragOverInsertion(insertion);
      syncAutoExpand(insertion);
    };

    const handleDragLeave = (event: DragEvent) => {
      if (!draggingRelPathRef.current) return;
      const related = event.relatedTarget as Node | null;
      if (related && container.contains(related)) return;
      resetDragFeedback();
    };

    const handleDrop = (event: DragEvent) => {
      void handleDropAsync(event);
    };

    const handleDropAsync = async (event: DragEvent) => {
      const draggedRelPath = draggingRelPathRef.current;
      const insertion = draggedRelPath ? resolveInsertion(event, draggedRelPath) : null;
      dragPreview.hide();
      draggingRelPathRef.current = null;
      setDraggingRelPath(null);
      resetDragFeedback();
      if (!draggedRelPath || !insertion) return;
      event.preventDefault();

      const nodeMap = treeNodeMapRef.current;
      const draggedNode = nodeMap.get(draggedRelPath);
      if (!draggedNode) return;

      if (insertion.edge === 'inside') {
        // Déplacer DANS le dossier ciblé (ou la racine si relPath === '') —
        // même opération que "Déplacer vers…" (performMove). Ne dépend pas de
        // l'ordre de tri : pas de bascule vers le mode "Manuel" ici.
        if (insertion.relPath === '') {
          void performMoveRef.current(draggedNode, undefined);
          return;
        }
        const targetNode = nodeMap.get(insertion.relPath);
        if (!targetNode || targetNode.type !== 'folder') return;
        void performMoveRef.current(draggedNode, targetNode.relPath);
        return;
      }

      const targetNode = nodeMap.get(insertion.relPath);
      if (!targetNode) return;

      const parentRelPath = getParentRelPath(draggedRelPath);
      const siblingNames = getChildrenAt(treeRef.current, parentRelPath).map((n) => n.name);
      const withoutDragged = siblingNames.filter((name) => name !== draggedNode.name);
      const targetIndex = withoutDragged.indexOf(targetNode.name);
      const insertAt = targetIndex === -1 ? withoutDragged.length : targetIndex + (insertion.edge === 'below' ? 1 : 0);
      const reordered = [
        ...withoutDragged.slice(0, insertAt),
        draggedNode.name,
        ...withoutDragged.slice(insertAt),
      ];

      // Application optimiste immédiate de l'ordre affiché avant les écritures
      // disque (préférence + order.json) ; rollback si vault.reorder échoue.
      const prevTree = treeRef.current;
      const optimisticTree = applyOptimisticReorder(prevTree, parentRelPath, reordered);
      if (optimisticTree) {
        treeRef.current = optimisticTree;
        setTree(optimisticTree);
      }

      // Un réordonnancement manuel n'a d'effet visible qu'en mode "Manuel" —
      // bascule automatique attendue AVANT vault.reorder.
      if (fileSortModeRef.current !== 'manual') {
        try {
          await setFileSortMode('manual');
        } catch (error) {
          console.error('[preferences] échec du passage en tri manuel :', error);
        }
      }

      try {
        setTree(await vault.reorder(parentRelPath, reordered));
      } catch (error) {
        if (optimisticTree) {
          treeRef.current = prevTree;
          setTree(prevTree);
        }
        console.error('[vault] échec du réordonnancement :', error);
      }
    };

    const handleDragEnd = () => {
      dragPreview.hide();
      draggingRelPathRef.current = null;
      setDraggingRelPath(null);
      resetDragFeedback();
    };

    const handleWindowDragOver = (event: DragEvent) => {
      if (!draggingRelPathRef.current) return;
      dragPreview.move(event.clientX, event.clientY);
    };

    const handleWindowEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && draggingRelPathRef.current) {
        handleDragEnd();
      }
    };

    container.addEventListener('dragstart', handleDragStart);
    container.addEventListener('dragover', handleDragOver);
    container.addEventListener('dragleave', handleDragLeave);
    container.addEventListener('drop', handleDrop);
    container.addEventListener('dragend', handleDragEnd);
    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('dragend', handleDragEnd);
    window.addEventListener('blur', handleDragEnd);
    window.addEventListener('keydown', handleWindowEscape);
    return () => {
      clearAutoExpand();
      stopAutoScroll();
      dragPreview.destroy();
      container.removeEventListener('dragstart', handleDragStart);
      container.removeEventListener('dragover', handleDragOver);
      container.removeEventListener('dragleave', handleDragLeave);
      container.removeEventListener('drop', handleDrop);
      container.removeEventListener('dragend', handleDragEnd);
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('dragend', handleDragEnd);
      window.removeEventListener('blur', handleDragEnd);
      window.removeEventListener('keydown', handleWindowEscape);
    };
  }, [vault, setTree, setFileSortMode]);

  // Pose l'attribut HTML `draggable` réel sur chaque ligne — react-native-
  // web 0.21 ne transmet PAS les props inconnues comme `draggable` jusqu'au
  // DOM pour Pressable/View (seul `Image` le fait nativement), donc
  // `draggable={...}` passé en prop à VaultTreeView resterait un no-op
  // silencieux sans ceci. Posé impérativement plutôt que par prop, sur
  // tous les `[data-relpath]` du conteneur, à chaque fois que la liste ou
  // la ligne en cours de renommage change. TOUJOURS activé, quel que soit
  // Paramètres → Gestion des fichiers et des liens → "Ordre des fichiers" —
  // un dépôt qui aboutit bascule lui-même le tri sur "Manuel" (voir
  // handleDrop ci-dessus).
  useEffect(() => {
    // Attribut `draggable` des lignes = DOM web uniquement (même raison que
    // le glisser-déposer ci-dessus).
    if (Platform.OS !== 'web') return;
    const container = listAreaRef.current as unknown as HTMLElement | null;
    if (!container) return;
    const rows = container.querySelectorAll<HTMLElement>('[data-relpath]');
    rows.forEach((row) => {
      const relPath = row.getAttribute('data-relpath');
      row.draggable = relPath !== renamingRelPath;
    });
  }, [tree, renamingRelPath, collapsedPaths]);

//////// 6. Sauvegarde, formatage, liens et pièces jointes /////////////////

  const scheduleSave = useCallback(
    () => {
      const scheduledNote = activeNoteRef.current;
      if (!vault || !scheduledNote) return;
      const targetRelPath = scheduledNote.relPath;
      const targetKind = scheduledNote.kind;
      // PAS de setStatus('saving') ici : cette fonction tourne à CHAQUE
      // frappe, et un setState supplémentaire = un re-render complet de
      // NotesScreen par caractère. Le statut passe à "saving" dans le timer.
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        saveTimer.current = null;
        const run = (async () => {
          try {
            // La note a été quittée pendant les 600 ms (openNote a flushé
            // elle-même), son propriétaire ne correspond plus, ou elle est en
            // cours de renommage : abandonner plutôt que mélanger/recréer.
            const writable = () =>
              canWriteOwnedSave({
                targetPath: targetRelPath,
                activePath: activeNoteRef.current?.relPath,
                ownerPath: contentOwnerRef.current,
                changing: changingPathsRef.current,
              });
            if (!writable()) return;
            setStatus('saving');
            // Texte lu au MOMENT de l'exécution (pas au schedule) : une
            // frappe arrivée entre les deux doit être incluse.
            const finalText = await materializeTimestamps(targetRelPath, contentRef.current, targetKind);
            // Revérifié APRÈS l'attente : un renommage ou changement de note a
            // pu démarrer pendant materializeTimestamps.
            if (!writable()) return;
            noteOwnEdit(targetRelPath);
            await vault.writeNote(targetRelPath, finalText);
            setStatus('saved');
          } catch (error) {
            console.error('[vault] échec de sauvegarde :', error);
            setStatus('error');
          }
        })();
        saveInFlightRef.current = run;
        void run.finally(() => {
          if (saveInFlightRef.current === run) saveInFlightRef.current = null;
        });
      }, AUTOSAVE_DELAY_MS);
    },
    [vault, materializeTimestamps],
  );

  // useCallback (pas une simple flèche) : dépendre de showEditorActionsMenu
  // ci-dessous — une fonction recréée à chaque rendu aurait fait tourner ce
  // callback à chaque frappe (react-hooks/exhaustive-deps).
  const handleChangeContent = useCallback(
    (text: string) => {
      setContent(text);
      scheduleSave();
    },
    [scheduleSave, setContent],
  );
  // Frappe dans l'éditeur Markdown (Source) : publication regroupée sur
  // desktop (typeContent) — la sauvegarde lit contentRef, toujours à jour.
  const handleTypeContent = useCallback(
    (text: string) => {
      typeContent(text);
      scheduleSave();
    },
    [scheduleSave, typeContent],
  );

  // Menu « ⋯ » de l'en-tête de l'éditeur (bouton rendu plus bas) — mêmes
  // actions que le clic droit sur la ligne de la note dans l'arbre
  // (showContextMenuFor), mais accessibles sans aller la retrouver dans
  // l'explorateur. ICI (et pas plus haut) car il appelle handleChangeContent
  // (« ✨ Formater la note ») — déclaré const plus haut dans le composant,
  // l'utiliser avant sa déclaration relevait à la fois du TDZ et de la
  // règle react-hooks du compilateur.
  // « ✨ Formater le fichier » (Paramètres → Formatage, lib/editor/
  // formatter.ts). Dans l'éditeur ouvert : changement MINIMAL dispatché
  // dans CodeMirror (desktop : EditorView ; Android : pont WebView) —
  // curseur conservé, annulable par Ctrl+Z / ↶. Sans éditeur (Aperçu) :
  // le contenu est remplacé. Regex personnalisée invalide : signalée, les
  // autres règles s'appliquent quand même.
  const formatActiveFile = useCallback(() => {
    if (!activeNote || activeNote.kind !== 'markdown') return;
    const settings = normalizeFormattingSettings(preferences.formatting);
    const { text: formatted, errors } = formatMarkdown(contentRef.current, settings);
    if (errors.length) {
      setWikilinkNotice(
        `Formatage : ${errors.length} règle(s) ignorée(s) — ${errors.map((e) => `« ${e.name} » : ${e.message}`).join(' ; ')}`,
      );
    }
    const view = viewRef.current;
    if (view) {
      const doc = view.state.doc.toString();
      const change = minimalChange(doc, formatMarkdown(doc, settings).text);
      if (change) view.dispatch({ changes: change });
      view.focus();
      return;
    }
    if (nativeEditorCommandRef.current) {
      nativeEditorCommandRef.current({ kind: 'formatDoc', settings });
      return;
    }
    if (formatted !== contentRef.current) handleChangeContent(formatted);
  }, [activeNote, preferences.formatting, handleChangeContent]);
  // Lus par le raccourci Ctrl+S (écouteur global) sans le réenregistrer.
  const formatActiveFileRef = useRef<(() => void) | null>(null);
  const formatOnSaveRef = useRef(false);
  useEffect(() => {
    formatActiveFileRef.current = formatActiveFile;
    formatOnSaveRef.current = normalizeFormattingSettings(preferences.formatting).formatOnSave;
  }, [formatActiveFile, preferences.formatting]);

  const showEditorActionsMenu = useCallback(() => {
    if (!activeNote) return;
    const node: VaultTreeNode = { type: 'note', ...activeNote };
    void presentMenu(node.name, [
      { id: 'rename', label: 'Renommer' },
      { id: 'move', label: 'Déplacer vers…' },
      { id: 'edit-path', label: 'Modifier le chemin' },
      { id: 'duplicate', label: 'Dupliquer' },
      { id: 'lint-note', label: '✨ Formater le fichier' },
      {
        id: 'toggle-favorite',
        label: preferences.favoriteRelPaths.includes(node.relPath)
          ? 'Retirer des favoris'
          : 'Ajouter aux favoris',
      },
      aiLockMenuItem(node.relPath, aiLockedPaths),
      { id: 'delete', label: 'Supprimer' },
    ]).then((choice) => {
      if (choice === 'rename') renameActiveNoteFromEditorMenu();
      if (choice === 'move') startMove(node);
      if (choice === 'edit-path') startEditPath(node);
      if (choice === 'duplicate') void handleDuplicateNode(node);
      if (choice === 'lint-note') formatActiveFile();
      if (choice === 'toggle-favorite') void toggleFavorite(node.relPath);
      if (choice === 'toggle-ai-lock') void toggleAiLock(node.relPath);
      if (choice === 'delete') void handleDeleteNode(node);
    });
  }, [
    presentMenu,
    activeNote,
    preferences.favoriteRelPaths,
    renameActiveNoteFromEditorMenu,
    startMove,
    startEditPath,
    handleDuplicateNode,
    toggleFavorite,
    aiLockedPaths,
    toggleAiLock,
    handleDeleteNode,
    formatActiveFile,
  ]);


  // Sauvegarde immédiate (Ctrl/Cmd+S) : court-circuite le debounce de
  // scheduleSave plutôt que d'attendre AUTOSAVE_DELAY_MS — l'autosave existe
  // déjà pour ne rien perdre, mais un raccourci "Enregistrer" qui attend
  // quand même 600ms avant d'écrire donnerait l'impression de ne rien faire.
  const flushSave = useCallback(() => {
    const currentNote = activeNoteRef.current;
    if (!vault || !currentNote) return;
    const targetRelPath = currentNote.relPath;
    const targetKind = currentNote.kind;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const writable = () =>
      canWriteOwnedSave({
        targetPath: targetRelPath,
        activePath: activeNoteRef.current?.relPath,
        ownerPath: contentOwnerRef.current,
        changing: changingPathsRef.current,
      });
    if (!writable()) return;
    setStatus('saving');
    const run = (async () => {
      try {
        if (!writable()) return;
        const finalText = await materializeTimestamps(targetRelPath, contentRef.current, targetKind);
        if (!writable()) return;
        noteOwnEdit(targetRelPath);
        await vault.writeNote(targetRelPath, finalText);
        setStatus('saved');
        await refreshTree();
      } catch (error) {
        console.error('[vault] échec de sauvegarde immédiate (Ctrl+S) :', error);
        setStatus('error');
      }
    })();
    saveInFlightRef.current = run;
    void run.finally(() => {
      if (saveInFlightRef.current === run) saveInFlightRef.current = null;
    });
  }, [vault, refreshTree, materializeTimestamps]);

  // Bouton/geste retour Android, dans l'ordre (lib/ui/backStack.ts) :
  // menus/panneaux → [section, App.tsx] → fichier précédent → explorateur
  // → [quitter, App.tsx]. Les Modal (menus, dialogues, recherche, popover
  // de la barre d'outils) se ferment d'elles-mêmes via onRequestClose.
  // Sur mobile, la recherche vit dans le tiroir explorateur : le retour
  // ne la ferme que si ce tiroir est visible (sinon il ramène d'abord
  // à l'explorateur, comme avant).
  const searchVisible = searchOpen && (!isNativeLayout || pagerPage === 0);
  const overlayOpen =
    searchVisible || renamingRelPath !== null || sidebarOpen || selectedRelPaths.size > 0 || previewFolderRelPath !== null;
  useBackHandler(
    BACK_PRIORITY.OVERLAY,
    () => {
      if (searchOpen) {
        setSearchOpen(false);
      } else if (renamingRelPath !== null) cancelRename();
      else if (sidebarOpen) setSidebarOpen(false);
      else if (selectedRelPaths.size > 0) setSelectedRelPaths(new Set());
      else if (previewFolderRelPath !== null) setPreviewFolderRelPath(null);
      else return false;
      return true;
    },
    overlayOpen,
  );
  const editorShown = isNativeLayout && pagerPage === 1;
  useBackHandler(
    BACK_PRIORITY.HISTORY,
    () => {
      const { target, history } = popNoteHistory(noteHistory, activeNoteRef.current?.relPath ?? null, (relPath) => {
        const node = findNodeByPath(treeRef.current, relPath);
        return Boolean(node && node.type === 'note');
      });
      setNoteHistory(history);
      const node = target ? findNodeByPath(treeRef.current, target) : null;
      if (!node || node.type !== 'note') return false;
      // openNote flushe la sauvegarde en attente de la note quittée.
      navigatingBackRef.current = true;
      void openNote(node);
      return true;
    },
    editorShown && noteHistory.length > 0,
  );
  useBackHandler(
    BACK_PRIORITY.EXPLORER,
    () => {
      showExplorer();
      return true;
    },
    editorShown,
  );
  // Avant de quitter (ou de changer de section) : rien de non sauvegardé.
  // Ne consomme jamais l'appui.
  useBackHandler(BACK_PRIORITY.SAVE, () => {
    if (saveTimer.current) flushSave();
    return false;
  });
  // Idem quand l'app passe en arrière-plan (retour qui quitte, bouton
  // accueil) : la sauvegarde débouncée de 600 ms pourrait ne jamais partir.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background' && saveTimer.current) flushSave();
    });
    return () => subscription.remove();
  }, [flushSave]);

  // Raccourcis clavier globaux (Ctrl sur Windows/Linux, Cmd sur macOS) —
  // Ctrl/Cmd+S force la sauvegarde immédiate, Ctrl/Cmd+N crée une nouvelle
  // note (même emplacement par défaut que le bouton "+ Nouvelle note").
  // Ctrl/Cmd+W ferme l'onglet actif, Ctrl/Cmd+Tab / Ctrl/Cmd+Shift+Tab
  // naviguent entre les onglets. Menu Electron désactivé
  // (Menu.setApplicationMenu(null), voir main.ts) : aucun accélérateur ne
  // court-circuite ces touches côté main process, et Ctrl+W n'a pas
  // d'action par défaut dans un BrowserWindow. Ctrl/Cmd+K (palette/
  // recherche globale) vit dans AppShell.tsx, pas ici. La recherche DANS
  // la note (Ctrl/Cmd+F) vit dans MdxEditor.tsx (keymap CodeMirror).
  // Web/Electron uniquement — `typeof window` ne suffit pas : window existe
  // sous Hermes natif mais addEventListener n'y est pas une fonction (crash
  // au démarrage). Garde Platform.OS.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && cutClipboardRef.current && !isEditableTarget(document.activeElement as HTMLElement | null)) {
        setCutClipboardState(null);
        return;
      }
      const overrides = preferences.shortcutOverrides;
      if (matchesShortcut(event, 'app.save', overrides)) {
        event.preventDefault();
        if (formatOnSaveRef.current) formatActiveFileRef.current?.();
        flushSave();
        return;
      }
      if (matchesShortcut(event, 'app.newNote', overrides)) {
        event.preventDefault();
        void handleCreateNote();
        return;
      }
      if (matchesShortcut(event, 'app.closeTab', overrides)) {
        event.preventDefault();
        if (activeNoteRef.current) closeTab(activeNoteRef.current.relPath);
        return;
      }
      if (matchesShortcut(event, 'app.prevTab', overrides)) {
        event.preventDefault();
        cycleOpenTabs(-1);
        return;
      }
      if (matchesShortcut(event, 'app.nextTab', overrides)) {
        event.preventDefault();
        cycleOpenTabs(1);
        return;
      }
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (key === 'x' || key === 'v') {
        const explorerContainer = listAreaRef.current as unknown as HTMLElement | null;
        const activeEl = document.activeElement as HTMLElement | null;
        if (!canHandleExplorerClipboardShortcut(activeEl, explorerContainer)) return;
        const focusedRow = activeEl?.closest ? (activeEl.closest('[data-relpath]') as HTMLElement | null) : null;
        const focusedRelPath = focusedRow?.getAttribute('data-relpath') ?? null;
        const focusedNode = focusedRelPath ? treeNodeMapRef.current.get(focusedRelPath) ?? null : null;
        if (key === 'x' && focusedNode) {
          event.preventDefault();
          handleCutNode(focusedNode);
        } else if (key === 'v' && cutClipboardRef.current) {
          event.preventDefault();
          void handlePasteAt(focusedNode);
        }
        return;
      }
      // Ctrl+S, Ctrl+N, Ctrl+W et Ctrl+Tab passent par le registre ci-dessus.
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [flushSave, handleCreateNote, closeTab, cycleOpenTabs, handleCutNode, handlePasteAt, preferences.shortcutOverrides]);

  // Dernier filet pour la même fenêtre de debouncing : fermer la fenêtre
  // dans les 600 ms suivant une frappe perdait la frappe silencieusement.
  // Best-effort assumé — ipcRenderer.invoke est asynchrone et le renderer
  // peut être détruit avant la résolution, mais le message est déjà parti
  // au main process, qui termine l'écriture de son côté.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const handleBeforeUnload = () => {
      const note = activeNoteRef.current;
      if (!saveTimer.current || !note || contentOwnerRef.current !== note.relPath) return;
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
      void vault?.writeNote(note.relPath, contentRef.current).catch(() => undefined);
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [vault]);

  // Le bloc "Propriétés" (PropertiesBlock.tsx) affiche déjà le frontmatter
  // de façon structurée en mode Intermédiaire/Aperçu — sans ce retrait, le
  // bloc YAML brut ("---\ncreated: ...\n---") apparaîtrait EN PLUS, en texte
  // littéral, juste en dessous (vu en titre setext gras souligné) : deux
  // représentations de la même donnée à l'écran. En mode Source, `content`
  // reste inchangé (le YAML brut redevient la seule représentation,
  // directement éditable).
  // ⚠️ TOUS les éditeurs du mode Intermédiaire reçoivent `bodyOnly` et
  // écrivent par `handleChangeBody` — y compris la WebView Android
  // (MdxEditorWeb). Le correctif d'août 2026 (c48dacc) ne visait que
  // l'éditeur web/desktop ; la branche Android ajoutée en v0.4.42 recevait
  // de nouveau `content` complet, d'où le doublon revenu sur téléphone
  // (rapporté le 2026-11-14).
  const bodyOnly = useMemo(() => splitFrontmatter(content).body, [content]);
  // Guide des supertags pour l'Assistant : tags lus dans l'INDEX (mis à jour
  // à la sauvegarde), pas à chaque frappe ; joint seulement avec la note.
  // Abonnement ÉTROIT (tags de la seule note ouverte, useNoteTagsKey) : un
  // abonnement à tout l'index redessinait cet écran entier à chaque
  // publication (jusqu'à 4 fois par seconde pendant une indexation, ex.
  // après la première synchro, une minute après l'ouverture).
  const { file: supertagsForGuide } = useSupertags();
  const activeRelPath = activeNote?.relPath;
  const guideTagsKey = useNoteTagsKey(activeRelPath);
  // Version texte des blocs calculés (123-rendu) : sur CLIC (⟳) seulement.
  // Une version retouchée à la main n'est jamais écrasée sans choix.
  const [renduState, setRenduState] = useState<{ relPath: string; blocks: ReadonlySet<number> } | null>(null);
  const renduEdited = renduState && renduState.relPath === activeRelPath ? renduState.blocks : null;
  const applyRendus = useCallback(
    (opts: { force?: ReadonlySet<number>; keep?: ReadonlySet<number> }) => {
      const relPath = activeNoteRef.current?.relPath;
      if (!relPath) return;
      const full = contentRef.current;
      const { body } = splitFrontmatter(full);
      const offset = full.length - body.length;
      const shift = (s?: ReadonlySet<number>) => (s ? new Set([...s].map((n) => n + offset)) : undefined);
      const res = refreshRendus(full, { relPath, body }, { force: shift(opts.force), keep: shift(opts.keep) });
      const edited = res.reports.filter((r) => r.state === 'edited').map((r) => r.blockStart - offset);
      setRenduState(edited.length > 0 ? { relPath, blocks: new Set(edited) } : null);
      if (res.text !== null) handleChangeContent(res.text);
    },
    [handleChangeContent],
  );
  const renduActions = useMemo(
    () => ({
      edited: !!renduEdited,
      onRefresh: () => applyRendus({}),
      onResolve: (choice: 'replace' | 'keep') => applyRendus(choice === 'replace' ? { force: renduEdited ?? undefined } : { keep: renduEdited ?? undefined }),
    }),
    [renduEdited, applyRendus],
  );
  const aiGuide = useMemo(() => {
    if (!guideTagsKey) return '';
    try {
      return supertagGuide(supertagsForGuide.supertags, guideTagsKey.split(NOTE_TAGS_SEPARATOR));
    } catch (error) {
      // Fonction secondaire : jamais de quoi faire tomber l'écran Notes.
      console.error('[supertags] guide de l’Assistant indisponible :', error);
      return '';
    }
  }, [guideTagsKey, supertagsForGuide]);
  // Compteur mots/caractères (barre bas d'éditeur, markdown uniquement) —
  // compté sur le CORPS (frontmatter exclu) quel que soit le mode
  // d'affichage : c'est le texte lu/écrit qui compte, pas la config YAML.
  // DÉBOUNCÉ (400 ms) : le comptage est linéaire sur TOUT le corps —
  // négligeable sur une note normale, catastrophique sur une note géante.
  // Un retard sur l'affichage du compteur est invisible ; un gel par
  // frappe ne l'est pas.
  const [wordStats, setWordStats] = useState({ words: 0, characters: 0 });
  useEffect(() => {
    const timer = setTimeout(() => {
      setWordStats({ words: countWords(bodyOnly), characters: countCharacters(bodyOnly) });
    }, 400);
    return () => clearTimeout(timer);
  }, [bodyOnly]);
  // Recompose bloc BRUT + nouveau corps (joinFrontmatter : aucun re-dump
  // YAML, le frontmatter du fichier reste identique à l'octet près). Mise à
  // jour FONCTIONNELLE : le bloc est lu dans le state le plus récent, pas
  // dans la closure du rendu — un `change` throttlé de la WebView qui arrive
  // juste après une édition de la carte Propriétés n'écrase donc pas
  // celle-ci. scheduleSave lit contentRef au déclenchement du minuteur.
  const handleChangeBody = useCallback(
    (newBody: string) => {
      // Base = contentRef (pas l'état, qui peut attendre sa publication).
      typeContent(joinFrontmatter(splitFrontmatter(contentRef.current).block, newBody));
      scheduleSave();
    },
    [scheduleSave, typeContent],
  );

  // Dispatché directement sur l'EditorView (pas de setContent/scheduleSave
  // ici) : le changement + la nouvelle sélection partent dans UNE seule
  // transaction CodeMirror, et c'est le `onChange` de MdxEditor (déclenché
  // par cette transaction comme par une frappe normale) qui met à jour le
  // state React — une seule voie de synchronisation, pas deux à maintenir
  // en parallèle.
  const applyFormatting = (run: (text: string, selection: Selection) => FormattingResult) => {
    const view = viewRef.current;
    if (!view) return;
    const sel = view.state.selection.main;
    const result = run(view.state.doc.toString(), { start: sel.from, end: sel.to });
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: result.text },
      selection: { anchor: result.selection.start, head: result.selection.end },
    });
    view.focus();
  };

  // Insertion d'une proposition de l’Assistant au curseur — uniquement sur clic
  // (« Insérer dans la note »). Même chemin que l'insertion d'un modèle.
  const insertAiText = (text: string) => {
    const view = viewRef.current;
    if (!view) {
      if (nativeEditorCommandRef.current) {
        nativeEditorCommandRef.current({ kind: 'insert', text });
        return;
      }
      setWikilinkNotice("L'insertion se fait depuis un éditeur Source ou Intermédiaire.");
      return;
    }
    const sel = view.state.selection.main;
    const doc = view.state.doc.toString();
    view.dispatch({
      changes: { from: 0, to: doc.length, insert: doc.slice(0, sel.from) + text + doc.slice(sel.to) },
      selection: { anchor: sel.from + text.length },
    });
    view.focus();
  };

  const openAiPanel = useCallback(() => {
    if (isNativeLayout) setAiSheetOpen(true);
    else {
      setSidebarTab('assistant');
      setSidebarOpen(true);
    }
  }, [isNativeLayout]);

  const analysisAbortRef = useRef<AbortController | null>(null);
  const [analyzingNote, setAnalyzingNote] = useState(false);
  const aiAccess = canRequestAiAnalysis(
    normalizeAiGateway(preferences.aiGateway),
    aiLockedPaths,
    activeNote?.relPath,
  );

  const requestAiAnalysis = async () => {
    if (analyzingNote) {
      analysisAbortRef.current?.abort();
      return;
    }
    if (aiAccess.ok === false) {
      notify({ type: 'warning', message: aiAccess.reason });
      return;
    }
    if (!activeNote) return;
    const gateway = normalizeAiGateway(preferences.aiGateway);
    const chat = resolveActiveAiChat(normalizeAiChat(preferences.aiChat), await loadGeminiProfile());
    const ctrl = new AbortController();
    analysisAbortRef.current = ctrl;
    setAnalyzingNote(true);
    try {
      const vaultAi = createRendererAiVault(async () => ({ settings: gateway, locked: aiLockedPaths }), chat.name);
      const result = await runAiTurn({
        settings: chat,
        gateway,
        history: [],
        userText: AI_ANALYZE_PROMPT,
        includeNote: true,
        note: { relPath: activeNote.relPath, name: activeNote.name, content: bodyOnly },
        http: resolveAiHttp(),
        vault: vaultAi,
        signal: ctrl.signal,
        // L'ampoule analyse la note ouverte : pas d'outils, de web ni de
        // réflexion (rapide, locale, format de réponse prévisible).
        useTools: false,
        allowExtras: false,
      });
      if (ctrl.signal.aborted) return;
      const toasts = aiAnalysisToasts(parseAiAnalysis(result.content));
      if (toasts.length === 0) {
        notify({ type: 'info', message: `${assistantSubject(chat.name)} n’a pas proposé d’amélioration.` });
        return;
      }
      toasts.forEach((toast, i) => {
        notify({
          type: 'info',
          key: `assistant-suggestion:${Date.now()}:${i}`,
          message: toast.message,
          duration: 0,
          action: { kind: 'assistant-suggestion', body: toast.body },
        });
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!/interrompue|Aborted/i.test(message)) notify({ type: 'error', message });
    } finally {
      if (analysisAbortRef.current === ctrl) analysisAbortRef.current = null;
      setAnalyzingNote(false);
    }
  };

  useEffect(() => {
    setToastActionHandler((action) => {
      if (action.kind !== 'assistant-suggestion') return;
      queueAiSuggestion(action.body);
      openAiPanel();
    });
    return () => setToastActionHandler(null);
  }, [openAiPanel]);

  // Clic sur un [[lien interne]] (voir NoteRenderer.tsx) — résout par NOM
  // de note (comme Obsidian, insensible à la casse) ou par chemin quand le
  // lien en porte un, alias et ancre ignorés (resolveWikilink). Si la cible
  // n'existe pas encore, la crée avant de l'ouvrir par défaut (façon
  // Obsidian : un lien vers une note absente n'est pas une impasse) — sauf
  // si Paramètres → Gestion des fichiers et des liens →
  // "autoCreateWikilinkTarget" a été désactivé, auquel cas le clic se
  // contente de prévenir plutôt que de créer silencieusement.
  const handleOpenWikilink = useCallback(
    async (target: string) => {
      if (!vault) return;
      setWikilinkNotice(null);
      try {
        // Même résolution que le style « non résolu » des pastilles (alias,
        // ancre, extension, chemin, casse) — lib/notes/wikilinkResolution.ts.
        const existing = resolveWikilink(target, flattenNotes(tree), activeNoteRef.current?.relPath);
        if (existing === 'self') return;
        if (existing) {
          await openNote(existing);
          return;
        }
        if (!preferences.autoCreateWikilinkTarget) {
          setWikilinkNotice(
            `Aucune note « ${target} » — création automatique désactivée (Paramètres → Gestion des fichiers et des liens).`,
          );
          return;
        }
        await createNoteFromLink(target);
      } catch (error) {
        console.error('[vault] échec de l’ouverture du lien interne :', error);
      }
    },
    [vault, tree, openNote, preferences.autoCreateWikilinkTarget, createNoteFromLink],
  );

  // [[Lien]] venu d'un autre écran : attend que l'arborescence soit chargée
  // (sinon une note existante serait recréée), puis passe par le même
  // chemin qu'un clic de lien.
  useEffect(() => {
    if (!pendingOpenWikilink || !vault || tree.length === 0) return;
    const target = pendingOpenWikilink;
    void Promise.resolve().then(() => {
      onOpenedPendingWikilink?.();
      return handleOpenWikilink(target);
    });
  }, [pendingOpenWikilink, vault, tree.length, handleOpenWikilink, onOpenedPendingWikilink]);

  // Ouvre une note par relPath — utilisé par CanvasEditor quand on clique
  // une carte-note (voir CanvasEditor.tsx, prop `onOpenNote`). Relit
  // l'arborescence courante en state (contrairement au mécanisme
  // `pendingOpenRelPath` d'App.tsx, réservé aux ouvertures venant d'un AUTRE
  // écran) : Canvas est maintenant embarqué ici même, pas besoin de
  // rebasculer d'onglet.
  const revealSearchOffset = useCallback((relPath: string, offset: number) => {
    const pos = Math.max(0, offset);
    const view = viewRef.current;
    if (view) {
      const clamped = Math.min(pos, view.state.doc.length);
      view.dispatch({
        selection: { anchor: clamped, head: clamped },
        scrollIntoView: true,
      });
      view.focus();
      return true;
    }
    if (nativeEditorCommandRef.current) {
      nativeEditorCommandRef.current({ kind: 'select', from: pos, to: pos });
      return true;
    }
    return false;
  }, []);

  const openNoteByRelPath = useCallback(
    (relPath: string, offset?: number) => {
      if (offset !== undefined) pendingRevealRef.current = { relPath, offset };
      const found = findNodeByPath(tree, relPath);
      if (found && found.type === 'note') {
        void Promise.resolve(openNote(found)).finally(() => {
          const pending = pendingRevealRef.current;
          if (!pending || pending.relPath !== relPath) return;
          const tryReveal = () => {
            if (pendingRevealRef.current?.relPath !== relPath) return;
            if (revealSearchOffset(relPath, pending.offset)) pendingRevealRef.current = null;
          };
          requestAnimationFrame(() => {
            tryReveal();
            if (pendingRevealRef.current?.relPath === relPath) setTimeout(tryReveal, 250);
          });
        });
      }
      revealEditor();
    },
    [tree, openNote, revealSearchOffset, revealEditor],
  );

  // "📎 Joindre un fichier" — importe le fichier choisi dans
  // `attachments/` (voir vault:import-attachment) et insère la syntaxe
  // d'embed `![[nom]]` à la position du curseur, même mécanique que
  // applyFormatting.
  // Fichier collé / glissé dans l'éditeur Android (MdxEditorWeb →
  // lib/editor/attachmentPaste.ts) : même copie que le bouton 📎.
  const importAttachmentFile = useCallback(
    async (file: { name: string; base64: string; mimeType?: string }): Promise<string | null> => {
      if (!vault?.importAttachmentData) return null;
      setAttachmentError(null);
      try {
        const result = await vault.importAttachmentData(file.name, file.base64, file.mimeType);
        void refreshTree();
        return result.name;
      } catch (error) {
        console.error('[vault] échec de la copie de la pièce jointe :', error);
        setAttachmentError(errorMessage(error));
        return null;
      }
    },
    [vault, refreshTree],
  );

  const handleInsertAttachment = useCallback(async () => {
    if (!vault || !activeNote) return;
    setAttachmentError(null);
    try {
      const result = await vault.importAttachment();
      if (!result) return; // dialogue annulé
      // Le fichier est dans `<attachmentsFolder>/` : l'explorateur le
      // montre, et `![[nom]]` s'y résout (embedResolution, toutes plateformes).
      void refreshTree();
      const embed = attachmentEmbed(result.name);
      const view = viewRef.current;
      if (view) {
        const sel = view.state.selection.main;
        const newText = view.state.doc.toString().slice(0, sel.from) + embed + view.state.doc.toString().slice(sel.to);
        const cursor = sel.from + embed.length;
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: newText },
          selection: { anchor: cursor, head: cursor },
        });
        view.focus();
      } else if (nativeEditorCommandRef.current) {
        // Natif : inséré au curseur dans l'éditeur WebView.
        nativeEditorCommandRef.current({ kind: 'insert', text: embed });
      } else {
        const newText = `${contentRef.current}${embed}`;
        setContent(newText);
        scheduleSave();
      }
    } catch (error) {
      console.error('[vault] échec de l’import de la pièce jointe :', error);
      setAttachmentError(errorMessage(error));
    }
  }, [vault, activeNote, scheduleSave, refreshTree, setContent]);

  // Commandes slash (lib/editor/slashMenu.ts) : les actions de l'appli du
  // menu — mêmes fonctions que les boutons Pièce jointe / Modèle / Formater
  // de la barre d'outils — et l'explication quand le bouton « / » est
  // pressé dans un code, un lien ou une URL.
  const runSlashApp = useCallback(
    (id: 'attach' | 'template' | 'lint') => {
      if (id === 'template') showTemplateMenu();
      else if (id === 'lint') formatActiveFile();
      else void handleInsertAttachment();
    },
    [showTemplateMenu, formatActiveFile, handleInsertAttachment],
  );
  const notifySlashBlocked = useCallback(() => {
    setWikilinkNotice('Les commandes slash ne s’ouvrent pas dans un bloc de code, un lien ou une URL.');
  }, []);


//////// 7. Favoris, multi-sélection et vue Tags ///////////////////////////

  // Résout chaque relPath favori (préférence app-level, voir
  // PreferencesContext.tsx) en son nœud RÉEL dans l'arbre courant — un
  // chemin qui ne correspond plus à rien (note renommée/déplacée/supprimée
  // depuis qu'elle a été mise en favori) est ignoré silencieusement plutôt
  // que de planter ou d'afficher une ligne fantôme.
  const favoriteNotes = useMemo(() => {
    const notes: VaultNoteNode[] = [];
    for (const relPath of preferences.favoriteRelPaths) {
      const found = findNodeByPath(tree, relPath);
      if (found && found.type === 'note') notes.push(found);
    }
    return notes;
  }, [preferences.favoriteRelPaths, tree]);


  // Les relPaths des onglets n'ont ni nom ni kind : chaque onglet est
  // re-résolu dans l'arbre (même logique que favoriteNotes ci-dessus). Un
  // chemin devenu obsolète disparaît de la BARRE mais reste dans la liste
  // persistée jusqu'au prochain applyOpenTabs (la restauration au
  // changement de coffre le purge aussi) — jamais de ligne fantôme.
  const openTabs = useMemo(() => {
    const nodes: VaultNoteNode[] = [];
    const exists = (relPath: string) => findNodeByPath(tree, relPath)?.type === 'note';
    for (const relPath of visibleOpenTabs(openTabRelPaths, exists)) {
      const found = findNodeByPath(tree, relPath);
      if (found && found.type === 'note') nodes.push(found);
    }
    return nodes;
  }, [openTabRelPaths, tree]);

  // Barre d'onglets défilable : l'onglet actif est amené dans la vue ; sur
  // mobile, le pager explorateur/éditeur (lui aussi horizontal) est coupé
  // tant que le doigt est sur la barre — sinon il volait le geste et les
  // onglets restaient coupés à droite, impossibles à faire défiler.
  const tabScrollRef = useRef<ScrollView>(null);
  const tabLayouts = useRef(new Map<string, { x: number; width: number }>());
  const tabScroll = useRef({ offset: 0, viewport: 0 });
  const [tabsTouched, setTabsTouched] = useState(false);
  // Barre d'outils touchée : même verrou que les onglets (voir pagerGesture.tsx).
  const [toolbarTouched, setToolbarTouched] = useState(false);
  const pagerGestureLock = useMemo(
    () => ({ lock: () => setToolbarTouched(true), unlock: () => setToolbarTouched(false) }),
    [],
  );
  const activeTabRelPath = activeNote?.relPath ?? null;
  const revealActiveTab = useCallback(() => {
    if (!activeTabRelPath) return;
    const layout = tabLayouts.current.get(activeTabRelPath);
    if (!layout) return;
    const next = tabScrollOffset(layout, tabScroll.current.offset, tabScroll.current.viewport);
    if (next !== null) tabScrollRef.current?.scrollTo({ x: next, animated: true });
  }, [activeTabRelPath]);
  useEffect(() => {
    revealActiveTab();
  }, [revealActiveTab, openTabs]);


  // Reçoit tous les clics sur une ligne NOTE de l'explorateur (voir
  // VaultTreeView.tsx, prop `onOpenNote`) — les dossiers restent gérés à
  // part (toggle du repli) et ne passent jamais par ici. Ctrl/Cmd+clic
  // bascule la ligne dans la sélection SANS ouvrir la note ; Shift+clic
  // étend la sélection depuis `lastClickedRelPath` (le dernier élément
  // cliqué, PAS le début de la sélection courante) jusqu'à la ligne
  // cliquée, dans l'ordre d'affichage APLATI et VISIBLE de l'arbre
  // (flattenVisibleNotes — dossiers repliés exclus, comme ce que
  // l'utilisatrice voit réellement à l'écran) ; un clic simple sans
  // modificateur vide la sélection multiple et ouvre la note normalement
  // (comportement inchangé pour qui n'utilise jamais la multi-sélection).
  const handleRowPress = useCallback(
    (node: VaultNoteNode, modifiers: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
      if (modifiers.ctrlKey || modifiers.metaKey) {
        setSelectedRelPaths((prev) => {
          const next = new Set(prev);
          if (next.has(node.relPath)) next.delete(node.relPath);
          else next.add(node.relPath);
          return next;
        });
        setLastClickedRelPath(node.relPath);
        return;
      }

      if (modifiers.shiftKey && lastClickedRelPath) {
        const visible = flattenVisibleNotes(tree, collapsedPaths);
        const fromIndex = visible.findIndex((n) => n.relPath === lastClickedRelPath);
        const toIndex = visible.findIndex((n) => n.relPath === node.relPath);
        if (fromIndex !== -1 && toIndex !== -1) {
          const [start, end] = fromIndex < toIndex ? [fromIndex, toIndex] : [toIndex, fromIndex];
          setSelectedRelPaths(new Set(visible.slice(start, end + 1).map((n) => n.relPath)));
        } else {
          // L'un des deux repères a disparu de la vue actuelle (dossier
          // replié entre-temps) — repli sur une sélection d'un seul élément
          // plutôt que planter ou étendre sur une plage incohérente.
          setSelectedRelPaths(new Set([node.relPath]));
        }
        setLastClickedRelPath(node.relPath);
        return;
      }

      setSelectedRelPaths(new Set());
      setLastClickedRelPath(node.relPath);
      void openNote(node);
      revealEditor();
    },
    [tree, collapsedPaths, lastClickedRelPath, openNote, revealEditor],
  );

  // Changer de coffre invalide toute sélection en cours — les relPaths
  // n'ont plus aucun sens dans le nouveau vault. Réagit à un changement
  // d'état EXTERNE (coffre actif, voir VaultsContext), pas un état
  // dérivable pendant le rendu : c'est exactement le rôle d'un effet (même
  // exception que l'effet de révélation de la note active plus haut).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedRelPaths(new Set());
    setLastClickedRelPath(null);
  }, [vaultPath]);

  // "Déplacer…" de la barre d'actions groupées — MoveDialog en mode multi
  // (voir sa prop `multiCount`), déplace chaque relPath sélectionné
  // séquentiellement vers LA MÊME destination choisie (réutilise
  // `vault.move`, comme `performMove` ci-dessus mais sans son
  // `refreshTree()` à chaque itération — un seul rafraîchissement à la fin
  // suffit pour un lot). Même mise à jour de `activeNote` que `performMove`
  // si l'un des éléments déplacés est (ou contient) la note ouverte.
  const submitBulkMove = useCallback(
    async (destinationRelPath?: string) => {
      if (!vault) return;
      const relPaths = [...selectedRelPaths];
      setBulkMoveOpen(false);
      let knownFiles = flattenNotes(treeRef.current).map((n) => n.relPath);
      const bulkTotal = { links: 0, files: 0, properties: 0 };
      const pathProperties = await loadPathPropertyNames();
      for (const relPath of relPaths) {
        try {
          const result = await withPathChange([relPath], () => vault.move(relPath, destinationRelPath));
          remapActiveNoteAtomic(relPath, result.relPath, result.name);
          const isFolder = findNodeByPath(treeRef.current, relPath)?.type === 'folder';
          const linkTotal = await updateLinksAfterRename(relPath, result.relPath, knownFiles, pathProperties);
          bulkTotal.links += linkTotal.links;
          bulkTotal.files += linkTotal.files;
          bulkTotal.properties += linkTotal.properties;
          knownFiles = knownFiles.map((p) => renamedPath(p, { from: relPath, to: result.relPath, isFolder }) ?? p);
          updateOpenTabsAfterPathChange(relPath, result.relPath);
        } catch (error) {
          console.error('[vault] échec du déplacement groupé :', error);
        }
      }
      setSelectedRelPaths(new Set());
      if (bulkTotal.links > 0) {
        notify({ type: 'success', key: 'links-updated', message: linksUpdatedMessage(bulkTotal.links, bulkTotal.files, bulkTotal.properties) });
      }
      await refreshTree();
    },
    [vault, selectedRelPaths, refreshTree, withPathChange, remapActiveNoteAtomic, updateLinksAfterRename, updateOpenTabsAfterPathChange],
  );

  // "Supprimer" de la barre d'actions groupées — boucle sur `vault.delete`
  // (même handler que la suppression simple) : CHAQUE élément déclenche
  // donc sa propre confirmation native (voir vault:delete dans
  // apps/desktop/electron/vault.ts) — jamais de suppression groupée
  // silencieuse, au prix d'une boîte de dialogue par fichier plutôt qu'une
  // seule pour tout le lot (pas de nouvel handler IPC dédié pour ce
  // scénario, cohérent avec la consigne de réutiliser vault.delete tel
  // quel). Annuler la confirmation d'UN fichier n'annule pas les suivants.
  const handleBulkDelete = useCallback(async () => {
    if (!vault) return;
    const relPaths = [...selectedRelPaths];
    for (const relPath of relPaths) {
      try {
        const { deleted } = await vault.delete(relPath);
        if (!deleted) continue; // annulé pour CE fichier précis
        setCutClipboardState((prev) => {
          if (!prev) return null;
          const next = pruneClipboardAfterDelete(prev.clipboard, relPath);
          return next ? { ...prev, clipboard: next } : null;
        });
        updateOpenTabsAfterPathChange(relPath, null);
        if (activeNoteRef.current && isPathAffected(activeNoteRef.current.relPath, relPath)) {
          clearActiveNoteAndContent();
        }
      } catch (error) {
        console.error('[vault] échec de la suppression groupée :', error);
      }
    }
    setSelectedRelPaths(new Set());
    await refreshTree();
  }, [vault, selectedRelPaths, refreshTree, updateOpenTabsAfterPathChange, clearActiveNoteAndContent]);


  // Bascule Fichiers ⇄ Tags (bouton à côté du tri ⇅) — charge la liste des
  // tags À LA DEMANDE, seulement au moment où on bascule VERS la vue Tags
  // (pas en permanence, pas de flux poussé) : voir vault:list-tags
  // (apps/desktop/electron/search.ts), qui reparcourt le coffre à chaque
  // appel comme le reste de la recherche.
  const toggleExplorerViewMode = useCallback(async () => {
    if (explorerViewMode === 'tags') {
      setExplorerViewMode('files');
      return;
    }
    setExplorerViewMode('tags');
    if (!vault) return;
    setTagsLoading(true);
    try {
      setTagGroups(await vault.listTags());
    } catch (error) {
      console.error('[vault] échec du chargement des tags :', error);
    } finally {
      setTagsLoading(false);
    }
  }, [explorerViewMode, vault]);

  const toggleExpandedTag = useCallback((tag: string) => {
    setExpandedTags((prev) => {
      const next = new Set(prev);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  }, []);

  if (!vault) {
    return (
      <View style={styles.centered}>
        <Text style={[styles.title, { color: theme.text }]}>📝 Notes</Text>
        <Text style={[styles.muted, { color: theme.textMuted }]}>
          Le vault local n’est disponible que sur la version desktop pour l’instant (Phase 2 pour
          mobile/web).
        </Text>
      </View>
    );
  }

  if (!vaultPath) {
    // Cas web (File System Access API) : un coffre ENREGISTRÉ mais dont la
    // permission a expiré (le navigateur ne la garde pas d'une session à
    // l'autre) atterrit ici — le registre IndexedDB le connaît toujours. On
    // propose de le RÉACTIVER en un clic (requestPermission dans le geste,
    // voir webVaultRegistry.activate) plutôt que de le faire re-choisir le
    // dossier : sans ça, chaque session semblait « réinstaller » l'app de
    // zéro alors qu'un seul clic suffisait.
    return (
      <View style={styles.centered}>
        <Text style={[styles.title, { color: theme.text }]}>📝 Notes</Text>
        {vaults.length > 0 && (
          <>
            <Text style={[styles.muted, { color: theme.textMuted }]}>
              Réactive ton coffre pour cette session — le navigateur demande à nouveau la permission des dossiers locaux à chaque ouverture.
            </Text>
            {vaults.map((vaultEntry) => (
              <Pressable
                key={vaultEntry.id}
                onPress={() => void switchVault(vaultEntry.id)}
                style={[styles.button, { backgroundColor: theme.accent }]}
              >
                <Text style={styles.buttonText}>Réactiver « {vaultEntry.name} »</Text>
              </Pressable>
            ))}
          </>
        )}
        {vaults.length === 0 && (
          <Text style={[styles.muted, { color: theme.textMuted }]}>
            Choisis un dossier local pour en faire ton vault.
          </Text>
        )}
        <Pressable
          onPress={() => void handleChooseFolder()}
          style={[styles.button, { backgroundColor: theme.accent }]}
        >
          <Text style={styles.buttonText}>Choisir un dossier</Text>
        </Pressable>
      </View>
    );
  }

  // Thème du panneau explorateur : fond réglable + texte lisible dessus
  // (lib/theme/explorerColors.ts). Mémoïsé : VaultTreeView compare `theme`
  // par référence.
  const explorerTheme = explorerThemeOf(theme);
  // Séparateur explorateur / éditeur : bordure du thème GÉNÉRAL.
  const outerBorder = theme.border;

  // Explorateur et éditeur extraits en constantes : rendus soit dans la
  // rangée desktop/web (inchangée), soit dans le pager horizontal mobile.
  const renderExplorer = (pagerWidth?: number) => {
    // Le panneau entier lit le thème « explorateur » : fond réglable
    // (Paramètres → Personnalisation), texte et guides lisibles dessus.
    // Masquage VOLONTAIRE de `theme` (diff minimal, aucun oubli possible).
    // eslint-disable-next-line @typescript-eslint/no-shadow
    const theme = explorerTheme;
    return (
      <View
        ref={listAreaRef}
        style={[
          styles.list,
          {
            // Même largeur que explorerWidth (plus haut) — qui pilote aussi
            // l'empilement de l'en-tête.
            width: pagerWidth ?? explorerWidth,
            borderRightWidth: pagerWidth ? 0 : 1,
            borderColor: outerBorder,
            backgroundColor: theme.surface,
          },
        ]}
      >
        <View style={styles.listHeader}>
          <View style={styles.listHeaderTop}>
            <ExplorerToggleButton theme={theme} open onPress={hideExplorer} />
            <Text style={[styles.vaultPath, { color: theme.textMuted, flex: 1 }]} numberOfLines={1}>
              {vaultPath}
            </Text>
          </View>
          {/* Bouton « + » (v0.4.50, demande : remplacer le large « + Nouvelle
              note » par une icône à côté des autres) — il ouvre le MÊME menu
              de création que le clic droit dans le vide de l'explorateur
              (showContextMenuFor(null)) : nouvelle note, dossier, canvas,
              graphique, excalidraw, fichier de code (choix du langage).
              Menu natif Electron sur desktop, carte tactile ActionMenu sur
              Android — un seul branchement, presentMenu. À l'étroit, les
              icônes se partagent la ligne (searchButtonFlex). */}
          <View style={styles.listHeaderActions}>
            <View style={styles.listHeaderIcons}>
              <Pressable
                ref={createButtonRef as never}
                onPress={() => {
                  if (createMenuOpen) {
                    setCreateMenuOpen(false);
                    return;
                  }
                  const node = createButtonRef.current as unknown as {
                    getBoundingClientRect?: () => { left: number; top: number; width: number; height: number };
                  } | null;
                  if (Platform.OS === 'web' && node && typeof node.getBoundingClientRect === 'function') {
                    const rect = node.getBoundingClientRect();
                    setCreateMenuAnchor({ x: rect.left, y: rect.top, width: rect.width, height: rect.height });
                  } else {
                    setCreateMenuAnchor(null);
                  }
                  setCreateMenuOpen(true);
                }}
                accessibilityLabel="Créer (note, dossier, canvas…)"
                style={[
                  styles.searchButton,
                  explorerHeaderStacked && styles.searchButtonFlex,
                  { borderColor: theme.border },
                  createMenuOpen && { backgroundColor: theme.accent, borderColor: theme.accent },
                ]}
              >
                <Text style={{ color: createMenuOpen ? '#fff' : theme.text, fontWeight: '700', fontSize: 15 }}>+</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  if (searchOpen) {
                    setSearchOpen(false);
                  } else setSearchOpen(true);
                }}
                style={[
                  styles.searchButton,
                  explorerHeaderStacked && styles.searchButtonFlex,
                  { borderColor: theme.border },
                  searchOpen && { backgroundColor: theme.accent, borderColor: theme.accent },
                ]}
                accessibilityLabel="Rechercher"
              >
                <Text style={{ color: searchOpen ? '#fff' : theme.text }}>🔍</Text>
              </Pressable>
              <Pressable
                onPress={showSortMenu}
                style={[styles.searchButton, explorerHeaderStacked && styles.searchButtonFlex, { borderColor: theme.border }]}
                accessibilityLabel="Ordre de tri"
              >
                <Text style={{ color: theme.text }}>⇅</Text>
              </Pressable>
              <Pressable
                onPress={() => void rescanVault()}
                disabled={rescanEnCours}
                accessibilityLabel="Actualiser l'arborescence du coffre"
                style={[styles.searchButton, rescanEnCours && { opacity: 0.5 }, { borderColor: theme.border }]}
              >
                <Text style={{ color: rescanEnCours ? theme.accent : theme.text }}>
                  {rescanEnCours ? '…' : '🔄'}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void toggleExplorerViewMode()}
                style={[
                  styles.searchButton,
                  explorerHeaderStacked && styles.searchButtonFlex,
                  { borderColor: theme.border },
                  explorerViewMode === 'tags' && { backgroundColor: theme.accent, borderColor: theme.accent },
                ]}
                accessibilityLabel={explorerViewMode === 'tags' ? 'Revenir aux fichiers' : 'Voir les tags'}
              >
                <Text style={{ color: explorerViewMode === 'tags' ? '#fff' : theme.text }}>🏷️</Text>
              </Pressable>
            </View>
          </View>
        </View>

        {/* Barre d'actions groupées — visible uniquement à partir de 2
            éléments sélectionnés (voir //9, `handleRowPress`) : 1 seul élément
            n'a pas besoin d'un bandeau dédié, le menu contextuel classique
            suffit déjà pour agir dessus seul. */}
        {rescanEnCours && (
          <Text style={{ color: theme.textMuted, fontSize: 11, paddingHorizontal: 12 }}>
            Actualisation du coffre en arrière-plan…
          </Text>
        )}
        {selectedRelPaths.size >= 2 && (
          <View style={[styles.bulkBar, { borderColor: theme.border, backgroundColor: theme.surface }]}>
            <Text style={[styles.bulkBarText, { color: theme.text }]}>
              {selectedRelPaths.size} éléments sélectionnés
            </Text>
            <Pressable onPress={() => setBulkMoveOpen(true)}>
              <Text style={[styles.bulkBarAction, { color: theme.accent }]}>Déplacer…</Text>
            </Pressable>
            <Pressable onPress={() => void handleBulkDelete()}>
              <Text style={[styles.bulkBarAction, { color: theme.danger }]}>Supprimer</Text>
            </Pressable>
            <Pressable onPress={() => setSelectedRelPaths(new Set())}>
              <Text style={[styles.bulkBarAction, { color: theme.textMuted }]}>Annuler</Text>
            </Pressable>
          </View>
        )}

        {searchOpen && (
          <ExplorerSearch
            theme={theme}
            tree={tree}
            onOpenResult={(result) => {
              // On laisse la recherche ouverte (comme Obsidian) : l'arbre
              // réapparaît à la fermeture (✕ / Échap / retour).
              openSearchResult(result, {
                openNote: openNoteByRelPath,
                openTask: (taskListId, taskId) => onRequestOpenTask?.(taskListId, taskId),
                openCalendarEvent: (date) => onRequestOpenCalendarDate?.(date),
              });
            }}
            onClose={() => {
              setSearchOpen(false);
            }}
          />
        )}

        {/* "⭐ Favoris" — section FIXE en tête d'explorateur (pas dans le
            ScrollView du dessous) : reste visible même en scrollant une longue
            arborescence, comme une barre de raccourcis. N'apparaît que s'il y
            a au moins un favori RÉSOLU (voir favoriteNotes, //8) — jamais un
            bandeau vide. Masqué dès que la recherche est ouverte
            (le champ et les résultats prennent la place de l'arbre). */}
        {favoriteNotes.length > 0 && !searchOpen && (
          <View style={[styles.favoritesSection, { borderColor: theme.border }]}>
            <Text style={[styles.favoritesHeader, { color: theme.textMuted }]}>⭐ Favoris</Text>
            {favoriteNotes.map((node) => (
              <Pressable
                key={node.relPath}
                onPress={() => {
                  void openNote(node);
                  revealEditor();
                }}
                style={[
                  styles.favoriteRow,
                  node.relPath === activeNote?.relPath && { backgroundColor: theme.explorer?.activeRow ?? `${theme.accent}22` },
                ]}
              >
                {/* View (et non Text) : un <Svg> dans un <Text> est mis en
                    ligne et redimensionné par la hauteur de ligne. */}
                <NoteIconByKind kind={node.kind} relPath={node.relPath} size={16} />
                <Text style={{ color: theme.text, flexShrink: 1 }} numberOfLines={1} ellipsizeMode="tail">
                  {node.name}
                </Text>
              </Pressable>
            ))}
          </View>
        )}

        {!searchOpen && (explorerViewMode === 'files' ? (
          <ScrollView ref={explorerScrollRef}>
            <VaultTreeView
              onOpenFolder={openFolder}
              activeFolderRelPath={previewFolderRelPath}
              nodes={tree}
              theme={theme}
              activeRelPath={activeNote?.relPath}
              collapsedPaths={collapsedPaths}
              onToggleCollapse={toggleCollapse}
              onOpenNote={handleRowPress}
              selectedRelPaths={selectedRelPaths}
              cutClipboard={cutClipboard}
              draggingRelPath={draggingRelPath}
              dragOverInsertion={dragOverInsertion}
              rename={
                renamingRelPath
                  ? {
                      relPath: renamingRelPath,
                      value: renamingValue,
                      onChangeValue: setRenamingValue,
                      onSubmit: () => void submitRename(),
                      onCancel: cancelRename,
                    }
                  : null
              }
              onNodeLongPress={showContextMenuFor}
              aiLockedPaths={aiLockedPaths}
            />
            {/* Jamais « Aucune note » pendant le chargement : un indicateur
                discret à la place ; le message vide n'apparaît que pour un
                coffre réellement vide APRÈS lecture. */}
            {emptyState === 'loading' && (
              <Text
                style={[styles.muted, { color: theme.textMuted, padding: 16 }]}
                accessibilityRole="progressbar"
                accessibilityLabel="Chargement du coffre"
              >
                Chargement du coffre…
              </Text>
            )}
            {emptyState === 'error' && (
              <Text style={[styles.muted, { color: theme.textMuted, padding: 16 }]}>
                Le coffre n’a pas pu être lu. Utilise ↻ pour réessayer.
              </Text>
            )}
            {emptyState === 'empty' && (
              <Text style={[styles.muted, { color: theme.textMuted, padding: 16 }]}>
                Aucune note pour l’instant. Clic droit ici pour en créer une.
              </Text>
            )}
          </ScrollView>
        ) : (
          <ScrollView>
            {tagsLoading && (
              <Text style={[styles.muted, { color: theme.textMuted, padding: 16 }]}>Chargement des tags…</Text>
            )}
            {!tagsLoading && tagGroups.length === 0 && (
              <Text style={[styles.muted, { color: theme.textMuted, padding: 16 }]}>
                Aucun mot-clé #tag trouvé dans ce coffre.
              </Text>
            )}
            {!tagsLoading &&
              tagGroups.map((group) => {
                const isExpanded = expandedTags.has(group.tag);
                return (
                  <View key={group.tag}>
                    <Pressable onPress={() => toggleExpandedTag(group.tag)} style={styles.tagRow}>
                      <Text style={styles.icon}>{isExpanded ? '📂' : '📁'}</Text>
                      <Text style={{ color: theme.text, flexShrink: 1 }} numberOfLines={1} ellipsizeMode="tail">
                        #{group.tag} ({group.notes.length})
                      </Text>
                    </Pressable>
                    {isExpanded &&
                      group.notes.map((note) => (
                        <Pressable
                          key={note.relPath}
                          onPress={() => {
                            openNoteByRelPath(note.relPath);
                            revealEditor();
                          }}
                          style={styles.tagNoteRow}
                        >
                          <Text style={styles.icon}>📝</Text>
                          <Text style={{ color: theme.text, flexShrink: 1 }} numberOfLines={1} ellipsizeMode="tail">
                            {note.name}
                          </Text>
                        </Pressable>
                      ))}
                  </View>
                );
              })}
          </ScrollView>
        ))}
      </View>
    );
  };

  // Titre de la note DANS l'éditeur (comme Obsidian) : premier élément du
  // contenu défilant, au-dessus des propriétés et du texte, dans tous les
  // modes (Source, Intermédiaire, Aperçu) et sur toutes les plateformes. Le
  // titre EST le nom du fichier (pas de propriété `title`) : le modifier
  // renomme la note par le renommage habituel (renameEntry : onglets,
  // favoris, historique retour, conversion .md ⇄ .mdx, liens internes,
  // synchro vue comme un renommage).
  //
  // Toujours un champ de saisie (EditorNoteTitle) : validé à Entrée
  // (« Terminé » sur mobile), à la perte du focus ou par Tab (focus vers le
  // corps), annulé par Échap. État PROPRE au titre, distinct du renommage
  // de l'explorateur (renamingRelPath) : pas de champ miroir ni de vol de
  // focus entre les deux.
  const renderContentTitle = (note: VaultEntry) => (
    <EditorNoteTitle
      ref={editorTitleRef}
      noteKey={note.relPath}
      name={note.name}
      onRename={(value) => renameFromEditorTitle(note.relPath, value)}
      onMoveToBody={focusNoteBody}
      theme={theme}
      style={styles.editorTitleInline}
    />
  );

  const editorArea = (
    <View style={styles.row}>
      {explorerHidden && (
        // Rail de réouverture (explorateur masqué, ou page éditeur sur
        // mobile) : le même bouton façon Obsidian, en haut à gauche.
        <View style={[styles.reopenRail, { borderColor: theme.border, backgroundColor: theme.surface }]}>
          <ExplorerToggleButton theme={theme} open={false} onPress={showExplorer} />
        </View>
      )}
      <View style={styles.editor}>
        {activeNote ? (
          <>
            <View style={[styles.editorHeader, noteTitlePlacement(activeNote.kind) === 'content' && styles.editorHeaderCompact]}>
              {/* Note markdown : le titre fait partie de l'ÉDITEUR (comme
                  Obsidian, renderContentTitle) — l'en-tête ne garde que les
                  actions (⋯, panneau latéral). Canvas/graphiques/code n'ont
                  pas de contenu défilant équivalent : titre ici. */}
              {noteTitlePlacement(activeNote.kind) === 'header' && (
                // Canvas/graphiques/code : même titre toujours éditable que
                // les notes markdown (Tab ne déplace pas le focus : pas de
                // corps de texte commun à viser).
                <EditorNoteTitle
                  ref={editorTitleRef}
                  noteKey={activeNote.relPath}
                  name={activeNote.name}
                  onRename={(value) => renameFromEditorTitle(activeNote.relPath, value)}
                  theme={theme}
                  style={styles.editorTitle}
                  containerStyle={styles.editorTitleHeaderContainer}
                />
              )}
              {/* Groupe de droite de l'en-tête : statut de sauvegarde,
                  ampoule Assistant 💡, menu ⋯ des actions de la note, 💬 Assistant,
                  panneau latéral — regroupés pour que space-between ne
                  disperse pas les éléments (le titre reste seul à gauche). */}
              <View style={styles.editorHeaderRight}>
                <Text style={[styles.status, styles.statusShrink, { color: theme.textMuted }]} numberOfLines={1}>
                  {status === 'saving' && 'Enregistrement…'}
                  {status === 'saved' && 'Enregistré'}
                  {status === 'error' && '⚠️ Échec de la sauvegarde'}
                </Text>
                <AiAmpouleButton
                  theme={theme}
                  disabled={aiAccess.ok === false}
                  analyzing={analyzingNote}
                  disabledReason={aiAccess.ok === false ? aiAccess.reason : undefined}
                  onPress={() => void requestAiAnalysis()}
                />
                <NoteTasksButton
                  theme={theme}
                  relPath={activeNote.relPath}
                  noteName={activeNote.name}
                  onOpenList={(listId) => onRequestOpenTask?.(listId, '')}
                />
                <Pressable
                  onPress={showEditorActionsMenu}
                  style={styles.sidebarToggle}
                  accessibilityLabel="Actions de la note (renommer, déplacer, dupliquer, supprimer)"
                >
                  <Text style={{ color: theme.textMuted }}>⋯</Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    if (isNativeLayout) setAiSheetOpen(true);
                    else {
                      setSidebarTab('assistant');
                      setSidebarOpen(true);
                    }
                  }}
                  style={styles.sidebarToggle}
                  accessibilityLabel="Parler avec l'Assistant"
                >
                  <Text style={{ color: aiSheetOpen || (sidebarOpen && sidebarTab === 'assistant') ? theme.accent : theme.textMuted }}>💬</Text>
                </Pressable>
                <Pressable
                  onPress={() => setSidebarOpen((open) => !open)}
                  style={styles.sidebarToggle}
                  accessibilityLabel={sidebarOpen ? 'Masquer le panneau latéral' : 'Afficher le panneau latéral'}
                >
                  <Text style={{ color: sidebarOpen ? theme.accent : theme.textMuted }}>
                    {sidebarOpen ? '▶' : '◀'}
                  </Text>
                </Pressable>
              </View>
            </View>

            {/* Barre d'onglets (//11) — montrée à partir de DEUX onglets :
                avec un seul, le titre de l'en-tête joue déjà ce rôle et la
                barre ne serait qu'un doublon visuel. Défilement horizontal
                si les onglets débordent (longues arborescences). */}
            {openTabs.length >= 2 && (
              <View
                style={[styles.tabBar, { borderBottomColor: theme.border }]}
                onTouchStart={() => setTabsTouched(true)}
                onTouchEnd={() => setTabsTouched(false)}
                onTouchCancel={() => setTabsTouched(false)}
              >
                <ScrollView
                  ref={tabScrollRef}
                  horizontal
                  nestedScrollEnabled
                  showsHorizontalScrollIndicator={Platform.OS === 'web'}
                  keyboardShouldPersistTaps="handled"
                  scrollEventThrottle={32}
                  onLayout={(event) => {
                    tabScroll.current.viewport = event.nativeEvent.layout.width;
                    revealActiveTab();
                  }}
                  onScroll={(event) => {
                    tabScroll.current.offset = event.nativeEvent.contentOffset.x;
                  }}
                >
                  {openTabs.map((node) => {
                    const isActive = node.relPath === activeNote.relPath;
                    return (
                      <View
                        key={node.relPath}
                        onLayout={(event) => {
                          const { x, width } = event.nativeEvent.layout;
                          tabLayouts.current.set(node.relPath, { x, width });
                          if (isActive) revealActiveTab();
                        }}
                        style={[
                          styles.tab,
                          { borderColor: theme.border },
                          isActive && { backgroundColor: `${theme.accent}22`, borderColor: theme.accent },
                        ]}
                      >
                        <Pressable
                          onPress={() => void openNote(node)}
                          style={styles.tabLabel}
                          accessibilityLabel={
                            isActive ? `Onglet actif : ${node.name}` : `Activer l'onglet ${node.name}`
                          }
                        >
                          <NoteIconByKind kind={node.kind} relPath={node.relPath} size={16} />
                          <Text
                            style={[styles.tabName, { color: isActive ? theme.accent : theme.textMuted }]}
                            numberOfLines={1}
                          >
                            {node.name}
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => closeTab(node.relPath)}
                          style={styles.tabClose}
                          accessibilityLabel={`Fermer l'onglet ${node.name}`}
                        >
                          <Text style={{ color: theme.textMuted, fontSize: 12 }}>✕</Text>
                        </Pressable>
                      </View>
                    );
                  })}
                </ScrollView>
              </View>
            )}

            <View style={styles.editorMainRow}>
              <View style={styles.noteContent}>
                {activeNote.kind === 'model' ? (
                  <View style={styles.editorBody}>
                    <ModelViewer key={activeNote.relPath} relPath={activeNote.relPath} />
                  </View>
                ) : activeNote.kind === 'canvas' ? (
                  // Mobile aussi (v. CanvasEditor : affichage complet,
                  // panoramique au doigt, zoom/recadrage aux boutons).
                  <View style={styles.editorBody}>
                    <CanvasEditor relPath={activeNote.relPath} onOpenNote={openNoteByRelPath} />
                  </View>
                ) : activeNote.kind === 'chart' ? (
                  <View style={styles.editorBody}>
                    {isNativeNotes ? (
                      <NativeFileTypeUnavailable color={theme.textMuted} />
                    ) : (
                      <ChartEditor relPath={activeNote.relPath} />
                    )}
                  </View>
                ) : activeNote.kind === 'excalidraw' ? (
                  <View style={styles.editorBody}>
                    {isNativeNotes ? (
                      <NativeFileTypeUnavailable color={theme.textMuted} />
                    ) : (
                      <ExcalidrawEditor relPath={activeNote.relPath} />
                    )}
                  </View>
                ) : activeNote.kind === 'code' ? (
                  // Fichier de programmation (.py/.ts/.js/…) — CodeEditor
                  // (coloration syntaxique + soulignements d'erreurs/
                  // avertissements, voir lib/codeLanguages.ts/codeLint.ts).
                  // PC/web uniquement : CodeMirror est un composant web,
                  // comme MdxEditor (le natif garde son message dédié).
                  <View style={styles.editorBody}>
                    {isNativeNotes ? (
                      <NativeFileTypeUnavailable color={theme.textMuted} />
                    ) : (
                      <CodeEditor
                        key={activeNote.relPath}
                        value={content}
                        onChange={handleChangeContent}
                        fileName={activeNote.name}
                        theme={theme}
                        fontSize={Math.min(preferences.editorFontSize, 16)}
                        onReady={(ref) => {
                          viewRef.current = ref.view ?? null;
                        }}
                      />
                    )}
                  </View>
                ) : (
                  <>
                    <View style={[styles.modeRow, { borderColor: theme.border }]}>
                      {((
                        isNativeNotes
                          ? ([['source', 'Source'], ['split', 'Intermédiaire'], ['reading', 'Aperçu']] as [ViewMode, string][])
                          : ([['source', 'Source'], ['split', 'Intermédiaire'], ['reading', 'Aperçu']] as [ViewMode, string][])
                      )).map(([mode, label]) => (
                          <Pressable
                            key={mode}
                            onPress={() => setViewMode(mode)}
                            style={[
                              styles.modeButton,
                              { borderColor: theme.border },
                              viewMode === mode && { backgroundColor: theme.accent, borderColor: theme.accent },
                            ]}
                          >
                            <Text style={{ color: viewMode === mode ? '#fff' : theme.textMuted, fontSize: 12 }}>
                              {label}
                            </Text>
                          </Pressable>
                        ))}
                      {/* Pièce jointe : désormais un bouton de la barre
                          d'outils (groupe « Divers » par défaut, demande
                          2026-10-05) — ce bouton à part est retiré. */}
                    </View>
                    {attachmentError && <Text style={[styles.error, { color: theme.danger }]}>⚠️ {attachmentError}</Text>}
                    {wikilinkNotice && <Text style={[styles.error, { color: theme.danger }]}>⚠️ {wikilinkNotice}</Text>}

                    {/* Mode Intermédiaire uniquement ici (avant la barre d'outils/CodeMirror) —
                        en mode Aperçu, la même carte est rendue PLUS BAS, à
                        l'intérieur du ScrollView de lecture, pour qu'elle défile
                        avec le reste de la note au lieu de rester figée en haut
                        (bug rapporté). CodeMirror gère son propre scroll interne
                        (voir MdxEditor.tsx) — l'y imbriquer de la même façon
                        casserait exactement le genre de flexbug déjà rencontré
                        sur cet éditeur (éditeur figé/largeur cassée) ; la carte
                        reste donc fixe au-dessus en Intermédiaire, mais
                        repliable (voir PropertiesBlock.tsx) pour rester moins
                        gênante pendant la frappe. */}
                    {/* Barre d'outils : TOUTES les plateformes hors Aperçu. Sur
                        Android/iOS, elle était masquée depuis le passage à
                        l'éditeur WebView (v0.4.42) faute d'EditorView côté RN —
                        ses boutons passent désormais par le pont de la
                        WebView (nativeEditorCommandRef, editorCommands.ts). */}
                    {effectiveViewMode !== 'reading' && (
                      <EditorToolbar
                        items={buildNotesToolbarItems(preferences.notesToolbarGroups)}
                        theme={theme}
                        onItemRun={(item) => {
                          if (!item.run) return;
                          if (item.run.id === 'template') {
                            showTemplateMenu();
                            return;
                          }
                          if (item.run.id === 'lint') {
                            formatActiveFile();
                            return;
                          }
                          if (item.run.id === 'attach') {
                            void handleInsertAttachment();
                            return;
                          }
                          if (item.run.id === 'slash') {
                            // Menu des commandes slash à la position du curseur :
                            // desktop/web sur l'EditorView, natif par le pont WebView.
                            if (isNativeNotes) nativeEditorCommandRef.current?.({ kind: 'slashMenu' });
                            else if (viewRef.current && !openSlashMenu(viewRef.current)) notifySlashBlocked();
                            return;
                          }
                          if (isNativeNotes) {
                            // Mise en forme / annuler / rétablir : appliqués
                            // par la page web sur SON EditorView.
                            const route = toolbarRoute(item.run.id);
                            if (route === 'format') nativeEditorCommandRef.current?.({ kind: 'format', id: item.run.id });
                            else if (route === 'undo' || route === 'redo') nativeEditorCommandRef.current?.({ kind: route });
                            return;
                          }
                          if (item.run.id === 'undo' || item.run.id === 'redo') {
                            const view = viewRef.current;
                            if (view) {
                              void import('@codemirror/commands').then((commands) => (item.run!.id === 'undo' ? commands.undo : commands.redo)(view));
                            }
                            return;
                          }
                          if (item.run.formatRun) applyFormatting(item.run.formatRun);
                        }}
                      />
                    )}

                    <View style={[styles.editorBody, { backgroundColor: editorCanvas }]}>
                      {effectiveViewMode === 'reading' ? (
                        <NativeReadingScroll scrollbarColor={`${theme.accent}88`} backgroundColor={editorCanvas}>
                          {renderContentTitle(activeNote)}
                          {/* À l'intérieur du ScrollView (pas au-dessus, contrairement
                              au mode Intermédiaire) : défile avec le reste de la note
                              plutôt que de rester figée en haut — possible ici sans
                              risque, `NoteRenderer` est un simple rendu, pas un
                              CodeMirror avec son propre scroll interne à préserver. */}
                          <PropertiesBlock
                            theme={theme}
                            activeNote={activeNote}
                            content={content}
                            onChangeContent={handleChangeContent}
                            getContent={getContent}
                            tree={tree}
                          />
                          <NoteRenderer
                            content={bodyOnly}
                            renduActions={renduActions}
                            isWikilinkResolved={isWikilinkResolved}
                            theme={theme}
                            onOpenWikilink={(t) => void handleOpenWikilink(t)}
                            knownOccurrenceWords={knownOccurrenceWords}
                            onOpenOccurrence={handleOpenOccurrence}
                          />
                        </NativeReadingScroll>
                      ) : isNativeNotes && effectiveViewMode === 'split' ? (
                        // Intermédiaire natif — le MÊME éditeur web que le
                        // desktop (CodeMirror + aperçu vivant) embarqué dans
                        // une WebView en HAUTEUR AUTO : le bloc Propriétés
                        // ET le texte défilent ENSEMBLE dans le ScrollView
                        // natif (demande 2026-10-02 : « il doit se défiler
                        // comme le reste ») — même esprit que le scroll
                        // commun du desktop. Même coquille que la lecture :
                        // barre de défilement maintenable au doigt
                        // (demande 2026-10-03).
                        <NativeReadingScroll scrollbarColor={`${theme.accent}88`} backgroundColor={editorCanvas}>
                          {renderContentTitle(activeNote)}
                          <PropertiesBlock
                            theme={theme}
                            activeNote={activeNote}
                            content={content}
                            onChangeContent={handleChangeContent}
                            getContent={getContent}
                            tree={tree}
                          />
                          {/* Corps SEUL (frontmatter retiré, affiché par la
                              carte ci-dessus) — voir bodyOnly/handleChangeBody. */}
                          <MdxEditorWeb
                            key={`split:${activeNote.relPath}`}
                            value={bodyOnly}
                            onChange={handleChangeBody}
                            onOpenWikilink={(t) => void handleOpenWikilink(t)}
                            onCreateOccurrence={handleCreateOccurrence}
                            onOpenOccurrence={handleOpenOccurrence}
                            occurrenceWords={occurrenceWordList}
                            occurrenceEntries={occurrenceEntries}
                            occurrencePreview={occurrencePreviewSettings}
                            noteNames={noteNameList}
                            notePaths={notePathList}
                            currentRelPath={activeNoteRelPath}
                            resolveEmbedUrl={embedUrlResolver}
                            importAttachment={vault?.importAttachmentData ? importAttachmentFile : undefined}
                            onAttachmentError={setAttachmentError}
                            onSlashAppCommand={runSlashApp}
                            onSlashBlocked={notifySlashBlocked}
                            theme={theme}
                            fontSize={preferences.editorFontSize}
                            fontFamily={preferences.editorFontFamily}
                            closeBrackets={preferences.editorCloseBrackets}
                            autoHeight
                            commandRef={nativeEditorCommandRef}
                          />
                        </NativeReadingScroll>
                      ) : isNativeNotes ? (
                        // Mode Source natif — le MÊME éditeur web que
                        // l'Intermédiaire, SANS l'aperçu vivant (l'extension
                        // n'est pas envoyée à la WebView) : l'ancien
                        // TextInput natif ne permettait ni coloration ni
                        // barre de défilement manipulable (Android ne sait
                        // pas faire défiler un TextInput par programme —
                        // vécu 2026-10-04 : « le glisser ne répond pas »).
                        <NativeReadingScroll scrollbarColor={`${theme.accent}88`} backgroundColor={editorCanvas}>
                          {renderContentTitle(activeNote)}
                          <MdxEditorWeb
                            key={`source:${activeNote.relPath}`}
                            value={content}
                            onChange={handleChangeContent}
                            onOpenWikilink={(t) => void handleOpenWikilink(t)}
                            onCreateOccurrence={handleCreateOccurrence}
                            onOpenOccurrence={handleOpenOccurrence}
                            occurrenceWords={occurrenceWordList}
                            occurrenceEntries={occurrenceEntries}
                            currentRelPath={activeNoteRelPath}
                            occurrencePreview={occurrencePreviewSettings}
                            noteNames={noteNameList}
                            importAttachment={vault?.importAttachmentData ? importAttachmentFile : undefined}
                            onAttachmentError={setAttachmentError}
                            onSlashAppCommand={runSlashApp}
                            onSlashBlocked={notifySlashBlocked}
                            theme={theme}
                            fontSize={preferences.editorFontSize}
                            fontFamily={preferences.editorFontFamily}
                            closeBrackets={preferences.editorCloseBrackets}
                            livePreview={false}
                            autoHeight
                            commandRef={nativeEditorCommandRef}
                          />
                        </NativeReadingScroll>
                      ) : effectiveViewMode === 'split' ? (
                        /* v0.4.37 : le bloc Propriétés fait partie du MÊME
                           scroll que le texte (demande : « qu'elle fasse partie
                           du scroll ») — ScrollView commune, CodeMirror en
                           hauteur auto (pas de scroll interne propre). */
                        <ScrollView style={[styles.previewFull, { backgroundColor: editorCanvas }]} contentContainerStyle={{ paddingBottom: 40, flexGrow: 1, backgroundColor: editorCanvas }}>
                          {renderContentTitle(activeNote)}
                          <PropertiesBlock
                            theme={theme}
                            activeNote={activeNote}
                            content={content}
                            onChangeContent={handleChangeContent}
                            getContent={getContent}
                            tree={tree}
                          />
                          <MdxEditor
                            key={`split:${activeNote.relPath}`}
                            value={bodyOnly}
                            onChange={handleChangeBody}
                            livePreview
                            autoHeight
                            theme={theme}
                            isWikilinkResolved={isWikilinkResolved}
                            onOpenWikilink={(t) => void handleOpenWikilink(t)}
                            onOpenOccurrence={handleOpenOccurrence}
                            occurrenceWords={occurrenceWordList}
                            occurrenceEntries={occurrenceEntries}
                            currentRelPath={activeNoteRelPath}
                            occurrencePreview={occurrencePreviewSettings}
                            onCreateOccurrence={handleCreateOccurrence}
                            noteNames={noteNameList}
                            resolveEmbedUrl={embedUrlResolver}
                            fontSize={preferences.editorFontSize}
                            fontFamily={preferences.editorFontFamily}
                            closeBrackets={preferences.editorCloseBrackets}
                            shortcuts={noteShortcuts}
                            onSlashAppCommand={runSlashApp}
                            onReady={(ref: ReactCodeMirrorRef) => {
                              viewRef.current = ref.view ?? null;
                            }}
                          />
                        </ScrollView>
                      ) : (
                        // Source (desktop/web) : même coquille que
                        // l'Intermédiaire — titre puis CodeMirror en hauteur
                        // auto dans UN scroll commun (le titre défile avec
                        // le texte, comme dans Obsidian).
                        <ScrollView style={[styles.previewFull, { backgroundColor: editorCanvas }]} contentContainerStyle={{ paddingBottom: 40, flexGrow: 1, backgroundColor: editorCanvas }}>
                          {renderContentTitle(activeNote)}
                          <MdxEditor
                            key={`source:${activeNote.relPath}`}
                            value={content}
                            onChange={handleTypeContent}
                            livePreview={false}
                            autoHeight
                            theme={theme}
                            onOpenWikilink={(t) => void handleOpenWikilink(t)}
                            onOpenOccurrence={handleOpenOccurrence}
                            occurrenceWords={occurrenceWordList}
                            occurrenceEntries={occurrenceEntries}
                            currentRelPath={activeNoteRelPath}
                            occurrencePreview={occurrencePreviewSettings}
                            onCreateOccurrence={handleCreateOccurrence}
                            noteNames={noteNameList}
                            fontSize={preferences.editorFontSize}
                            fontFamily={preferences.editorFontFamily}
                            closeBrackets={preferences.editorCloseBrackets}
                            shortcuts={noteShortcuts}
                            onSlashAppCommand={runSlashApp}
                            onReady={(ref: ReactCodeMirrorRef) => {
                              viewRef.current = ref.view ?? null;
                            }}
                          />
                        </ScrollView>
                      )}
                    </View>
                    {/* Barre bas d'éditeur : compteur + statut de sauvegarde
                        (demande 2026-10-02 — sortis de l'en-tête où ils
                        écrasaient le titre sur téléphone). Toujours visible
                        quand une note markdown est ouverte. */}
                    <View style={[styles.editorStatusBar, { borderTopColor: theme.border }]}>
                      <Text style={[styles.status, { color: theme.textMuted }]}>
                        {formatCount(wordStats.words)} mots · {formatCount(wordStats.characters)} caractères
                      </Text>
                      <Text style={[styles.status, { color: theme.textMuted }]}>
                        {status === 'saving' && 'Enregistrement…'}
                        {status === 'saved' && 'Enregistré'}
                        {status === 'error' && '⚠️ Échec de la sauvegarde'}
                      </Text>
                    </View>
                  </>
                )}
              </View>

              {sidebarOpen && (
                <>
                  <ResizeHandle
                    theme={theme}
                    side="right"
                    collapsed={false}
                    isDragging={rightPanelWidth.isDragging}
                    onMouseDown={rightPanelWidth.onHandleMouseDown}
                    onTouchStart={rightPanelWidth.onHandleTouchStart}
                    onTouchMove={rightPanelWidth.onHandleTouchMove}
                    onTouchEnd={rightPanelWidth.onHandleTouchEnd}
                    onToggleCollapsed={() => setSidebarOpen(false)}
                  />
                  <RightSidebar
                    theme={theme}
                    activeTab={sidebarTab}
                    onSelectTab={setSidebarTab}
                    width={rightPanelWidth.width}
                    footer={
                      activeNote ? (
                        <>
                        <NoteMentionsPanel
                          theme={theme}
                          activePath={/\.mdx?$/i.test(activeNote.relPath) ? activeNote.relPath : null}
                          readNote={readNoteLive}
                          rewriteNote={rewriteNoteForMentions}
                          onOpenNote={openNoteByRelPath}
                        />
                        <LocalGraphPanel
                          theme={theme}
                          vaultKey={vaultPath}
                          tree={tree}
                          activePath={activeNote.relPath}
                          activeContent={content}
                          onOpenNote={openNoteByRelPath}
                          onOpenFullGraph={(relPath, depth) => {
                            void updateGraphSettings((cur) => withFocus(cur, { ids: [relPath], depth, mode: 'dim' })).then(() => onRequestOpenGraph?.());
                          }}
                        />
                        </>
                      ) : undefined
                    }
                  >
                    {sidebarTab === 'properties' ? (
                      <PropertiesPanel
                        theme={theme}
                        activeNote={activeNote}
                        content={content}
                        onChangeContent={handleChangeContent}
                            getContent={getContent}
                        tree={tree}
                        onOpenNote={openNoteByRelPath}
                        onMoveToFolder={moveActiveToFolder}
                      />
                    ) : sidebarTab === 'supertags' ? (
                      <SupertagsPanel theme={theme} onOpenNote={openNoteByRelPath} onOpenTimeline={onRequestOpenTimeline} />
                    ) : sidebarTab === 'outline' ? (
                      // Plan de la note (v0.4.44) : titres cliquables = saut
                      // dans l'éditeur (Source/Intermédiaire via l'EditorView ;
                      // en Aperçu ou en WebView native, la liste reste
                      // consultable sans saut). canJump reflète la condition
                      // « un éditeur CodeMirror est monté » SANS lire le ref
                      // pendant le rendu (interdit par react-hooks/refs) :
                      // l'éditeur est monté ssi mode non-lecture côté web.
                      <OutlinePanel
                        body={bodyOnly}
                        theme={theme}
                        canJump={!isNativeNotes && effectiveViewMode !== 'reading'}
                        onJump={(offset) => {
                          const view = viewRef.current;
                          if (!view) return;
                          view.dispatch({ selection: { anchor: offset }, scrollIntoView: true });
                          view.focus();
                        }}
                      />
                    ) : sidebarTab === 'assistant' ? (
                      <AiPanel
                        theme={theme}
                        currentNote={activeNote ? { relPath: activeNote.relPath, name: activeNote.name, content: bodyOnly, guide: aiGuide || undefined } : null}
                        onInsertIntoNote={insertAiText}
                        onOpenWikilink={(target) => void handleOpenWikilink(target)}
                        onOpenPath={(path, isFolder) => (isFolder ? revealFolder(path) : openNoteByRelPath(path))}
                      />
                    ) : (
                      <OccurrencesPanel
                        theme={theme}
                        focusedWord={focusedOccurrenceWord}
                        onFocusWord={setFocusedOccurrenceWord}
                        onOpenNote={openNoteByRelPath}
                        onChanged={() => void refreshOccurrences()}
                        notePaths={notePathList}
                        onOpenWikilink={(target) => void handleOpenWikilink(target)}
                        readNote={readNoteLive}
                        rewriteNote={rewriteNoteForMentions}
                      />
                    )}
                  </RightSidebar>
                </>
              )}
              {isNativeLayout && (
                <Modal visible={aiSheetOpen} animationType="slide" onRequestClose={() => setAiSheetOpen(false)}>
                  <View style={{ flex: 1, backgroundColor: theme.background }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: theme.border }}>
                      <Text style={{ color: theme.text, fontWeight: '700' }}>Assistant</Text>
                      <Pressable onPress={() => setAiSheetOpen(false)} accessibilityLabel="Fermer l'Assistant" style={styles.sidebarToggle}>
                        <Text style={{ color: theme.textMuted }}>Fermer</Text>
                      </Pressable>
                    </View>
                    <AiPanel
                      theme={theme}
                      currentNote={activeNote ? { relPath: activeNote.relPath, name: activeNote.name, content: bodyOnly, guide: aiGuide || undefined } : null}
                      onInsertIntoNote={insertAiText}
                      onOpenWikilink={(target) => void handleOpenWikilink(target)}
                      onOpenPath={(path, isFolder) => {
                        setAiSheetOpen(false);
                        if (isFolder) revealFolder(path);
                        else openNoteByRelPath(path);
                      }}
                    />
                  </View>
                </Modal>
              )}
            </View>
          </>
        ) : previewFolderRelPath && tree.length > 0 ? (
          <FolderPreview
            folderRelPath={previewFolderRelPath}
            tree={tree}
            theme={theme}
            onOpenNote={(node) => void openNote(node)}
            onOpenFolder={openFolder}
          />
        ) : (
          <View style={styles.centered}>
            <Text style={[styles.muted, { color: theme.textMuted }]}>
              Sélectionne ou crée une note.
            </Text>
          </View>
        )}
      </View>
    </View>
  );

  return (
    // paddingTop : rien ne réservait la hauteur de la barre système — le
    // chemin du coffre et le titre inline passaient SOUS l'horloge.
    <View style={[styles.row, { paddingTop: StatusBar.currentHeight ?? 0 }]}>
      {/* MOBILE (natif) : pager plein écran explorateur ⇄ éditeur, barre de
          défilement horizontale à la place de la poignée. DESKTOP/WEB :
          rangée explorateur | poignée | éditeur, inchangée. */}
      {isNativeLayout ? (
        <PagerGestureContext.Provider value={pagerGestureLock}>
        <ExplorerPager
          ref={pagerRef}
          theme={theme}
          scrollEnabled={draggingRelPath === null && !tabsTouched && !toolbarTouched}
          onPageChange={setPagerPage}
          explorer={renderExplorer}
          editor={editorArea}
        />
        </PagerGestureContext.Provider>
      ) : (
        <>
          {renderExplorer()}
      <ResizeHandle
        theme={theme}
        side="left"
        collapsed={explorerPanel.collapsed}
        isDragging={explorerPanel.isDragging}
        onMouseDown={explorerPanel.onHandleMouseDown}
        onTouchStart={explorerPanel.onHandleTouchStart}
        onTouchMove={explorerPanel.onHandleTouchMove}
        onTouchEnd={explorerPanel.onHandleTouchEnd}
        onToggleCollapsed={explorerPanel.toggleCollapsed}
        hideChevron
      />
          {editorArea}
        </>
      )}

      {/* Un seul MoveDialog pour les deux usages — "Déplacer vers…" sur UN
          élément (movingNode) et "Déplacer…" groupé sur la multi-sélection
          (bulkMoveOpen, voir //9) : les deux ne peuvent jamais être actifs en
          même temps (rien dans l'UI ne permet d'ouvrir l'un pendant que
          l'autre est déjà ouvert), donc dispatcher `onSelect`/`onCancel`
          selon lequel des deux est actif suffit, pas besoin de deux Modal
          montés. */}
      {/* Menu d'actions natif (tactile) — voit les items posés par
          presentMenu ; sur web c'est le pont Electron qui tient ce rôle. */}
      <ExplorerCreateMenu
        visible={createMenuOpen}
        anchor={createMenuAnchor}
        theme={theme}
        pasteLabel={
          createMenuOpen
            ? (() => {
                const map = buildNodeMap(tree);
                return formatPasteMenuLabel(evaluatePaste(cutClipboard, null, map), map);
              })()
            : null
        }
        onSelectAction={(action: ExplorerCreateActionId | 'paste') => {
          if (action === 'new-note') void handleCreateNote();
          if (action === 'new-canvas') void handleCreateNote(undefined, 'canvas');
          if (action === 'new-chart') void handleCreateNote(undefined, 'chart');
          if (action === 'new-excalidraw') void handleCreateNote(undefined, 'excalidraw');
          if (action === 'new-folder') void handleCreateFolder();
          if (action === 'paste') void handlePasteAt(null);
        }}
        onSelectCodeLanguage={(ext) => {
          void handleCreateNote(undefined, 'code', `Sans titre${ext}`);
        }}
        onClose={() => setCreateMenuOpen(false)}
      />

            <ActionMenu
        visible={nativeMenu !== null}
        title={nativeMenu?.title}
        items={nativeMenu?.items ?? []}
        onPick={(id) => closeNativeMenu(id)}
        onClose={() => closeNativeMenu(null)}
        theme={theme}
      />

      <MoveDialog
        node={movingNode}
        multiCount={bulkMoveOpen ? selectedRelPaths.size : undefined}
        tree={tree}
        theme={theme}
        onSelect={(destination) => (bulkMoveOpen ? void submitBulkMove(destination) : void submitMove(destination))}
        onCancel={() => (bulkMoveOpen ? setBulkMoveOpen(false) : cancelMove())}
      />

      <EditPathDialog
        key={editingPathNode?.relPath ?? 'closed'}
        node={editingPathNode}
        theme={theme}
        error={editPathError}
        onSubmit={(newRelPath) => void submitEditPath(newRelPath)}
        onCancel={cancelEditPath}
      />

    </View>
  );
}

// Aperçu des types de fichier non portés sur natif (canvas / chart /
// excalidraw = bibliothèques DOM, cf. leurs .tsx) — un placeholder vaut
// mieux qu'un crash au montage ; le portage viendra avec le chantier
// d'édition mobile (WebView ou éditeurs natifs).
function NativeFileTypeUnavailable({ color }: { color: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <Text style={{ color, textAlign: 'center', fontSize: 13 }}>
        {"L'aperçu de ce type de fichier (canvas, graphique, excalidraw) n'est pas encore disponible\nsur mobile — ouvre-le depuis la version desktop."}
      </Text>
    </View>
  );
}

// Barre de défilement fine à droite de l'éditeur natif — React Native
// n'affiche ses barres qu'un instant pendant le geste, inutilisable pour
// se repérer dans une note longue. Un pouce simple positionné par onScroll ;
// masqué quand le contenu tient dans la vue. MAINTENABLE AU DOIGT : quand
// `scrollTo` est fourni, la bande de 24 dp à droite capte le toucher — la
// saisie saute à la position du doigt puis la suit ; le pouce s'élargit
// pendant la prise. Sans `scrollTo` (TextInput de mode Source : pas de
// scroll programmatique), elle reste un simple indicateur non interactif.
function NativeScrollbar({ viewportHeight, contentHeight, scrollOffset, color, scrollTo }: {
  viewportHeight: number;
  contentHeight: number;
  scrollOffset: number;
  color: string;
  scrollTo?: (y: number) => void;
}) {
  const [dragging, setDragging] = useState(false);
  // Position du pouce PENDANT la prise, pilotée par le doigt : le
  // scrollOffset remonte par un évènement asynchrone (aller-retour natif)
  // et arrive en retard sur le doigt — s'en servir pendant le glisser fait
  // trembler le pouce. On fige donc la position au geste, puis on rend la
  // main à scrollOffset.
  const [dragThumbTop, setDragThumbTop] = useState<number | null>(null);
  if (contentHeight <= viewportHeight + 1) return null;
  const track = viewportHeight - 8;
  const thumbHeight = Math.max(32, (viewportHeight / contentHeight) * track);
  const maxScroll = contentHeight - viewportHeight;
  const thumbTopFromScroll = maxScroll > 0 ? 4 + (scrollOffset / maxScroll) * (track - thumbHeight) : 4;
  // Position du pouce visée par le doigt : centre du pouce aligné sur le
  // toucher (locationY = position dans la bande), borné au parcours.
  const applyAt = (touchY: number) => {
    const usable = track - thumbHeight;
    if (maxScroll <= 0 || usable <= 0) return;
    const fraction = Math.min(1, Math.max(0, (touchY - thumbHeight / 2) / usable));
    setDragThumbTop(4 + fraction * usable);
    scrollTo?.(fraction * maxScroll);
  };
  const thumbTop = dragThumbTop !== null ? dragThumbTop : thumbTopFromScroll;
  return (
    <View
      pointerEvents={scrollTo ? 'auto' : 'none'}
      style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 24, alignItems: 'flex-end' }}
      {...(scrollTo
        ? {
            onStartShouldSetResponder: () => true,
            onMoveShouldSetResponder: () => true,
            onResponderGrant: (event: GestureResponderEvent) => {
              setDragging(true);
              applyAt(event.nativeEvent.locationY);
            },
            onResponderMove: (event: GestureResponderEvent) => applyAt(event.nativeEvent.locationY),
            onResponderRelease: () => {
              setDragging(false);
              setDragThumbTop(null);
            },
            onResponderTerminate: () => {
              setDragging(false);
              setDragThumbTop(null);
            },
          }
        : {})}
    >
      <View
        style={{
          position: 'absolute',
          right: 2,
          width: dragging ? 8 : 5,
          borderRadius: dragging ? 4 : 2.5,
          backgroundColor: color,
          height: thumbHeight,
          top: Math.min(thumbTop, 4 + track - thumbHeight),
        }}
      />
    </View>
  );
}

// Lecteur du mode Aperçu — le ScrollView existant + la barre de
// défilement (maintenant maintenable au doigt, voir NativeScrollbar).
// Utilisé aussi sur web (même comportement, overlay en plus), et par le
// mode Intermédiaire natif (WebView en hauteur auto — même scroll commun).
//
// Clavier Android (edge-to-edge : il se superpose sans redimensionner) :
// l'espacement bas grandit de la hauteur du clavier (la fin du fichier
// peut remonter au-dessus), et l'éditeur WebView demande, via
// CaretRevealContext, de faire défiler pour garder le curseur visible.
function NativeReadingScroll({ scrollbarColor, backgroundColor, children }: { scrollbarColor: string; backgroundColor?: string; children: ReactNode }) {
  const [viewHeight, setViewHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const [scrollOffset, setScrollOffset] = useState(0);
  const scrollRef = useRef<ScrollView>(null);
  const scrollOffsetRef = useRef(0);
  // Cadre du lecteur (même rectangle que le ScrollView) — mesuré en
  // coordonnées fenêtre pour le report du curseur.
  const frameRef = useRef<View>(null);
  const keyboard = useKeyboardFrame();
  const keyboardTopRef = useRef<number | null>(null);
  useEffect(() => {
    keyboardTopRef.current = keyboard.top;
  }, [keyboard.top]);
  const revealTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (revealTimer.current) clearTimeout(revealTimer.current);
    },
    [],
  );
  const reveal = useCallback((caretTop: number, caretBottom: number) => {
    // Laisser passer une frame : l'espacement du clavier et la nouvelle
    // hauteur de la WebView doivent être posés avant de défiler.
    if (revealTimer.current) clearTimeout(revealTimer.current);
    revealTimer.current = setTimeout(() => {
      frameRef.current?.measureInWindow((_x, y, _w, h) => {
        const keyboardTop = keyboardTopRef.current;
        const viewportBottom = keyboardTop !== null ? Math.min(y + h, keyboardTop) : y + h;
        const next = revealScrollOffset({
          caretTop,
          caretBottom,
          viewportTop: y,
          viewportBottom,
          scrollOffset: scrollOffsetRef.current,
        });
        if (next !== null) scrollRef.current?.scrollTo({ y: next, animated: false });
      });
    }, 30);
  }, []);
  return (
    <View ref={frameRef} style={{ flex: 1, backgroundColor }} collapsable={false}>
      <CaretRevealContext.Provider value={reveal}>
        <ScrollView
          ref={scrollRef}
          style={[styles.previewFull, backgroundColor ? { backgroundColor } : null]}
          contentContainerStyle={{ paddingBottom: keyboardBottomPadding(40, keyboard.height), flexGrow: 1, backgroundColor }}
          onScroll={(event) => {
            scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
            setScrollOffset(event.nativeEvent.contentOffset.y);
          }}
          onLayout={(event) => setViewHeight(event.nativeEvent.layout.height)}
          onContentSizeChange={(_, height) => setContentHeight(height)}
          scrollEventThrottle={16}
          // Un tap sur une suggestion de valeur de propriété doit la choisir,
          // pas seulement fermer le clavier (PropertyValueField).
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      </CaretRevealContext.Provider>
      <NativeScrollbar
        viewportHeight={viewHeight}
        contentHeight={contentHeight}
        scrollOffset={scrollOffset}
        color={scrollbarColor}
        scrollTo={(y) => scrollRef.current?.scrollTo({ y, animated: false })}
      />
    </View>
  );
}

// Le mode Source natif passe par le même éditeur web que l'Intermédiaire,
// sans aperçu vivant (voir la branche `isNativeNotes` du rendu) — Android
// ne sait pas faire défiler un TextInput par programme, sa barre de
// défilement y restait purement décorative.

const styles = StyleSheet.create({
  row: {
    flex: 1,
    flexDirection: 'row',
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 12,
  },
  title: {
    fontSize: 22,
    fontWeight: '600',
  },
  muted: {
    fontSize: 14,
    textAlign: 'center',
    maxWidth: 360,
  },
  button: {
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: 8,
  },
  buttonText: {
    color: '#fff',
    fontWeight: '600',
  },
  list: {
    width: 260,
    borderRightWidth: 1,
    // Replié (largeur 0), l'en-tête ne doit PAS déborder sur l'éditeur —
    // c'était les « boutons parasites » vus par-dessus la note ouverte.
    overflow: 'hidden',
  },
  listHeader: {
    padding: 12,
    gap: 8,
  },
  listHeaderTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginLeft: -6,
  },
  reopenRail: {
    width: 40,
    alignItems: 'center',
    paddingTop: 8,
    borderRightWidth: 1,
  },
  vaultPath: {
    fontSize: 11,
  },
  listHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  // Groupe des icônes de l'en-tête de l'explorateur (créer / recherche /
  // tri / actualiser / tags).
  listHeaderIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchButton: {
    width: 34,
    height: 34,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // À l'étroit (rangée dédiée sous le bouton) : les icônes se partagent
  // la largeur au lieu de rester collées à 34 dp.
  searchButtonFlex: {
    flex: 1,
  },
  // Barre d'actions groupées (multi-sélection) — bandeau compact entre
  // l'en-tête de l'explorateur et l'arbre, même esprit visuel que
  // listHeader (bordures/fond du thème).
  bulkBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  bulkBarText: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  bulkBarAction: {
    fontSize: 12,
    fontWeight: '600',
  },
  // "⭐ Favoris" — section fixe en tête de l'explorateur.
  favoritesSection: {
    borderBottomWidth: 1,
    paddingVertical: 4,
  },
  favoritesHeader: {
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 12,
    paddingTop: 6,
    paddingBottom: 2,
  },
  favoriteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  // Vue Tags — un tag dépliable, ses notes indentées dessous.
  tagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  tagNoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
    paddingLeft: 28,
    paddingRight: 12,
  },
  icon: {
    fontSize: 14,
  },
  editor: {
    flex: 1,
  },
  editorHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
  },
  // Note markdown : titre dans l'éditeur — l'en-tête n'est plus qu'une
  // barre compacte d'actions, alignée à droite.
  editorHeaderCompact: {
    justifyContent: 'flex-end',
    paddingVertical: 4,
  },
  editorTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  // Titre toujours éditable dans l'en-tête (canvas/graphiques/code).
  editorTitleHeaderContainer: {
    flex: 1,
  },
  // Paramètres → Éditeur → "Titre en ligne" : plus grand que le titre
  // épinglé de l'en-tête, façon titre de note Obsidian, puisqu'il fait
  // partie du flux de contenu plutôt que d'une barre compacte.
  editorTitleInline: {
    fontSize: 26,
    fontWeight: '700',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 4,
  },
  status: {
    fontSize: 12,
  },
  statusShrink: {
    flexShrink: 1,
  },
  sidebarToggle: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  // Groupe de droite de l'en-tête éditeur (compteur + statut + ⋯ + ◀) —
  // voir le commentaire du rendu.
  editorHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    // Écran étroit (Galaxy A13) : le groupe peut rétrécir (le statut
    // « Enregistré » tronque) au lieu de pousser ◀ hors de l'écran.
    flexShrink: 1,
    minWidth: 0,
  },
  editorMainRow: {
    flex: 1,
    flexDirection: 'row',
  },
  // Barre d'onglets — rangée fine entre l'en-tête de l'éditeur et
  // la zone de contenu, même esprit visuel que modeRow (bordures du
  // thème). `flexShrink: 1` sur le nom pour que le texte tronque AVANT de
  // pousser le ✕ hors de l'onglet.
  tabBar: {
    borderBottomWidth: 1,
    paddingHorizontal: 6,
    paddingTop: 4,
  },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderBottomWidth: 0,
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
    maxWidth: 200,
    marginRight: 4,
  },
  tabLabel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    flexShrink: 1,
  },
  tabName: {
    fontSize: 12,
    flexShrink: 1,
  },
  tabClose: {
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  noteContent: {
    flex: 1,
  },
  modeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingBottom: 8,
    borderBottomWidth: 1,
  },
  modeButton: {
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  attachButton: {
    marginLeft: 'auto',
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  error: {
    fontSize: 12,
    paddingHorizontal: 12,
    paddingTop: 4,
  },
  editorBody: {
    flex: 1,
    flexDirection: 'row',
  },
  editorStatusBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderTopWidth: 1,
  },
  previewFull: {
    flex: 1,
    padding: 16,
  },
});
