import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';

import { isEmptySetup, normalizeAiSetup, type AiSetup } from '../../lib/ai/aiSetup';
import { useAiSetupFile } from '../../lib/ai/aiSetupState';
import { userBubbleColors } from '../../lib/ai/aiBubbleColors';
import type { Rect } from '../../lib/ui/popover';

import { addAlwaysAllowedFile, normalizeAiGateway } from '../../lib/ai/aiPolicy';
import { LEGACY_CONVERSATIONS_PATH, LEGACY_DRAFTS_PATH, readWithLegacyFallback } from '../../lib/ai/aiLegacyPaths';
import type { AiInlineConfirmRequest } from '../../lib/ai/mcpCore';
import {
  addAiAttachment,
  applyWikilinkPick,
  canAttachNote,
  filterAiAttachableNotes,
  findOpenWikilinkQuery,
  historyContentWithAttachments,
  isVaultNoteAttachment,
  listAiAttachableNotes,
  removeAiAttachment,
  AI_ATTACHMENTS_MAX,
  type AiAttachmentRef,
  type AiNoteAttachmentRef,
} from '../../lib/ai/aiAttachments';
import { browserFilesToRaw, ingestRawExternalFiles, pickExternalFiles, type RawPickedFile } from '../../lib/ai/aiFilePicker';
import { type AiNoteContext } from '../../lib/ai/aiChat';
import { resolveAiHttp, type AiChatMessage } from '../../lib/ai/aiClient';
import { shouldSendOnEnter } from '../../lib/ai/aiInsert';
import {
  currentVariantIndex,
  findRegenerableTurn,
  selectAiVariant,
  userTextForRegenerate,
  variantCount,
} from '../../lib/ai/aiRegenerate';
import {
  createVaultAiPersistence,
  getAiRuntimeSnapshot,
  persistAiConversationsList,
  resolveAiConfirm,
  runAiReviewTurn,
  startAiTurn,
  stopAiTurn,
  subscribeAiRuntime,
  type AiRuntimeSnapshot,
} from '../../lib/ai/aiRuntime';
import {
  getAiSessionConversation,
  isNewConversationShortcut,
  resolveInitialConversation,
  resolveNewConversation,
  setAiSessionConversation,
} from '../../lib/ai/aiSession';
import { assistantSubject, assistantWithArticle, normalizeAiChat } from '../../lib/ai/aiSettings';
import { subscribeAiSuggestion } from '../../lib/ai/aiSuggestions';
import {
  AI_DRAFTS_PATH,
  clearAiSessionDraft,
  composerFromDraft,
  getAiSessionDraft,
  isAiDraftEmpty,
  listAiSessionDrafts,
  mergeAiDraftsFromFile,
  parseAiDrafts,
  serializeAiDrafts,
  setAiSessionDraft,
} from '../../lib/ai/aiDrafts';
import {
  AI_CONVERSATIONS_PATH,
  AI_INTERRUPTED_TEXT,
  adoptCustomTitle,
  aiHistoryNeedsWrite,
  deleteConversation,
  finalizeInterruptedConversations,
  isAiInterruptedMessage,
  lastMessageIsPendingUser,
  newConversation,
  newAiMessageId,
  normalizeConversationTitle,
  parseAiConversations,
  renameConversation,
  scopeConversationsToVault,
  titleAfterMessage,
  titleFromUserText,
  upsertConversation,
  withInterruptedReply,
  type AiConversation,
  type AiStoredMessage,
} from '../../lib/ai/aiStore';
import { summarizeAssistantTools } from '../../lib/ai/aiActivity';
import { createRendererAiVault } from '../../lib/ai/aiVault';
import { vaultLinkIndex } from '../../lib/linkIndex';
import { getSharedVaultTree } from '../../lib/notes/useVaultTree';
import { normalizeGraphGroups } from '../../lib/graph/graphGroups';
import { useVaults } from '../../lib/sync/VaultsContext';
import { usePreferences } from '../../preferences/PreferencesContext';
import type { Theme } from '../../theme';
import { AiModelPicker } from './AiModelPicker';
import { resolveActiveAiChat } from '../../lib/ai/aiGeminiProfile';
import { useGeminiProfile } from '../../lib/ai/aiGeminiStorage';
import { AiAttachmentChips } from './AiAttachmentChips';
import { AiOpenNoteChip } from './AiOpenNoteChip';
import { AiNotePicker } from './AiNotePicker';
import { AiSetupMenu, AiSetupPills } from './AiSetupMenu';
import { AiLiveHeader, AiProcessView } from './AiProcessView';
import { AiReportDialog } from './AiReportDialog';
import {
  buildReviewPrompt,
  fallbackLesson,
  newAiReportId,
  parseReviewOutput,
  sourcesFromProcess,
  type AiReport,
  type AiReportKind,
} from '../../lib/ai/aiReports';
import { saveAiReport } from '../../lib/ai/aiReportStorage';
import { NoteRenderer } from './NoteRenderer';

// ✒️ 123ECRITURE — components/vault/AiPanel.tsx — panneau de chat Assistant
//////////////////////////////////////////////////////////////////////////////
//
// Chat avec l'IA locale (Ollama / LM Studio) : historique, rendu markdown
// des réponses, flux, bouton stop, nouvelle conversation, conversations
// enregistrées dans le coffre (et synchronisées). La génération continue
// en arrière-plan si on quitte la page ou le panneau (seul Stop
// l'interrompt). Le texte non envoyé (et les notes 📎 choisies) est
// conservé par conversation : mémoire de session partagée par le panneau
// et la page, plus `.123ecriture/ai-drafts.json` (local, non
// synchronisé) pour survivre à un redémarrage. Vidé une fois le message
// envoyé. Lecture seule : « Copier », « Insérer dans la note » et
// « Régénérer » exigent un clic. Inerte tant que la passerelle n'est pas
// activée.
//
// Deux présentations, même logique (mêmes réglages, mêmes verrous, mêmes
// boutons) :
//   • `variant="panel"` (défaut) : panneau 💬 de l'éditeur, étroit ;
//   • `variant="page"` : page Assistant plein écran (section de la barre
//     latérale) — liste des conversations à gauche si la fenêtre est assez
//     large, Entrée envoie / Maj+Entrée = retour à la ligne (clavier web).
//
// On peut joindre des notes du coffre (📎 ou en tapant `[[`) en plus de
// la case « Joindre la note ouverte ». Les verrous 🔒 et permissions de
// la passerelle s'appliquent ; l'historique ne garde que des références.
//
//////////////////////////////////////////////////////////////////////////////

type Props = {
  theme: Theme;
  variant?: 'panel' | 'page';
  onOpenSettings?: () => void;
  currentNote: AiNoteContext | null;
  onInsertIntoNote?: (text: string) => void;
  onOpenWikilink?: (target: string) => void;
  // Clic sur un chemin de la démarche (note : l'ouvre ; dossier : le révèle dans l'explorateur).
  onOpenPath?: (path: string, isFolder: boolean) => void;
};

function toHistory(messages: AiStoredMessage[]): AiChatMessage[] {
  return messages.map((m) => ({ role: m.role, content: historyContentWithAttachments(m.content, m.attachments) }));
}

function sessionComposer(vaultKey: string) {
  return composerFromDraft(getAiSessionDraft(getAiSessionConversation(vaultKey)?.id ?? '', vaultKey));
}

