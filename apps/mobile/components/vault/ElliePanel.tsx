import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';

import { normalizeAiGateway } from '../../lib/ai/aiPolicy';
import {
  addEllieAttachment,
  applyWikilinkPick,
  canAttachNote,
  filterEllieAttachableNotes,
  findOpenWikilinkQuery,
  historyContentWithAttachments,
  listEllieAttachableNotes,
  removeEllieAttachment,
  ELLIE_ATTACHMENTS_MAX,
  type EllieAttachmentRef,
} from '../../lib/ai/ellieAttachments';
import { runEllieTurn, type EllieNoteContext } from '../../lib/ai/ellieChat';
import { resolveEllieHttp, type EllieChatMessage } from '../../lib/ai/ellieClient';
import { shouldSendOnEnter } from '../../lib/ai/ellieInsert';
import {
  applyRegeneratedReply,
  currentVariantIndex,
  findRegenerableTurn,
  selectEllieVariant,
  userTextForRegenerate,
  variantCount,
} from '../../lib/ai/ellieRegenerate';
import { getEllieSessionConversation, resolveInitialConversation, setEllieSessionConversation } from '../../lib/ai/ellieSession';
import { normalizeAiChat } from '../../lib/ai/ellieSettings';
import { subscribeEllieSuggestion } from '../../lib/ai/ellieSuggestions';
import {
  ELLIE_DRAFTS_PATH,
  clearEllieSessionDraft,
  composerFromDraft,
  getEllieSessionDraft,
  isEllieDraftEmpty,
  listEllieSessionDrafts,
  mergeEllieDraftsFromFile,
  parseEllieDrafts,
  serializeEllieDrafts,
  setEllieSessionDraft,
} from '../../lib/ai/ellieDrafts';
import {
  ELLIE_CONVERSATIONS_PATH,
  mergeWithStored,
  newConversation,
  parseEllieConversations,
  serializeEllieConversations,
  titleFromUserText,
  upsertConversation,
  type EllieConversation,
  type EllieStoredMessage,
} from '../../lib/ai/ellieStore';
import { createRendererEllieVault } from '../../lib/ai/ellieVault';
import { usePreferences } from '../../preferences/PreferencesContext';
import type { Theme } from '../../theme';
import { EllieNotePicker } from './EllieNotePicker';
import { NoteRenderer } from './NoteRenderer';

// File des écritures de l'historique (une à la fois, relecture du disque avant chaque écriture).
let writeChain: Promise<void> = Promise.resolve();

// ✒️ 123ECRITURE — components/vault/ElliePanel.tsx — panneau de chat Ellie
//////////////////////////////////////////////////////////////////////////////
//
// Chat avec l'IA locale (Ollama / LM Studio) : historique, rendu markdown
// des réponses, flux, bouton stop, nouvelle conversation, conversations
// enregistrées dans le coffre (et synchronisées). Le texte non envoyé
// (et les notes 📎 choisies) est conservé par conversation : mémoire de
// session partagée par le panneau et la page, plus
// `.123ecriture/ellie-drafts.json` (local, non synchronisé) pour survivre
// à un redémarrage. Vidé une fois le message envoyé. Lecture seule :
// « Copier », « Insérer dans la note » et « Régénérer » exigent un
// clic. Inerte tant que la passerelle n'est pas activée.
//
// Deux présentations, même logique (mêmes réglages, mêmes verrous, mêmes
// boutons) :
//   • `variant="panel"` (défaut) : panneau 💬 de l'éditeur, étroit ;
//   • `variant="page"` : page Ellie plein écran (section de la barre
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
  currentNote: EllieNoteContext | null;
  onInsertIntoNote?: (text: string) => void;
  onOpenWikilink?: (target: string) => void;
};

function newId(): string {
  return `m_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`;
}

function toHistory(messages: EllieStoredMessage[]): EllieChatMessage[] {
  return messages.map((m) => ({ role: m.role, content: historyContentWithAttachments(m.content, m.attachments) }));
}