function AiBtn({
  label,
  onPress,
  theme,
  accent,
  disabled,
  a11y,
}: {
  label: string;
  onPress: () => void;
  theme: Theme;
  accent?: boolean;
  disabled?: boolean;
  a11y?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      style={[
        styles.btn,
        { borderColor: accent ? theme.accent : theme.border, opacity: disabled ? 0.45 : 1 },
        accent ? { backgroundColor: theme.accent } : null,
      ]}
    >
      <Text style={{ color: accent ? '#fff' : theme.text, fontSize: 12, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

const CONFIRM_ACTION_TITLES: Record<AiInlineConfirmRequest['action'], string> = {
  read: '📄 Ouvrir un fichier',
  search: '🔍 Chercher dans le coffre',
  create: '➕ Créer un fichier',
  edit: '✏️ Modifier un fichier',
  move: '↪️ Renommer / déplacer',
  delete: '🗑️ Supprimer vers la corbeille',
  template: '📋 Appliquer un template',
  format: '✨ Formater un fichier',
};

function InlineConfirmBubble({
  request,
  theme,
}: {
  request: AiInlineConfirmRequest;
  theme: Theme;
}) {
  const title = CONFIRM_ACTION_TITLES[request.action] ?? 'Confirmation requise';
  const target = request.destPath ? `${request.path} → ${request.destPath}` : request.path;
  return (
    <View
      style={[styles.confirmBox, { borderColor: theme.accent, backgroundColor: theme.surface }]}
      accessibilityLabel={`Confirmation requise : ${title}`}
    >
      <Text style={[styles.confirmTitle, { color: theme.text }]}>{title}</Text>
      <Text style={{ color: theme.textMuted, fontSize: 12 }} numberOfLines={2}>
        {request.vaultName} · {target}
      </Text>
      {request.preview ? (
        <Text style={[styles.confirmPreview, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]} numberOfLines={4}>
          {request.preview}
        </Text>
      ) : null}
      <View style={styles.confirmBtns}>
        <AiBtn theme={theme} label="Oui" accent onPress={() => resolveAiConfirm(request.id, 'allow_once')} />
        <AiBtn
          theme={theme}
          label="Toujours autoriser ce fichier"
          onPress={() => resolveAiConfirm(request.id, 'allow_always')}
        />
        <AiBtn theme={theme} label="Non" onPress={() => resolveAiConfirm(request.id, 'deny')} />
      </View>
    </View>
  );
}

// Largeur à partir de laquelle la page affiche la liste des conversations
// en colonne fixe (en dessous : bouton « Historique », comme le panneau).
const PAGE_WIDE_BREAKPOINT = 900;

export function AiPanel({ theme, variant = 'panel', onOpenSettings, currentNote, onInsertIntoNote, onOpenWikilink, onOpenPath }: Props) {
  const isPage = variant === 'page';
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const wide = isPage && windowWidth >= PAGE_WIDE_BREAKPOINT;
  // Bulle « Toi » nettement plus foncée que celle de l'assistant (même famille d'accent).
  const userBubble = useMemo(() => userBubbleColors(theme), [theme]);
  const { activeVaultId } = useVaults();
  const vaultKey = activeVaultId ?? 'default';
  const vaultKeyRef = useRef(vaultKey);
  const { preferences, setAiChat, setAiGateway } = usePreferences();
  const gateway = useMemo(() => normalizeAiGateway(preferences.aiGateway), [preferences.aiGateway]);
  const gatewayRef = useRef(gateway);
  const localChat = useMemo(() => normalizeAiChat(preferences.aiChat), [preferences.aiChat]);
  const [geminiProfile, saveGeminiProfile] = useGeminiProfile();
  // IA réellement utilisée : profil Gemini (stocké sur l'appareil) s'il est actif, sinon l'IA locale.
  const chat = useMemo(() => resolveActiveAiChat(localChat, geminiProfile), [localChat, geminiProfile]);
  const selectModel = (model: string) => {
    if (geminiProfile.active) void saveGeminiProfile({ model });
    else void setAiChat({ ...localChat, model });
  };
  const locked = useMemo(() => preferences.aiLockedPaths ?? [], [preferences.aiLockedPaths]);
  const graphGroups = useMemo(() => normalizeGraphGroups(preferences.graphGroups), [preferences.graphGroups]);
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [active, setActiveState] = useState<AiConversation>(() => getAiSessionConversation(vaultKey) ?? newConversation(new Date(), vaultKey));
  // Menu contextuel clic droit sur une conversation (suppression).
  const [contextMenu, setContextMenu] = useState<{ conversationId: string; title: string; x: number; y: number } | null>(null);
  const conversationsRef = useRef(conversations);
  // « Renommer » : conversation en cours de renommage et nom saisi.
  const [renameTarget, setRenameTarget] = useState<{ conversationId: string } | null>(null);
  const [renameText, setRenameText] = useState('');
  const activeRef = useRef(active);
  // Toute sélection venant de l'utilisatrice est mémorisée pour la session
  // (aiSession.ts), isolée par coffre actif.
  const setActive = useCallback(
    (next: AiConversation) => {
      const tagged = next.vaultId === vaultKey ? next : { ...next, vaultId: vaultKey };
      setActiveState(tagged);
      setAiSessionConversation(tagged, vaultKey);
    },
    [vaultKey],
  );
  const [input, setInput] = useState(() => sessionComposer(vaultKey).text);
  const [cursor, setCursor] = useState(() => sessionComposer(vaultKey).text.length);
  const [attachments, setAttachments] = useState<AiAttachmentRef[]>(() => sessionComposer(vaultKey).attachments);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const composerBoxRef = useRef<View | null>(null);
  // Bulle « + » : outils, harnais, skills (AiSetupMenu.tsx).
  const [setupMenu, setSetupMenu] = useState<{ open: boolean; anchor: Rect | null }>({ open: false, anchor: null });
  const plusRef = useRef<View>(null);
  const { file: setupFile } = useAiSetupFile();
  const [vaultNotes, setVaultNotes] = useState<AiNoteAttachmentRef[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [includeNoteOverride, setIncludeNoteOverride] = useState<boolean | null>(null);
  const includeNote = includeNoteOverride ?? chat.includeCurrentNote;
  const [localError, setError] = useState<string | null>(null);
  const [runtime, setRuntime] = useState<AiRuntimeSnapshot>(() => getAiRuntimeSnapshot());
  const [listOpen, setListOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const loadedRef = useRef(false);
  const draftsReadyRef = useRef(false);
  const persistDraftsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef(input);
  const attachmentsRef = useRef(attachments);
  const scrollRef = useRef<ScrollView>(null);
  const notesLoadedRef = useRef(false);
  const composerRef = useRef<TextInput>(null);

  const flushDraftsToVault = useCallback(() => {
    const vault = typeof window !== 'undefined' ? window.vault : undefined;
    if (!vault?.writeNote) return;
    void vault.writeNote(AI_DRAFTS_PATH, serializeAiDrafts(listAiSessionDrafts(vaultKeyRef.current))).catch(() => undefined);
  }, []);

  const scheduleDraftsPersist = useCallback(
    (immediate: boolean) => {
      if (persistDraftsTimerRef.current) {
        clearTimeout(persistDraftsTimerRef.current);
        persistDraftsTimerRef.current = null;
      }
      if (immediate) {
        flushDraftsToVault();
        return;
      }
      persistDraftsTimerRef.current = setTimeout(() => {
        persistDraftsTimerRef.current = null;
        flushDraftsToVault();
      }, 400);
    },
    [flushDraftsToVault],
  );

  const applyComposer = useCallback(
    (conversationId: string) => {
      const composer = composerFromDraft(getAiSessionDraft(conversationId, vaultKey));
      setInput(composer.text);
      setCursor(composer.text.length);
      setAttachments(composer.attachments);
    },
    [vaultKey],
  );

  const selectConversation = useCallback(
    (next: AiConversation) => {
      setAiSessionDraft(active.id, input, attachments, new Date(), vaultKey);
      scheduleDraftsPersist(true);
      setActive(next);
      applyComposer(next.id);
    },
    [active.id, applyComposer, attachments, input, scheduleDraftsPersist, setActive, vaultKey],
  );

  // Bouton « + » (à côté de « Conversations »), bouton « Nouvelle » et
  // Ctrl/Cmd+N sur la page : nouvelle conversation vide, sélectionnée,
  // champ de saisie focalisé. Si l'active est déjà vide (sans brouillon),
  // on la réutilise : pas de doublons vides.
  const startNewConversation = useCallback(() => {
    setAiSessionDraft(active.id, input, attachments);
    scheduleDraftsPersist(true);
    const { conversation, reused } = resolveNewConversation(active, { text: input, attachments }, new Date(), vaultKey);
    if (!reused) {
      setActive(conversation);
      applyComposer(conversation.id);
    }
    setError(null);
    setListOpen(false);
    // Après le rendu (la liste étroite se referme, le champ redevient éditable).
    setTimeout(() => composerRef.current?.focus(), 0);
  }, [active, applyComposer, attachments, input, scheduleDraftsPersist, setActive, vaultKey]);
  const startNewRef = useRef(startNewConversation);
  useEffect(() => {
    startNewRef.current = startNewConversation;
  }, [startNewConversation]);
  const gatewayEnabled = gateway.enabled;
  useEffect(() => {
    // Page Assistant uniquement (dans Notes, Ctrl/Cmd+N crée une note).
    if (!isPage || !gatewayEnabled || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isNewConversationShortcut(event)) return;
      event.preventDefault();
      startNewRef.current();
    };
    // En phase de capture : le champ de saisie (react-native-web) arrête la
    // propagation de keydown, un écouteur en phase de bouillonnement ne
    // recevrait rien quand le curseur est dans le champ.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [gatewayEnabled, isPage]);

  const loadVaultNotes = useCallback(async () => {
    const vault = typeof window !== 'undefined' ? window.vault : undefined;
    if (!vault?.listTree) return;
    setNotesLoading(true);
    try {
      setVaultNotes(listAiAttachableNotes(await getSharedVaultTree()));
      notesLoadedRef.current = true;
    } catch {
      setVaultNotes([]);
    } finally {
      setNotesLoading(false);
    }
  }, []);

  const ensureVaultNotes = useCallback(() => {
    if (!notesLoadedRef.current) void loadVaultNotes();
  }, [loadVaultNotes]);

  useEffect(() => {
    if (findOpenWikilinkQuery(input, cursor)) ensureVaultNotes();
  }, [input, cursor, ensureVaultNotes]);

  useEffect(() => {
    let cancelled = false;
    notesLoadedRef.current = false;
    draftsReadyRef.current = false;
    const load = async () => {
      const initialSession = getAiSessionConversation(vaultKey) ?? newConversation(new Date(), vaultKey);
      setContextMenu(null);
      setConversations([]);
      setActiveState(initialSession);
      applyComposer(initialSession.id);
      const vault = typeof window !== 'undefined' ? window.vault : undefined;
      if (!vault?.readNote) {
        draftsReadyRef.current = true;
        return;
      }
      try {
        const [conversationsText, draftsText] = await Promise.all([
          readWithLegacyFallback((p) => vault.readNote(p), AI_CONVERSATIONS_PATH, LEGACY_CONVERSATIONS_PATH),
          readWithLegacyFallback((p) => vault.readNote(p), AI_DRAFTS_PATH, LEGACY_DRAFTS_PATH),
        ]);
        if (cancelled) return;
        mergeAiDraftsFromFile(parseAiDrafts(draftsText), vaultKey);
        const rawParsed = parseAiConversations(conversationsText);
        const parsed = scopeConversationsToVault(rawParsed, vaultKey);
        const snap = getAiRuntimeSnapshot();
        const snapVault = snap.vaultId ?? snap.conversation?.vaultId ?? 'default';
        const snapForThisVault = snapVault === vaultKey;
        const runningId = snap.busy && snapForThisVault ? snap.conversationId : null;
        const finalized = finalizeInterruptedConversations(parsed, runningId);
        const withRuntime =
          snapForThisVault && snap.conversation
          ? upsertConversation(finalized.list, adoptCustomTitle(snap.conversation, finalized.list.find((c) => c.id === snap.conversation?.id)))
          : finalized.list;
        let session = getAiSessionConversation(vaultKey);
        if (session && lastMessageIsPendingUser(session) && session.id !== runningId) {
          session = withInterruptedReply(session);
          setAiSessionConversation(session, vaultKey);
        }
        // Conversation de session absente du fichier (écriture échouée) :
        // on la réintègre à la liste plutôt que de la perdre, et on
        // réécrit le fichier pour qu'elle survive à un redémarrage.
        const list =
          session && session.messages.length > 0 && !withRuntime.some((c) => c.id === session.id)
            ? upsertConversation(withRuntime, session)
            : withRuntime;
        if (aiHistoryNeedsWrite(parsed, list)) {
          void persistAiConversationsList(createVaultAiPersistence(), list);
        }
        const resolved = resolveInitialConversation(list, session);
        setConversations(list);
        if (resolved) {
          setActiveState(resolved);
          setAiSessionConversation(resolved, vaultKey);
          applyComposer(resolved.id);
        }
      } catch {
        /* coffre indisponible */
      } finally {
        loadedRef.current = true;
        draftsReadyRef.current = true;
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [applyComposer, vaultKey]);

  const persist = useCallback((list: AiConversation[], removedIds: readonly string[] = []) => {
    setConversations(list);
    // Relire le disque avant d'écrire (la synchro a pu y déposer les
    // conversations d'un autre appareil), en file partagée avec le runtime.
    void persistAiConversationsList(createVaultAiPersistence(), list, removedIds);
  }, []);

  const removeConversation = useCallback(
    (conversationId: string) => {
      setContextMenu(null);
      const snap = getAiRuntimeSnapshot();
      if (snap.busy && snap.conversationId === conversationId) {
        stopAiTurn();
      }
      const { conversations: nextList, nextActive, deletedActive } = deleteConversation(
        conversationsRef.current,
        conversationId,
        activeRef.current,
        vaultKey,
      );
      clearAiSessionDraft(conversationId, vaultKey);
      scheduleDraftsPersist(true);
      persist(nextList, [conversationId]);
      if (deletedActive) {
        setActive(nextActive);
        applyComposer(nextActive.id);
      }
    },
    [applyComposer, persist, scheduleDraftsPersist, setActive, vaultKey],
  );

  const openRename = useCallback((conversationId: string) => {
    setContextMenu(null);
    const target =
      conversationsRef.current.find((c) => c.id === conversationId) ?? (activeRef.current.id === conversationId ? activeRef.current : undefined);
    setRenameText(target?.title ?? '');
    setRenameTarget({ conversationId });
  }, []);

  const submitRename = useCallback(() => {
    if (!renameTarget) return;
    // Nom vide : refusé, la fenêtre reste ouverte.
    if (!normalizeConversationTitle(renameText)) return;
    const id = renameTarget.conversationId;
    const list = conversationsRef.current;
    const inList = list.some((c) => c.id === id);
    const source = inList ? list : activeRef.current.id === id ? [activeRef.current, ...list] : list;
    const { conversations: renamedList, renamed } = renameConversation(source, id, renameText);
    setRenameTarget(null);
    if (!renamed) return;
    const nextList = inList ? renamedList : renamedList.filter((c) => c.id !== id || c.messages.length > 0);
    if (activeRef.current.id === id) {
      setActive({ ...activeRef.current, title: renamed.title, titleCustom: true, titleUpdatedAt: renamed.titleUpdatedAt, updatedAt: renamed.updatedAt });
    }
    // Une conversation encore vide n'est pas enregistrée : son nom partira avec son premier message.
    if (inList || renamed.messages.length > 0) persist(nextList);
    else setConversations(nextList);
  }, [persist, renameTarget, renameText, setActive]);

  // Fermeture du menu contextuel clic droit (Escape ou clic ailleurs).
  useEffect(() => {
    if (!contextMenu || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    const onPointer = () => setContextMenu(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', onPointer);
    };
  }, [contextMenu]);

  const persistRef = useRef(persist);
  useEffect(() => {
    vaultKeyRef.current = vaultKey;
    gatewayRef.current = gateway;
    conversationsRef.current = conversations;
    activeRef.current = active;
    persistRef.current = persist;
    inputRef.current = input;
    attachmentsRef.current = attachments;
  }, [vaultKey, gateway, conversations, active, persist, input, attachments]);

  // Mémorise le brouillon courant. On n'écrit pas un champ encore vide
  // avant d'avoir relu le fichier (sinon on écraserait le brouillon disque).
  useEffect(() => {
    inputRef.current = input;
    attachmentsRef.current = attachments;
    if (!draftsReadyRef.current && isAiDraftEmpty(input, attachments)) return;
    setAiSessionDraft(active.id, input, attachments, new Date(), vaultKey);
    if (draftsReadyRef.current) scheduleDraftsPersist(false);
  }, [active.id, attachments, input, scheduleDraftsPersist, vaultKey]);

  // Fermeture du panneau / de la page : figer le brouillon en session et
  // l'écrire tout de suite (effet séparé, pour ne pas mélanger avec l'annulation).
  useEffect(() => {
    return () => {
      if (persistDraftsTimerRef.current) {
        clearTimeout(persistDraftsTimerRef.current);
        persistDraftsTimerRef.current = null;
      }
      setAiSessionDraft(activeRef.current.id, inputRef.current, attachmentsRef.current, new Date(), vaultKeyRef.current);
      const vault = typeof window !== 'undefined' ? window.vault : undefined;
      if (!vault?.writeNote) return;
      void vault.writeNote(AI_DRAFTS_PATH, serializeAiDrafts(listAiSessionDrafts(vaultKeyRef.current))).catch(() => undefined);
    };
  }, []);

  // Génération partagée (page et panneau) : continue après démontage.
  useEffect(() => {
    return subscribeAiRuntime((snap) => {
      setRuntime(snap);
      if (!snap.conversation) return;
      const snapVault = snap.vaultId ?? snap.conversation.vaultId ?? 'default';
      if (snapVault !== vaultKeyRef.current) return;
      // Une génération partie avant un renommage revient avec l'ancien titre :
      // le titre choisi à la main est conservé.
      const fromList = conversationsRef.current.find((c) => c.id === snap.conversation?.id);
      const fromActive = activeRef.current.id === snap.conversation.id ? activeRef.current : undefined;
      const known =
        fromActive?.titleCustom && (!fromList?.titleCustom || (fromActive.titleUpdatedAt ?? '') >= (fromList.titleUpdatedAt ?? ''))
          ? fromActive
          : fromList;
      const next = adoptCustomTitle(snap.conversation, known);
      setConversations((list) => upsertConversation(list, next));
      if (activeRef.current.id === next.id) setActiveState(next);
    });
  }, []);

  // Suggestion ouverte depuis une notification : ajoutée comme message
  // assistant (Copier / Insérer restent un clic). Si le panneau n'était
  // pas monté, la file d'attente livrera le texte à l'abonnement.
  useEffect(() => {
    return subscribeAiSuggestion((text) => {
      const body = text.trim();
      if (!body) return;
      const now = new Date().toISOString();
      const current = activeRef.current;
      const assistant: AiStoredMessage = { id: newAiMessageId(), role: 'assistant', content: body, at: now };
      const next: AiConversation = {
        ...current,
        title: current.messages.length === 0 ? titleAfterMessage(current, 'Suggestions') : current.title,
        updatedAt: now,
        messages: [...current.messages, assistant],
      };
      setActive(next);
      persistRef.current(upsertConversation(conversationsRef.current, next));
      requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
    });
  }, [setActive]);

  const busy = runtime.busy;
  const busyHere = busy && runtime.conversationId === active.id;
  const busyElsewhere = busy && runtime.conversationId !== active.id;
  const regenerating = busyHere && runtime.regenerating;
  const reviewingHere = busyHere && runtime.reviewing;
  const draft = busyHere ? runtime.draft : '';
  const error =
    localError ??
    (!runtime.conversation || runtime.conversation.id === active.id || runtime.conversationId === active.id
      ? runtime.error
      : null);

  useEffect(() => {
    if (draft) requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: false }));
  }, [draft]);

  const stop = () => {
    stopAiTurn();
  };

  // Réglage de la conversation : le sien, ou le défaut du coffre tant qu'elle
  // n'a rien modifié. Enregistré dès qu'elle a des messages (sinon avec le
  // premier message, dans la conversation).
  const activeSetup: AiSetup = active.setup ?? setupFile.defaults;
  const changeSetup = (next: AiSetup | undefined) => {
    const current = activeRef.current;
    const at = new Date().toISOString();
    const hasMessages = current.messages.length > 0;
    const { setup: _old, ...rest } = current;
    void _old;
    const updated: AiConversation = { ...rest, ...(next ? { setup: next } : {}), updatedAt: hasMessages ? at : current.updatedAt };
    setActive(updated);
    if (hasMessages) persist(upsertConversation(conversationsRef.current, updated));
  };

  const openSetupMenu = () => {
    const node = plusRef.current as (View & { measureInWindow?: View['measureInWindow'] }) | null;
    if (node?.measureInWindow) {
      node.measureInWindow((x, y, width, height) => setSetupMenu({ open: true, anchor: { x, y, width, height } }));
    } else {
      setSetupMenu({ open: true, anchor: null });
    }
  };

  const insertIntoInput = (text: string) => {
    const joined = input.trim() ? `${input.replace(/\s+$/, '')}\n\n${text}` : text;
    setInput(joined);
    setCursor(joined.length);
  };

  const attachNote = useCallback(
    (note: AiNoteAttachmentRef) => {
      const allowed = canAttachNote(gateway, locked, note.relPath);
      if (!allowed.ok) {
        setError(allowed.reason);
        return false;
      }
      let accepted = true;
      setAttachments((current) => {
        if (current.length >= AI_ATTACHMENTS_MAX && !current.some((item) => isVaultNoteAttachment(item) && item.relPath === note.relPath)) {
          accepted = false;
          return current;
        }
        return addAiAttachment(current, note);
      });
      if (!accepted) {
        setError(`Tu as atteint la limite de ${AI_ATTACHMENTS_MAX} notes jointes.`);
        return false;
      }
      setError(null);
      return true;
    },
    [gateway, locked],
  );

  const attachRawFiles = useCallback(
    async (rawFiles: readonly RawPickedFile[]) => {
      if (rawFiles.length === 0) return;
      const remaining = AI_ATTACHMENTS_MAX - attachmentsRef.current.length;
      if (remaining <= 0) {
        setError(`Tu as atteint la limite de ${AI_ATTACHMENTS_MAX} pièces jointes.`);
        return;
      }
      const batch = rawFiles.slice(0, remaining);
      const { added, errors } = await ingestRawExternalFiles(batch);
      if (added.length > 0) {
        setAttachments((current) => {
          let next = current;
          for (const item of added) next = addAiAttachment(next, item);
          return next;
        });
      }
      const msgs = [...errors];
      if (rawFiles.length > remaining) {
        msgs.push(`Limite de ${AI_ATTACHMENTS_MAX} pièces jointes atteinte : certains fichiers ont été ignorés.`);
      }
      if (msgs.length > 0) setError(msgs.join(' '));
      else setError(null);
    },
    [],
  );

  const handlePickExternalFiles = useCallback(async () => {
    try {
      const rawFiles = await pickExternalFiles();
      await attachRawFiles(rawFiles);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Impossible d’ouvrir le sélecteur de fichiers.');
    }
  }, [attachRawFiles]);

  // Collage (captures d'écran, images, fichiers) et glisser-déposer sur web / Electron.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = composerBoxRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== 'function') return;

    const onPaste = (event: ClipboardEvent) => {
      const files: File[] = [];
      const items = event.clipboardData?.items;
      if (items) {
        for (let i = 0; i < items.length; i += 1) {
          if (items[i].kind === 'file') {
            const f = items[i].getAsFile();
            if (f) files.push(f);
          }
        }
      }
      if (files.length === 0) return;
      event.preventDefault();
      void browserFilesToRaw(files).then(attachRawFiles);
    };

    const onDragOver = (event: DragEvent) => {
      if (!event.dataTransfer?.types?.includes('Files')) return;
      event.preventDefault();
      setDragOver(true);
    };

    const onDragLeave = (event: DragEvent) => {
      if (event.relatedTarget && node.contains(event.relatedTarget as Node)) return;
      setDragOver(false);
    };

    const onDrop = (event: DragEvent) => {
      setDragOver(false);
      const list = event.dataTransfer?.files;
      if (!list || list.length === 0) return;
      event.preventDefault();
      void browserFilesToRaw(list).then(attachRawFiles);
    };

    node.addEventListener('paste', onPaste);
    node.addEventListener('dragover', onDragOver);
    node.addEventListener('dragleave', onDragLeave);
    node.addEventListener('drop', onDrop);
    return () => {
      node.removeEventListener('paste', onPaste);
      node.removeEventListener('dragover', onDragOver);
      node.removeEventListener('dragleave', onDragLeave);
      node.removeEventListener('drop', onDrop);
    };
  }, [attachRawFiles]);

  const send = async (text: string) => {
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0) || busy) return;
    if (!gateway.enabled) {
      setError('L’IA n’est pas activée. Va dans Paramètres → 🤖 IA / Passerelle et coche « Activer la passerelle IA ».');
      return;
    }
    setError(null);
    const pendingAttachments = attachments;
    clearAiSessionDraft(active.id, vaultKey);
    scheduleDraftsPersist(true);
    setInput('');
    setCursor(0);
    setAttachments([]);
    const now = new Date().toISOString();
    const userMsg: AiStoredMessage = {
      id: newAiMessageId(),
      role: 'user',
      content: trimmed,
      at: now,
      attachments: pendingAttachments.length > 0 ? pendingAttachments : undefined,
      ...(includeNote && currentNote ? { openNote: { relPath: currentNote.relPath, name: currentNote.name } } : {}),
    };
    // Le réglage en vigueur est figé dans la conversation au premier message :
    // changer le défaut plus tard ne modifie pas une conversation commencée.
    const setupNow = active.setup ?? (isEmptySetup(setupFile.defaults) ? undefined : normalizeAiSetup(setupFile.defaults));
    const started: AiConversation = {
      ...active,
      ...(setupNow ? { setup: setupNow } : {}),
      title: active.messages.length === 0 ? titleAfterMessage(active, titleFromUserText(trimmed || pendingAttachments[0]?.name || '')) : active.title,
      updatedAt: now,
      messages: [...active.messages, userMsg],
    };
    setActive(started);
    const onAlwaysAllowFile = async (targetVaultId: string, relPath: string) => {
      const updated = addAlwaysAllowedFile(gatewayRef.current, targetVaultId || vaultKey, relPath);
      gatewayRef.current = updated;
      await setAiGateway(updated);
    };
    const vault = createRendererAiVault(async () => ({ settings: gatewayRef.current, locked }), chat.name, () => graphGroups, () => vaultLinkIndex.getSnapshot());
    startAiTurn({
      conversation: started,
      settings: chat,
      gateway: gatewayRef.current,
      history: toHistory(started.messages.slice(0, -1)),
      userText: trimmed || 'Voici des pièces jointes.',
      includeNote,
      note: currentNote,
      attachments: pendingAttachments,
      http: resolveAiHttp(),
      vault,
      persist: createVaultAiPersistence(),
      setup: setupNow,
      vaultId: vaultKey,
      onAlwaysAllowFile,
    });
  };

  // Renvoie le dernier message utilisateur (📎 et texte inclus) et
  // remplace la dernière réponse, en conservant l'ancienne comme variante
  // navigable. Ne touche pas au brouillon du champ de saisie.
  const regenerate = () => {
    const turn = findRegenerableTurn(activeRef.current.messages);
    if (!turn || busy) return;
    if (!gateway.enabled) {
      setError('L’IA n’est pas activée. Va dans Paramètres → 🤖 IA / Passerelle et coche « Activer la passerelle IA ».');
      return;
    }
    setError(null);
    const onAlwaysAllowFile = async (targetVaultId: string, relPath: string) => {
      const updated = addAlwaysAllowedFile(gatewayRef.current, targetVaultId || vaultKey, relPath);
      gatewayRef.current = updated;
      await setAiGateway(updated);
    };
    const vault = createRendererAiVault(async () => ({ settings: gatewayRef.current, locked }), chat.name, () => graphGroups, () => vaultLinkIndex.getSnapshot());
    startAiTurn({
      conversation: activeRef.current,
      settings: chat,
      gateway: gatewayRef.current,
      history: toHistory(activeRef.current.messages.slice(0, turn.userIndex)),
      userText: userTextForRegenerate(turn.user),
      includeNote,
      note: currentNote,
      attachments: turn.user.attachments,
      http: resolveAiHttp(),
      vault,
      persist: createVaultAiPersistence(),
      replaceAssistantId: turn.assistant.id,
      setup: activeRef.current.setup ?? setupFile.defaults,
      vaultId: vaultKey,
      onAlwaysAllowFile,
    });
  };

  // ⚑ Signaler la dernière réponse : signalement enregistré tout de suite
  // (stockage privé de l'appli), examen silencieux par l'Assistant, rapport
  // complété, puis régénération automatique qui tient compte du rapport.
  // Si l'examen échoue, le signalement brut est conservé et sert à régénérer.
  // Stop pendant l'examen : le signalement reste enregistré, pas de régénération.
  const submitReport = async (kinds: AiReportKind[], detail: string) => {
    setReportOpen(false);
    const current = activeRef.current;
    const turn = findRegenerableTurn(current.messages);
    if (!turn || busy || !gateway.enabled) return;
    const faulty = turn.assistant;
    const variantIndex = currentVariantIndex(faulty);
    let report: AiReport = {
      id: newAiReportId(),
      at: new Date().toISOString(),
      vaultId: vaultKey,
      conversationId: current.id,
      messageId: faulty.id,
      variantIndex,
      userRequest: turn.user.content,
      faultyAnswer: faulty.content,
      kinds,
      ...(detail ? { detail } : {}),
      sources: sourcesFromProcess(faulty.processVariants?.[variantIndex] ?? faulty.process),
      lesson: fallbackLesson(kinds, detail),
      status: 'review_failed',
    };
    await saveAiReport(report).catch(() => undefined);
    const vault = createRendererAiVault(async () => ({ settings: gatewayRef.current, locked }), chat.name, () => graphGroups, () => vaultLinkIndex.getSnapshot());
    const history = toHistory(current.messages.slice(0, turn.userIndex));
    const review = await runAiReviewTurn({
      conversation: current,
      settings: chat,
      gateway: gatewayRef.current,
      history: [...history, { role: 'user', content: userTextForRegenerate(turn.user) }, { role: 'assistant', content: faulty.content }],
      userText: '',
      includeNote,
      note: currentNote,
      attachments: turn.user.attachments,
      http: resolveAiHttp(),
      vault,
      setup: current.setup ?? setupFile.defaults,
      vaultId: vaultKey,
      reviewPrompt: buildReviewPrompt(report),
    });
    if (!review.ok && review.stopped) return;
    const parsed = review.ok ? parseReviewOutput(review.text) : null;
    if (parsed) {
      report = { ...report, review: parsed.review, lesson: parsed.lesson, status: 'done' };
      await saveAiReport(report).catch(() => undefined);
    }
    // La conversation a pu changer pendant l'examen (suppression…) : on ne
    // régénère que si la réponse signalée est toujours la dernière.
    const after = findRegenerableTurn(activeRef.current.messages);
    if (!after || after.assistant.id !== faulty.id || getAiRuntimeSnapshot().busy) return;
    startAiTurn({
      conversation: activeRef.current,
      settings: chat,
      gateway: gatewayRef.current,
      history: toHistory(activeRef.current.messages.slice(0, after.userIndex)),
      userText: userTextForRegenerate(after.user),
      includeNote,
      note: currentNote,
      attachments: after.user.attachments,
      http: resolveAiHttp(),
      vault,
      persist: createVaultAiPersistence(),
      replaceAssistantId: faulty.id,
      setup: activeRef.current.setup ?? setupFile.defaults,
      vaultId: vaultKey,
      reportContext: report,
    });
  };

  const showVariant = (messageId: string, index: number) => {
    if (busyHere) return;
    const current = activeRef.current;
    const nextMessages = current.messages.map((item) => (item.id === messageId ? selectAiVariant(item, index) : item));
    const next: AiConversation = { ...current, messages: nextMessages };
    setActive(next);
    persist(upsertConversation(conversationsRef.current, next));
  };

  const copy = async (id: string, text: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      setError('Impossible de copier.');
    }
  };

  if (!gateway.enabled) {
    return (
      <View style={[styles.body, { padding: 16, gap: 10, alignItems: 'flex-start' }]}>
        <Text style={[styles.title, { color: theme.text }]}>{chat.name}</Text>
        <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 20 }}>
          Active l’IA dans Paramètres → 🤖 IA / Passerelle (« Activer la passerelle IA ») pour parler avec{' '}
          {assistantWithArticle(chat.name)}. Tu pourras alors lui demander d’explorer tes notes, toujours en lecture seule.
        </Text>
        {onOpenSettings ? <AiBtn theme={theme} label="Ouvrir les paramètres" accent onPress={onOpenSettings} /> : null}
      </View>
    );
  }

  const fontSize = isPage ? 15 : 14;
  const lineHeight = isPage ? 22 : 20;
  const regenerableTurn = findRegenerableTurn(active.messages);

  const conversationItems = (
    <>
      {conversations.length === 0 && <Text style={{ color: theme.textMuted, padding: 8 }}>Aucune conversation enregistrée.</Text>}
      {conversations.map((c) => {
        const webContextProps =
          Platform.OS === 'web'
            ? ({
                onContextMenu: (e: { preventDefault: () => void; stopPropagation: () => void; clientX: number; clientY: number }) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const menuW = 220;
                  const menuH = 88;
                  const x = Math.max(8, Math.min(e.clientX, windowWidth - menuW - 8));
                  const y = Math.max(8, Math.min(e.clientY, windowHeight - menuH - 8));
                  setContextMenu({ conversationId: c.id, title: c.title, x, y });
                },
              } as Record<string, unknown>)
            : {};
        return (
          <View key={c.id} {...webContextProps}>
            <Pressable
              onPress={() => {
                setContextMenu(null);
                selectConversation(c);
                setError(null);
                setListOpen(false);
              }}
              onLongPress={() => {
                setContextMenu({
                  conversationId: c.id,
                  title: c.title,
                  x: Math.max(8, Math.min(40, windowWidth - 228)),
                  y: Math.max(8, Math.min(120, windowHeight - 96)),
                });
              }}
              accessibilityRole="button"
              accessibilityLabel={`Ouvrir la conversation ${c.title}`}
              style={[styles.listItem, c.id === active.id && { backgroundColor: `${theme.accent}22` }]}
            >
              <Text style={{ color: theme.text }} numberOfLines={1}>
                {c.title}
              </Text>
            </Pressable>
          </View>
        );
      })}
    </>
  );

  const newConversationPlus = (
    <Pressable
      onPress={startNewConversation}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={isPage ? 'Nouvelle conversation (Ctrl+N)' : 'Nouvelle conversation'}
      style={[styles.plusBtn, { borderColor: theme.border }]}
    >
      <Text style={{ color: theme.text, fontSize: 18, lineHeight: 20, fontWeight: '600' }}>＋</Text>
    </Pressable>
  );

  const onComposerKeyPress = isPage
    ? (event: { nativeEvent: unknown; preventDefault?: () => void }) => {
        // Entrée = envoyer, Maj+Entrée = retour à la ligne (clavier physique,
        // donc web/desktop ; en natif Entrée reste un retour à la ligne et
        // le bouton Envoyer fait le travail).
        if (Platform.OS !== 'web') return;
        if (!shouldSendOnEnter(event.nativeEvent as { key?: string; shiftKey?: boolean; isComposing?: boolean })) return;
        event.preventDefault?.();
        void send(input);
      }
    : undefined;

  const wikilinkQuery = findOpenWikilinkQuery(input, cursor);
  const wikilinkSuggestions = wikilinkQuery
    ? filterAiAttachableNotes(vaultNotes, wikilinkQuery.query).slice(0, 8)
    : [];

  const pickWikilink = (note: AiNoteAttachmentRef) => {
    const applied = applyWikilinkPick(input, cursor, note.name);
    if (!applied) return;
    if (attachNote(note)) {
      setInput(applied.text);
      setCursor(applied.cursor);
    }
  };

  return (
    <View style={[styles.body, wide && styles.pageRow]}>
      {wide && (
        <View style={[styles.pageSide, { borderRightColor: theme.border }]}>
          <View style={[styles.header, styles.sideHeader, { borderBottomColor: theme.border }]}>
            <Text style={[styles.title, { color: theme.text, flex: 1 }]}>Conversations</Text>
            {newConversationPlus}
          </View>
          <ScrollView style={styles.thread} accessibilityLabel="Conversations enregistrées">
            {conversationItems}
          </ScrollView>
        </View>
      )}
      <View style={isPage ? styles.pageMainWrap : styles.body}>
        <View style={isPage ? styles.pageMain : styles.body}>
          <View style={[styles.header, { borderBottomColor: theme.border }]}>
            <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>
              {chat.name}
            </Text>
            <View style={styles.headerBtns}>
              <AiBtn theme={theme} label="Nouvelle" a11y="Nouvelle conversation" onPress={startNewConversation} />
              {!wide && <AiBtn theme={theme} label={listOpen ? 'Fermer' : 'Historique'} onPress={() => setListOpen((v) => !v)} />}
            </View>
          </View>

          {listOpen && !wide && (
            <>
              {/* Écran étroit (Android, fenêtre < 900 px) : la liste s'ouvre
                  sous l'en-tête ; son propre « Conversations » porte le +. */}
              <View style={[styles.header, styles.sideHeader, { borderBottomColor: theme.border }]}>
                <Text style={[styles.title, { color: theme.text, flex: 1, fontSize: 13 }]}>Conversations</Text>
                {newConversationPlus}
              </View>
              <ScrollView style={[styles.list, { borderBottomColor: theme.border }]}>{conversationItems}</ScrollView>
            </>
          )}

          <ScrollView ref={scrollRef} style={styles.thread} contentContainerStyle={styles.threadContent} onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}>
            {isPage && active.messages.length === 0 && !busyHere && (
              <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 20, padding: 4 }}>
                Écris à {assistantWithArticle(chat.name)} ci-dessous, ou joins une note avec 📎. Tes notes sont lues en lecture seule (verrous 🔒 et autorisations de la
                passerelle respectés) et ne modifie rien sans ton clic sur « Insérer dans la note ».
              </Text>
            )}
            {active.messages.map((msg, index) => {
              const isLastAssistant = regenerableTurn?.assistantIndex === index;
              const regeneratingThis = regenerating && isLastAssistant;
              const displayed = regeneratingThis && draft ? draft : msg.content;
              const variants = variantCount(msg);
              const variantIndex = currentVariantIndex(msg);
              return (
              <View
                key={msg.id}
                style={[
                  styles.bubble,
                  msg.role === 'user'
                    ? { borderColor: userBubble.border, backgroundColor: userBubble.background }
                  : { borderColor: theme.border, backgroundColor: theme.background },
                ]}
              >
                {regeneratingThis ? (
                  <AiLiveHeader theme={theme} subject={assistantSubject(chat.name)} live={runtime.process} startedAt={runtime.startedAt} />
                ) : (
                  <Text style={[styles.who, { color: msg.role === 'user' ? userBubble.muted : theme.textMuted }]}>{msg.role === 'user' ? 'Toi' : chat.name}</Text>
                )}
                {regeneratingThis ? (
                  <>
                    <AiProcessView
                      theme={theme}
                      name={chat.name}
                      live
                      steps={runtime.process.steps}
                      reasoning={runtime.process.reasoning}
                      reasoningLive={runtime.process.reasoningLive}
                      onOpenPath={onOpenPath}
                    />
                    {runtime.pendingConfirm ? <InlineConfirmBubble request={runtime.pendingConfirm} theme={theme} /> : null}
                  </>
                ) : msg.role === 'assistant' && msg.process ? (
                  <AiProcessView theme={theme} name={chat.name} steps={msg.process.steps} reasoning={msg.process.reasoning} onOpenPath={onOpenPath} />
                ) : null}
                {isAiInterruptedMessage(msg) && !regeneratingThis ? (
                  <Text style={{ color: theme.textMuted, fontSize: 12, fontStyle: 'italic' }}>réponse interrompue</Text>
                ) : null}
                {msg.role === 'assistant' && (regeneratingThis || !isAiInterruptedMessage(msg) || (msg.content && msg.content !== AI_INTERRUPTED_TEXT)) ? (
                  <NoteRenderer content={displayed} theme={theme} onOpenWikilink={onOpenWikilink ?? (() => undefined)} />
                ) : msg.role === 'user' ? (
                  <Text selectable style={{ color: userBubble.text, fontSize, lineHeight }}>{msg.content}</Text>
                ) : null}
                {msg.role === 'user' && msg.attachments && msg.attachments.length > 0 ? (
                  <AiAttachmentChips items={msg.attachments} theme={theme} />
                ) : null}
                {msg.role === 'user' && msg.openNote ? <AiOpenNoteChip note={msg.openNote} theme={theme} /> : null}
                {msg.role === 'assistant' && !regeneratingThis && !isAiInterruptedMessage(msg) && (gateway.enabled || (msg.process?.steps?.length ?? 0) > 0) ? (() => {
                  const activity = summarizeAssistantTools(msg.process?.steps);
                  return (
                    <View
                      style={{
                        marginTop: 6,
                        paddingHorizontal: 8,
                        paddingVertical: 5,
                        borderRadius: 6,
                        borderWidth: 1,
                        borderColor: theme.border,
                        backgroundColor: theme.surface,
                        gap: 2,
                      }}
                      accessibilityLabel={activity.badgeText}
                    >
                      <Text style={{ color: activity.total > 0 ? theme.text : theme.textMuted, fontSize: 11, fontWeight: '600' }}>
                        {activity.badgeText}
                      </Text>
                      {activity.items.slice(0, 3).map((item) => (
                        <Text key={item.id} style={{ color: theme.textMuted, fontSize: 11 }} numberOfLines={1}>
                          · {item.label}
                          {item.detail ? ` — ${item.detail}` : ''}
                        </Text>
                      ))}
                      {activity.items.length > 3 ? (
                        <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                          · +{activity.items.length - 3} autre{activity.items.length - 3 > 1 ? 's' : ''} outil{activity.items.length - 3 > 1 ? 's' : ''}
                        </Text>
                      ) : null}
                    </View>
                  );
                })() : null}
                {msg.role === 'assistant' && (!isAiInterruptedMessage(msg) || (msg.content && msg.content !== AI_INTERRUPTED_TEXT)) ? (
                  <View style={styles.actions}>
                    <AiBtn
                      theme={theme}
                      label={copiedId === msg.id ? 'Copié' : 'Copier'}
                      disabled={regeneratingThis}
                      onPress={() => void copy(msg.id, displayed)}
                    />
                    <AiBtn
                      theme={theme}
                      label={isPage ? 'Insérer dans la note (à la fin)' : 'Insérer dans la note'}
                      a11y={isPage ? 'Ajouter la réponse à la fin de la note ouverte' : 'Insérer la suggestion dans la note ouverte'}
                      disabled={!onInsertIntoNote || !currentNote || regeneratingThis}
                      onPress={() => onInsertIntoNote?.(displayed)}
                    />
                    {isLastAssistant ? (
                      <AiBtn
                        theme={theme}
                        label="⚑ Signaler"
                        a11y="Signaler une faute importante dans cette réponse"
                        disabled={busy}
                        onPress={() => setReportOpen(true)}
                      />
                    ) : null}
                    {isLastAssistant ? (
                      <AiBtn
                        theme={theme}
                        label="↻ Régénérer"
                        a11y="Régénérer la réponse"
                        disabled={busy}
                        onPress={() => void regenerate()}
                      />
                    ) : null}
                    {variants > 0 && !regeneratingThis ? (
                      <View style={styles.variantNav} accessibilityLabel={`Variante ${variantIndex + 1} sur ${variants}`}>
                        <AiBtn
                          theme={theme}
                          label="◀"
                          a11y="Variante précédente"
                          disabled={busy || variantIndex <= 0}
                          onPress={() => showVariant(msg.id, variantIndex - 1)}
                        />
                        <Text style={[styles.variantIndex, { color: theme.textMuted }]}>
                          {variantIndex + 1}/{variants}
                        </Text>
                        <AiBtn
                          theme={theme}
                          label="▶"
                          a11y="Variante suivante"
                          disabled={busy || variantIndex >= variants - 1}
                          onPress={() => showVariant(msg.id, variantIndex + 1)}
                        />
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </View>
              );
            })}
            {reviewingHere ? (
              <View style={[styles.bubble, { borderColor: theme.border, backgroundColor: theme.background }]} accessibilityLabel="Examen du signalement en cours">
                <Text style={{ color: theme.textMuted, fontSize: 12, fontStyle: 'italic' }}>
                  ⚑ {assistantSubject(chat.name)} examine le signalement et prépare son rapport…
                </Text>
              </View>
            ) : null}
            {busyHere && !regenerating && !reviewingHere && (
              <View style={[styles.bubble, { borderColor: theme.border, backgroundColor: theme.background }]}>
                <AiLiveHeader theme={theme} subject={assistantSubject(chat.name)} live={runtime.process} startedAt={runtime.startedAt} />
                <AiProcessView
                  theme={theme}
                  name={chat.name}
                  live
                  steps={runtime.process.steps}
                  reasoning={runtime.process.reasoning}
                  reasoningLive={runtime.process.reasoningLive}
                  onOpenPath={onOpenPath}
                />
                {runtime.pendingConfirm ? <InlineConfirmBubble request={runtime.pendingConfirm} theme={theme} /> : null}
                {draft ? <Text style={{ color: theme.text, fontSize, lineHeight }}>{draft}</Text> : null}
              </View>
            )}
          </ScrollView>

          {error ? <Text style={[styles.error, { color: theme.danger }]}>{error}</Text> : null}
          {busyElsewhere ? (
            <View style={styles.composerRow}>
              <Text style={[styles.error, { color: theme.textMuted, flex: 1 }]}>{assistantSubject(chat.name)} écrit encore dans une autre conversation.</Text>
              <AiBtn theme={theme} label="Stop" a11y="Arrêter la réponse" onPress={stop} />
            </View>
          ) : null}

          <Pressable
            onPress={() => setIncludeNoteOverride(!includeNote)}
            style={styles.include}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: includeNote }}
          >
            <Text style={{ color: includeNote ? theme.accent : theme.textMuted, fontSize: 12 }}>
              {includeNote ? '☑' : '☐'} {isPage ? 'Joindre la note ouverte' : 'Inclure la note courante'}
              {currentNote ? ` (« ${currentNote.name} »)` : ' (aucune ouverte)'}
            </Text>
          </Pressable>

          {includeNote && currentNote ? (
            <AiOpenNoteChip note={currentNote} theme={theme} onRemove={() => setIncludeNoteOverride(false)} />
          ) : null}

          <View
            ref={composerBoxRef}
            style={[
              styles.composer,
              { borderTopColor: dragOver ? theme.accent : theme.border },
              dragOver ? { backgroundColor: theme.accent + '14' } : null,
            ]}
          >
            <AiAttachmentChips
              items={attachments}
              theme={theme}
              onRemove={(key) => setAttachments((current) => removeAiAttachment(current, key))}
            />
            {wikilinkSuggestions.length > 0 && (
              <View style={[styles.suggest, { borderColor: theme.border, backgroundColor: theme.surface }]} accessibilityLabel="Suggestions de notes">
                {wikilinkSuggestions.map((note) => {
                  const allowed = canAttachNote(gateway, locked, note.relPath);
                  return (
                    <Pressable
                      key={note.relPath}
                      onPress={() => (allowed.ok ? pickWikilink(note) : setError(allowed.reason))}
                      accessibilityRole="button"
                      accessibilityLabel={allowed.ok ? `Joindre « ${note.name} »` : `« ${note.name} » non joignable`}
                      style={styles.suggestRow}
                    >
                      <Text style={{ color: allowed.ok ? theme.text : theme.textMuted, fontSize: 13 }} numberOfLines={1}>
                        {allowed.ok ? '' : '🔒 '}
                        {note.name}
                      </Text>
                      <Text style={{ color: theme.textMuted, fontSize: 11 }} numberOfLines={1}>
                        {note.relPath}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
            <AiSetupPills theme={theme} setup={activeSetup} onPress={openSetupMenu} />
            <TextInput
              ref={composerRef}
              value={input}
              onChangeText={(value) => {
                setInput(value);
                if (value.length < input.length) setCursor(Math.min(cursor, value.length));
                else setCursor(value.length);
              }}
              onSelectionChange={(event) => setCursor(event.nativeEvent.selection.end)}
              placeholder={isPage ? `Écrire à ${assistantWithArticle(chat.name)}… (Entrée pour envoyer, Maj+Entrée pour un retour à la ligne, [[ pour joindre une note)` : `Écrire à ${assistantWithArticle(chat.name)}… ([[ pour joindre une note)`}
              placeholderTextColor={theme.textMuted}
              multiline
              editable={!busyHere}
              onSubmitEditing={() => void send(input)}
              onKeyPress={onComposerKeyPress}
              blurOnSubmit={Platform.OS === 'web'}
              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background, fontSize }]}
            />
            <View style={styles.composerRow}>
              <View ref={plusRef} collapsable={false}>
                <AiBtn
                  theme={theme}
                  label="＋"
                  a11y="Outils, harnais et skills"
                  disabled={busyHere}
                  onPress={openSetupMenu}
                />
              </View>
              <AiBtn
                theme={theme}
                label="📎"
                a11y="Joindre une note du coffre"
                disabled={busyHere}
                onPress={() => {
                  setPickerOpen(true);
                  void loadVaultNotes();
                }}
              />
              <AiBtn
                theme={theme}
                label="🖼️"
                a11y="Joindre une image ou un fichier (.txt, .md, .mdx, .pdf, .docx)"
                disabled={busyHere}
                onPress={() => void handlePickExternalFiles()}
              />
              <View style={styles.composerSpacer} />
              <AiModelPicker theme={theme} chat={chat} onSelect={(model) => selectModel(model)} />
              {busyHere ? (
                <AiBtn theme={theme} label="Stop" a11y="Arrêter la réponse" onPress={stop} />
              ) : (
                <AiBtn
                  theme={theme}
                  label="Envoyer"
                  accent
                  disabled={busy || (!input.trim() && attachments.length === 0)}
                  onPress={() => void send(input)}
                />
              )}
            </View>
          </View>
        </View>
      </View>
      <AiReportDialog
        visible={reportOpen}
        theme={theme}
        assistantName={assistantWithArticle(chat.name)}
        onCancel={() => setReportOpen(false)}
        onSubmit={(kinds, detail) => void submitReport(kinds, detail)}
      />
      <AiSetupMenu
        visible={setupMenu.open}
        anchor={setupMenu.anchor}
        theme={theme}
        chat={chat}
        gateway={gateway}
        locked={locked}
        setup={activeSetup}
        own={Boolean(active.setup)}
        onClose={() => setSetupMenu((m) => ({ ...m, open: false }))}
        onChange={changeSetup}
        onResetToDefaults={() => changeSetup(undefined)}
        onSelectModel={(model) => selectModel(model)}
        onInsertText={insertIntoInput}
        onOpenSettings={onOpenSettings}
      />
      <AiNotePicker
        visible={pickerOpen}
        theme={theme}
        notes={vaultNotes}
        loading={notesLoading}
        attachedPaths={attachments.filter(isVaultNoteAttachment).map((item) => item.relPath)}
        gateway={gateway}
        locked={locked}
        onClose={() => setPickerOpen(false)}
        onSelect={(note) => {
          attachNote(note);
        }}
        onDeny={(reason) => setError(reason)}
      />
      <Modal visible={renameTarget !== null} transparent animationType="fade" onRequestClose={() => setRenameTarget(null)}>
        <Pressable
          style={styles.renameBackdrop}
          onPress={() => setRenameTarget(null)}
          accessibilityRole="button"
          accessibilityLabel="Annuler le renommage"
        >
          <Pressable
            style={[styles.renameDialog, { backgroundColor: theme.surface, borderColor: theme.border }]}
            onPress={(e) => e.stopPropagation()}
          >
            <Text style={[styles.title, { color: theme.text }]}>Renommer la conversation</Text>
            <TextInput
              value={renameText}
              onChangeText={setRenameText}
              autoFocus
              selectTextOnFocus
              maxLength={120}
              returnKeyType="done"
              onSubmitEditing={submitRename}
              onKeyPress={(e) => {
                if ((e.nativeEvent as { key?: string }).key === 'Escape') setRenameTarget(null);
              }}
              placeholder="Nom de la conversation"
              placeholderTextColor={theme.textMuted}
              accessibilityLabel="Nouveau nom de la conversation"
              style={[styles.renameInput, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]}
            />
            <View style={styles.renameActions}>
              <Pressable
                onPress={() => setRenameTarget(null)}
                accessibilityRole="button"
                accessibilityLabel="Annuler le renommage"
                style={[styles.renameBtn, { borderColor: theme.border }]}
              >
                <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600' }}>Annuler</Text>
              </Pressable>
              <Pressable
                onPress={submitRename}
                disabled={!normalizeConversationTitle(renameText)}
                accessibilityRole="button"
                accessibilityState={{ disabled: !normalizeConversationTitle(renameText) }}
                accessibilityLabel="Valider le nouveau nom"
                style={[
                  styles.renameBtn,
                  { borderColor: theme.accent, backgroundColor: theme.accent, opacity: normalizeConversationTitle(renameText) ? 1 : 0.45 },
                ]}
              >
                <Text style={{ color: '#fff', fontSize: 13, fontWeight: '600' }}>Renommer</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
      {contextMenu ? (
        <View
          style={[
            styles.contextMenu,
            {
              left: contextMenu.x,
              top: contextMenu.y,
              backgroundColor: theme.surface,
              borderColor: theme.border,
            },
          ]}
          accessibilityLabel={`Menu de la conversation ${contextMenu.title}`}
        >
          <Pressable
            onPress={() => openRename(contextMenu.conversationId)}
            accessibilityRole="button"
            accessibilityLabel={`Renommer la conversation ${contextMenu.title}`}
            style={styles.contextMenuItem}
          >
            <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600' }}>✏️ Renommer</Text>
          </Pressable>
          <Pressable
            onPress={() => removeConversation(contextMenu.conversationId)}
            accessibilityRole="button"
            accessibilityLabel={`Supprimer la conversation ${contextMenu.title}`}
            style={styles.contextMenuItem}
          >
            <Text style={{ color: theme.danger, fontSize: 13, fontWeight: '600' }}>🗑️ Supprimer la conversation</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, minHeight: 0 },
  pageRow: { flexDirection: 'row' },
  pageSide: { width: 260, borderRightWidth: 1, minHeight: 0 },
  // Page : le fil de discussion garde une largeur lisible, centré.
  pageMainWrap: { flex: 1, minHeight: 0, alignItems: 'center' },
  pageMain: { flex: 1, minHeight: 0, width: '100%', maxWidth: 860 },
  header: { paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 1, gap: 6 },
  title: { fontSize: 15, fontWeight: '700' },
  sideHeader: { flexDirection: 'row', alignItems: 'center' },
  plusBtn: { minWidth: 32, minHeight: 32, borderRadius: 6, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  headerBtns: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  list: { maxHeight: 160, borderBottomWidth: 1 },
  listItem: { paddingHorizontal: 10, paddingVertical: 8 },
  thread: { flex: 1, minHeight: 0 },
  threadContent: { padding: 10, gap: 8, paddingBottom: 16 },
  bubble: { borderWidth: 1, borderRadius: 8, padding: 8, gap: 6 },
  who: { fontSize: 11, fontWeight: '600' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  variantNav: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  variantIndex: { fontSize: 12, fontWeight: '600', minWidth: 28, textAlign: 'center' },
  btn: { paddingVertical: 8, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, minHeight: 36, justifyContent: 'center' },
  error: { fontSize: 12, paddingHorizontal: 10, paddingVertical: 4 },
  include: { paddingHorizontal: 10, paddingVertical: 6 },
  composer: { borderTopWidth: 1, padding: 8, gap: 8 },
  composerRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  composerSpacer: { flex: 1 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, minHeight: 44, maxHeight: 120, fontSize: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 999, paddingVertical: 3, paddingHorizontal: 8, maxWidth: '100%' },
  chipRemove: { paddingLeft: 2 },
  suggest: { borderWidth: 1, borderRadius: 8, paddingVertical: 4, maxHeight: 180 },
  suggestRow: { paddingHorizontal: 10, paddingVertical: 6, gap: 1 },
  confirmBox: { borderWidth: 1, borderRadius: 8, padding: 10, gap: 6, marginVertical: 4 },
  confirmTitle: { fontSize: 13, fontWeight: '700' },
  confirmPreview: { fontSize: 12, borderWidth: 1, borderRadius: 6, padding: 6 },
  confirmBtns: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  contextMenu: {
    position: (Platform.OS === 'web' ? 'fixed' : 'absolute') as 'absolute',
    zIndex: 1000,
    minWidth: 210,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 4,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  contextMenuItem: { paddingHorizontal: 12, paddingVertical: 8 },
  renameBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  renameDialog: { width: '100%', maxWidth: 420, borderWidth: 1, borderRadius: 12, padding: 14, gap: 10 },
  renameInput: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, minHeight: 40, fontSize: 14 },
  renameActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  renameBtn: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7 },
});