function sessionComposer() {
  return composerFromDraft(getEllieSessionDraft(getEllieSessionConversation()?.id ?? ''));
}

function EllieBtn({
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

function AttachmentChips({
  items,
  theme,
  onRemove,
}: {
  items: readonly EllieAttachmentRef[];
  theme: Theme;
  onRemove?: (relPath: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <View style={styles.chips} accessibilityLabel="Notes jointes">
      {items.map((item) => (
        <View key={item.relPath} style={[styles.chip, { borderColor: theme.border, backgroundColor: theme.background }]}>
          <Text style={{ color: theme.text, fontSize: 12 }} numberOfLines={1}>
            📎 {item.name}
          </Text>
          {onRemove ? (
            <Pressable
              onPress={() => onRemove(item.relPath)}
              accessibilityRole="button"
              accessibilityLabel={`Retirer « ${item.name} »`}
              hitSlop={8}
              style={styles.chipRemove}
            >
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>✕</Text>
            </Pressable>
          ) : null}
        </View>
      ))}
    </View>
  );
}

// Largeur à partir de laquelle la page affiche la liste des conversations
// en colonne fixe (en dessous : bouton « Historique », comme le panneau).
const PAGE_WIDE_BREAKPOINT = 900;

export function ElliePanel({ theme, variant = 'panel', onOpenSettings, currentNote, onInsertIntoNote, onOpenWikilink }: Props) {
  const isPage = variant === 'page';
  const { width: windowWidth } = useWindowDimensions();
  const wide = isPage && windowWidth >= PAGE_WIDE_BREAKPOINT;
  const { preferences } = usePreferences();
  const gateway = useMemo(() => normalizeAiGateway(preferences.aiGateway), [preferences.aiGateway]);
  const chat = useMemo(() => normalizeAiChat(preferences.aiChat), [preferences.aiChat]);
  const locked = useMemo(() => preferences.aiLockedPaths ?? [], [preferences.aiLockedPaths]);
  const [conversations, setConversations] = useState<EllieConversation[]>([]);
  const [active, setActiveState] = useState<EllieConversation>(() => getEllieSessionConversation() ?? newConversation());
  // Toute sélection venant de l'utilisatrice est mémorisée pour la session
  // (ellieSession.ts) : revenir sur la page retrouve la même conversation.
  const setActive = useCallback((next: EllieConversation) => {
    setActiveState(next);
    setEllieSessionConversation(next);
  }, []);
  const [input, setInput] = useState(() => sessionComposer().text);
  const [cursor, setCursor] = useState(() => sessionComposer().text.length);
  const [attachments, setAttachments] = useState<EllieAttachmentRef[]>(() => sessionComposer().attachments);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [vaultNotes, setVaultNotes] = useState<EllieAttachmentRef[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [includeNoteOverride, setIncludeNoteOverride] = useState<boolean | null>(null);
  const includeNote = includeNoteOverride ?? chat.includeCurrentNote;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [listOpen, setListOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [regenerating, setRegenerating] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const loadedRef = useRef(false);
  const draftsReadyRef = useRef(false);
  const persistDraftsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef(input);
  const attachmentsRef = useRef(attachments);
  const scrollRef = useRef<ScrollView>(null);
  const notesLoadedRef = useRef(false);

  const flushDraftsToVault = useCallback(() => {
    const vault = typeof window !== 'undefined' ? window.vault : undefined;
    if (!vault?.writeNote) return;
    void vault.writeNote(ELLIE_DRAFTS_PATH, serializeEllieDrafts(listEllieSessionDrafts())).catch(() => undefined);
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

  const applyComposer = useCallback((conversationId: string) => {
    const composer = composerFromDraft(getEllieSessionDraft(conversationId));
    setInput(composer.text);
    setCursor(composer.text.length);
    setAttachments(composer.attachments);
  }, []);

  const selectConversation = useCallback(
    (next: EllieConversation) => {
      setEllieSessionDraft(active.id, input, attachments);
      scheduleDraftsPersist(true);
      setActive(next);
      applyComposer(next.id);
    },
    [active.id, applyComposer, attachments, input, scheduleDraftsPersist, setActive],
  );

  const loadVaultNotes = useCallback(async () => {
    const vault = typeof window !== 'undefined' ? window.vault : undefined;
    if (!vault?.listTree) return;
    setNotesLoading(true);
    try {
      setVaultNotes(listEllieAttachableNotes(await vault.listTree()));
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
    const load = async () => {
      const vault = typeof window !== 'undefined' ? window.vault : undefined;
      if (!vault?.readNote) {
        draftsReadyRef.current = true;
        return;
      }
      try {
        const readOrEmpty = async (path: string) => {
          try {
            return await vault.readNote(path);
          } catch {
            return null;
          }
        };
        const [conversationsText, draftsText] = await Promise.all([
          readOrEmpty(ELLIE_CONVERSATIONS_PATH),
          readOrEmpty(ELLIE_DRAFTS_PATH),
        ]);
        if (cancelled) return;
        mergeEllieDraftsFromFile(parseEllieDrafts(typeof draftsText === 'string' ? draftsText : null));
        const parsed = parseEllieConversations(typeof conversationsText === 'string' ? conversationsText : null);
        const session = getEllieSessionConversation();
        const resolved = resolveInitialConversation(parsed, session);
        // Conversation de session absente du fichier (écriture échouée) :
        // on la réintègre à la liste plutôt que de la perdre.
        setConversations(session && session.messages.length > 0 && !parsed.some((c) => c.id === session.id) ? upsertConversation(parsed, session) : parsed);
        if (resolved) {
          setActiveState(resolved);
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
  }, [applyComposer]);

  // Fermeture du panneau / de la page : on interrompt la requête en cours
  // (sinon le modèle continue de générer pour une réponse jamais affichée).
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const persist = useCallback((list: EllieConversation[]) => {
    setConversations(list);
    const vault = typeof window !== 'undefined' ? window.vault : undefined;
    if (!vault?.writeNote) return;
    // Relire le disque avant d'écrire (la synchro a pu y déposer les
    // conversations d'un autre appareil), en file : jamais deux écritures
    // concurrentes.
    writeChain = writeChain
      .then(async () => {
        const disk = await vault.readNote(ELLIE_CONVERSATIONS_PATH).catch(() => null);
        await vault.writeNote(ELLIE_CONVERSATIONS_PATH, serializeEllieConversations(mergeWithStored(disk, list)));
      })
      .catch(() => undefined);
  }, []);

  const conversationsRef = useRef(conversations);
  const activeRef = useRef(active);
  const persistRef = useRef(persist);
  useEffect(() => {
    conversationsRef.current = conversations;
    activeRef.current = active;
    persistRef.current = persist;
    inputRef.current = input;
    attachmentsRef.current = attachments;
  }, [conversations, active, persist, input, attachments]);

  // Mémorise le brouillon courant. On n'écrit pas un champ encore vide
  // avant d'avoir relu le fichier (sinon on écraserait le brouillon disque).
  useEffect(() => {
    inputRef.current = input;
    attachmentsRef.current = attachments;
    if (!draftsReadyRef.current && isEllieDraftEmpty(input, attachments)) return;
    setEllieSessionDraft(active.id, input, attachments);
    if (draftsReadyRef.current) scheduleDraftsPersist(false);
  }, [active.id, attachments, input, scheduleDraftsPersist]);

  // Fermeture du panneau / de la page : figer le brouillon en session et
  // l'écrire tout de suite (effet séparé, pour ne pas mélanger avec l'annulation).
  useEffect(() => {
    return () => {
      if (persistDraftsTimerRef.current) {
        clearTimeout(persistDraftsTimerRef.current);
        persistDraftsTimerRef.current = null;
      }
      setEllieSessionDraft(activeRef.current.id, inputRef.current, attachmentsRef.current);
      const vault = typeof window !== 'undefined' ? window.vault : undefined;
      if (!vault?.writeNote) return;
      void vault.writeNote(ELLIE_DRAFTS_PATH, serializeEllieDrafts(listEllieSessionDrafts())).catch(() => undefined);
    };
  }, []);

  // Suggestion ouverte depuis une notification : ajoutée comme message
  // assistant (Copier / Insérer restent un clic). Si le panneau n'était
  // pas monté, la file d'attente livrera le texte à l'abonnement.
  useEffect(() => {
    return subscribeEllieSuggestion((text) => {
      const body = text.trim();
      if (!body) return;
      const now = new Date().toISOString();
      const current = activeRef.current;
      const assistant: EllieStoredMessage = { id: newId(), role: 'assistant', content: body, at: now };
      const next: EllieConversation = {
        ...current,
        title: current.messages.length === 0 ? 'Suggestions' : current.title,
        updatedAt: now,
        messages: [...current.messages, assistant],
      };
      setActive(next);
      persistRef.current(upsertConversation(conversationsRef.current, next));
      requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
    });
  }, [setActive]);

  const saveActive = useCallback(
    (next: EllieConversation) => {
      setActive(next);
      persist(upsertConversation(conversations, next));
    },
    [conversations, persist, setActive],
  );

  const stop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setRegenerating(false);
  };

  const attachNote = useCallback(
    (note: EllieAttachmentRef) => {
      const allowed = canAttachNote(gateway, locked, note.relPath);
      if (!allowed.ok) {
        setError(allowed.reason);
        return false;
      }
      let accepted = true;
      setAttachments((current) => {
        if (current.length >= ELLIE_ATTACHMENTS_MAX && !current.some((item) => item.relPath === note.relPath)) {
          accepted = false;
          return current;
        }
        return addEllieAttachment(current, note);
      });
      if (!accepted) {
        setError(`Tu as atteint la limite de ${ELLIE_ATTACHMENTS_MAX} notes jointes.`);
        return false;
      }
      setError(null);
      return true;
    },
    [gateway, locked],
  );

  const send = async (text: string) => {
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0) || busy) return;
    if (!gateway.enabled) {
      setError('L’IA n’est pas activée. Va dans Paramètres → 🤖 IA / Passerelle et coche « Activer la passerelle IA ».');
      return;
    }
    setError(null);
    const pendingAttachments = attachments;
    clearEllieSessionDraft(active.id);
    scheduleDraftsPersist(true);
    setInput('');
    setCursor(0);
    setAttachments([]);
    const now = new Date().toISOString();
    const userMsg: EllieStoredMessage = {
      id: newId(),
      role: 'user',
      content: trimmed,
      at: now,
      attachments: pendingAttachments.length > 0 ? pendingAttachments : undefined,
    };
    const started: EllieConversation = {
      ...active,
      title: active.messages.length === 0 ? titleFromUserText(trimmed || pendingAttachments[0]?.name || '') : active.title,
      updatedAt: now,
      messages: [...active.messages, userMsg],
    };
    setActive(started);
    setDraft('');
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const vault = createRendererEllieVault(async () => ({ settings: gateway, locked }), chat.name);
      const result = await runEllieTurn({
        settings: chat,
        gateway,
        history: toHistory(started.messages.slice(0, -1)),
        userText: trimmed || 'Voici des notes jointes.',
        includeNote,
        note: currentNote,
        attachments: pendingAttachments,
        http: resolveEllieHttp(),
        vault,
        signal: ctrl.signal,
        onDelta: (full) => {
          setDraft(full);
          requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: false }));
        },
      });
      const deniedPaths = new Set(result.deniedAttachments.map((d) => d.relPath));
      const kept = pendingAttachments.filter(
        (item) => result.attached.some((a) => a.relPath === item.relPath) || (item.relPath === currentNote?.relPath && includeNote && !deniedPaths.has(item.relPath)),
      );
      const confirmedUser: EllieStoredMessage = { ...userMsg, attachments: kept.length > 0 ? kept : undefined };
      const withKept: EllieConversation = {
        ...started,
        messages: [...started.messages.slice(0, -1), confirmedUser],
      };
      const assistant: EllieStoredMessage = {
        id: newId(),
        role: 'assistant',
        content: result.content || '(réponse vide)',
        at: new Date().toISOString(),
      };
      saveActive({ ...withKept, updatedAt: assistant.at, messages: [...withKept.messages, assistant] });
      setDraft('');
      if (result.attachmentWarnings.length > 0) setError(result.attachmentWarnings.join('\n'));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!/interrompue|Aborted/i.test(message)) setError(message);
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  };

  // Renvoie le dernier message utilisateur (📎 et texte inclus) et
  // remplace la dernière réponse, en conservant l'ancienne comme variante
  // navigable. Ne touche pas au brouillon du champ de saisie.
  const regenerate = async () => {
    const turn = findRegenerableTurn(activeRef.current.messages);
    if (!turn || busy) return;
    if (!gateway.enabled) {
      setError('L’IA n’est pas activée. Va dans Paramètres → 🤖 IA / Passerelle et coche « Activer la passerelle IA ».');
      return;
    }
    setError(null);
    setDraft('');
    setBusy(true);
    setRegenerating(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const vault = createRendererEllieVault(async () => ({ settings: gateway, locked }), chat.name);
      const result = await runEllieTurn({
        settings: chat,
        gateway,
        history: toHistory(activeRef.current.messages.slice(0, turn.userIndex)),
        userText: userTextForRegenerate(turn.user),
        includeNote,
        note: currentNote,
        attachments: turn.user.attachments,
        http: resolveEllieHttp(),
        vault,
        signal: ctrl.signal,
        onDelta: (full) => {
          setDraft(full);
          requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: false }));
        },
      });
      const now = new Date().toISOString();
      const current = activeRef.current;
      const next: EllieConversation = {
        ...current,
        updatedAt: now,
        messages: applyRegeneratedReply(current.messages, result.content || '(réponse vide)', now, turn.assistant.id),
      };
      saveActive(next);
      setDraft('');
      if (result.attachmentWarnings.length > 0) setError(result.attachmentWarnings.join('\n'));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!/interrompue|Aborted/i.test(message)) setError(message);
      setDraft('');
    } finally {
      abortRef.current = null;
      setBusy(false);
      setRegenerating(false);
    }
  };

  const showVariant = (messageId: string, index: number) => {
    if (busy) return;
    const current = activeRef.current;
    const nextMessages = current.messages.map((item) => (item.id === messageId ? selectEllieVariant(item, index) : item));
    const next: EllieConversation = { ...current, messages: nextMessages };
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
          {chat.name}. Tu pourras alors lui demander d’explorer tes notes, toujours en lecture seule.
        </Text>
        {onOpenSettings ? <EllieBtn theme={theme} label="Ouvrir les paramètres" accent onPress={onOpenSettings} /> : null}
      </View>
    );
  }

  const fontSize = isPage ? 15 : 14;
  const lineHeight = isPage ? 22 : 20;
  const regenerableTurn = findRegenerableTurn(active.messages);

  const conversationItems = (
    <>
      {conversations.length === 0 && <Text style={{ color: theme.textMuted, padding: 8 }}>Aucune conversation enregistrée.</Text>}
      {conversations.map((c) => (
        <Pressable
          key={c.id}
          onPress={() => {
            selectConversation(c);
            setListOpen(false);
          }}
          accessibilityRole="button"
          accessibilityLabel={`Ouvrir la conversation ${c.title}`}
          style={[styles.listItem, c.id === active.id && { backgroundColor: `${theme.accent}22` }]}
        >
          <Text style={{ color: theme.text }} numberOfLines={1}>
            {c.title}
          </Text>
        </Pressable>
      ))}
    </>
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
    ? filterEllieAttachableNotes(vaultNotes, wikilinkQuery.query).slice(0, 8)
    : [];

  const pickWikilink = (note: EllieAttachmentRef) => {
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
          <View style={[styles.header, { borderBottomColor: theme.border }]}>
            <Text style={[styles.title, { color: theme.text }]}>Conversations</Text>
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
              <EllieBtn
                theme={theme}
                label="Nouvelle"
                a11y="Nouvelle conversation"
                onPress={() => {
                  stop();
                  setEllieSessionDraft(active.id, input, attachments);
                  scheduleDraftsPersist(true);
                  const fresh = newConversation();
                  setActive(fresh);
                  setError(null);
                  setDraft('');
                  setAttachments([]);
                  setInput('');
                  setCursor(0);
                }}
              />
              {!wide && <EllieBtn theme={theme} label={listOpen ? 'Fermer' : 'Historique'} onPress={() => setListOpen((v) => !v)} />}
            </View>
          </View>

          {listOpen && !wide && (
            <ScrollView style={[styles.list, { borderBottomColor: theme.border }]}>{conversationItems}</ScrollView>
          )}

          <ScrollView ref={scrollRef} style={styles.thread} contentContainerStyle={styles.threadContent} onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}>
            {isPage && active.messages.length === 0 && !busy && (
              <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 20, padding: 4 }}>
                Écris à {chat.name} ci-dessous, ou joins une note avec 📎. Elle lit tes notes en lecture seule (verrous 🔒 et autorisations de la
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
                  { borderColor: theme.border, backgroundColor: msg.role === 'user' ? `${theme.accent}14` : theme.background },
                ]}
              >
                {regeneratingThis ? (
                  <View style={styles.whoRow}>
                    <ActivityIndicator size="small" color={theme.accent} />
                    <Text style={[styles.who, { color: theme.textMuted }]}>{chat.name} écrit…</Text>
                  </View>
                ) : (
                  <Text style={[styles.who, { color: theme.textMuted }]}>{msg.role === 'user' ? 'Toi' : chat.name}</Text>
                )}
                {msg.role === 'assistant' ? (
                  <NoteRenderer content={displayed} theme={theme} onOpenWikilink={onOpenWikilink ?? (() => undefined)} />
                ) : (
                  <Text selectable style={{ color: theme.text, fontSize, lineHeight }}>{msg.content}</Text>
                )}
                {msg.role === 'user' && msg.attachments && msg.attachments.length > 0 ? (
                  <AttachmentChips items={msg.attachments} theme={theme} />
                ) : null}
                {msg.role === 'assistant' && (
                  <View style={styles.actions}>
                    <EllieBtn
                      theme={theme}
                      label={copiedId === msg.id ? 'Copié' : 'Copier'}
                      disabled={regeneratingThis}
                      onPress={() => void copy(msg.id, displayed)}
                    />
                    <EllieBtn
                      theme={theme}
                      label={isPage ? 'Insérer dans la note (à la fin)' : 'Insérer dans la note'}
                      a11y={isPage ? 'Ajouter la réponse à la fin de la note ouverte' : 'Insérer la suggestion dans la note ouverte'}
                      disabled={!onInsertIntoNote || !currentNote || regeneratingThis}
                      onPress={() => onInsertIntoNote?.(displayed)}
                    />
                    {isLastAssistant ? (
                      <EllieBtn
                        theme={theme}
                        label="↻ Régénérer"
                        a11y="Régénérer la réponse"
                        disabled={busy}
                        onPress={() => void regenerate()}
                      />
                    ) : null}
                    {variants > 0 && !regeneratingThis ? (
                      <View style={styles.variantNav} accessibilityLabel={`Variante ${variantIndex + 1} sur ${variants}`}>
                        <EllieBtn
                          theme={theme}
                          label="◀"
                          a11y="Variante précédente"
                          disabled={busy || variantIndex <= 0}
                          onPress={() => showVariant(msg.id, variantIndex - 1)}
                        />
                        <Text style={[styles.variantIndex, { color: theme.textMuted }]}>
                          {variantIndex + 1}/{variants}
                        </Text>
                        <EllieBtn
                          theme={theme}
                          label="▶"
                          a11y="Variante suivante"
                          disabled={busy || variantIndex >= variants - 1}
                          onPress={() => showVariant(msg.id, variantIndex + 1)}
                        />
                      </View>
                    ) : null}
                  </View>
                )}
              </View>
              );
            })}
            {busy && !regenerating && (
              <View style={[styles.bubble, { borderColor: theme.border, backgroundColor: theme.background }]}>
                <View style={styles.whoRow}>
                  <ActivityIndicator size="small" color={theme.accent} />
                  <Text style={[styles.who, { color: theme.textMuted }]}>{chat.name} écrit…</Text>
                </View>
                {draft ? <Text style={{ color: theme.text, fontSize, lineHeight }}>{draft}</Text> : null}
              </View>
            )}
          </ScrollView>

          {error ? <Text style={[styles.error, { color: theme.danger }]}>{error}</Text> : null}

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

          <View style={[styles.composer, { borderTopColor: theme.border }]}>
            <AttachmentChips
              items={attachments}
              theme={theme}
              onRemove={(relPath) => setAttachments((current) => removeEllieAttachment(current, relPath))}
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
            <TextInput
              value={input}
              onChangeText={(value) => {
                setInput(value);
                if (value.length < input.length) setCursor(Math.min(cursor, value.length));
                else setCursor(value.length);
              }}
              onSelectionChange={(event) => setCursor(event.nativeEvent.selection.end)}
              placeholder={isPage ? `Écrire à ${chat.name}… (Entrée pour envoyer, Maj+Entrée pour un retour à la ligne, [[ pour joindre une note)` : `Écrire à ${chat.name}… ([[ pour joindre une note)`}
              placeholderTextColor={theme.textMuted}
              multiline
              editable={!busy}
              onSubmitEditing={() => void send(input)}
              onKeyPress={onComposerKeyPress}
              blurOnSubmit={Platform.OS === 'web'}
              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background, fontSize }]}
            />
            <View style={styles.composerRow}>
              <EllieBtn
                theme={theme}
                label="📎"
                a11y="Joindre une note du coffre"
                disabled={busy}
                onPress={() => {
                  setPickerOpen(true);
                  void loadVaultNotes();
                }}
              />
              {busy ? (
                <EllieBtn theme={theme} label="Stop" a11y="Arrêter la réponse" onPress={stop} />
              ) : (
                <EllieBtn
                  theme={theme}
                  label="Envoyer"
                  accent
                  disabled={!input.trim() && attachments.length === 0}
                  onPress={() => void send(input)}
                />
              )}
            </View>
          </View>
        </View>
      </View>
      <EllieNotePicker
        visible={pickerOpen}
        theme={theme}
        notes={vaultNotes}
        loading={notesLoading}
        attachedPaths={attachments.map((item) => item.relPath)}
        gateway={gateway}
        locked={locked}
        onClose={() => setPickerOpen(false)}
        onSelect={(note) => {
          attachNote(note);
        }}
        onDeny={(reason) => setError(reason)}
      />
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
  headerBtns: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  list: { maxHeight: 160, borderBottomWidth: 1 },
  listItem: { paddingHorizontal: 10, paddingVertical: 8 },
  thread: { flex: 1, minHeight: 0 },
  threadContent: { padding: 10, gap: 8, paddingBottom: 16 },
  bubble: { borderWidth: 1, borderRadius: 8, padding: 8, gap: 6 },
  who: { fontSize: 11, fontWeight: '600' },
  whoRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  variantNav: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  variantIndex: { fontSize: 12, fontWeight: '600', minWidth: 28, textAlign: 'center' },
  btn: { paddingVertical: 8, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, minHeight: 36, justifyContent: 'center' },
  error: { fontSize: 12, paddingHorizontal: 10, paddingVertical: 4 },
  include: { paddingHorizontal: 10, paddingVertical: 6 },
  composer: { borderTopWidth: 1, padding: 8, gap: 8 },
  composerRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, minHeight: 44, maxHeight: 120, fontSize: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 999, paddingVertical: 3, paddingHorizontal: 8, maxWidth: '100%' },
  chipRemove: { paddingLeft: 2 },
  suggest: { borderWidth: 1, borderRadius: 8, paddingVertical: 4, maxHeight: 180 },
  suggestRow: { paddingHorizontal: 10, paddingVertical: 6, gap: 1 },
});
