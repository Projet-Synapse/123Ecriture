import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';

import { normalizeAiGateway } from '../../lib/ai/aiPolicy';
import { runEllieTurn, type EllieNoteContext } from '../../lib/ai/ellieChat';
import { resolveEllieHttp, type EllieChatMessage } from '../../lib/ai/ellieClient';
import { shouldSendOnEnter } from '../../lib/ai/ellieInsert';
import { getEllieSessionConversation, resolveInitialConversation, setEllieSessionConversation } from '../../lib/ai/ellieSession';
import { normalizeAiChat } from '../../lib/ai/ellieSettings';
import { subscribeEllieSuggestion } from '../../lib/ai/ellieSuggestions';
import {
  ELLIE_CONVERSATIONS_PATH,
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
import { NoteRenderer } from './NoteRenderer';

// ✒️ 123ECRITURE — components/vault/ElliePanel.tsx — panneau de chat Ellie
//////////////////////////////////////////////////////////////////////////////
//
// Chat avec l'IA locale (Ollama / LM Studio) : historique, rendu markdown
// des réponses, flux, bouton stop, nouvelle conversation, conversations
// enregistrées localement. Lecture seule : « Copier » et « Insérer dans
// la note » exigent un clic. Inerte tant que la passerelle n'est pas
// activée.
//
// Deux présentations, même logique (mêmes réglages, mêmes verrous, mêmes
// boutons) :
//   • `variant="panel"` (défaut) : panneau 💬 de l'éditeur, étroit ;
//   • `variant="page"` : page Ellie plein écran (section de la barre
//     latérale) — liste des conversations à gauche si la fenêtre est assez
//     large, Entrée envoie / Maj+Entrée = retour à la ligne (clavier web).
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
  return messages.map((m) => ({ role: m.role, content: m.content }));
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
  const locked = preferences.aiLockedPaths ?? [];
  const [conversations, setConversations] = useState<EllieConversation[]>([]);
  const [active, setActiveState] = useState<EllieConversation>(() => getEllieSessionConversation() ?? newConversation());
  // Toute sélection venant de l'utilisatrice est mémorisée pour la session
  // (ellieSession.ts) : revenir sur la page retrouve la même conversation.
  const setActive = useCallback((next: EllieConversation) => {
    setActiveState(next);
    setEllieSessionConversation(next);
  }, []);
  const [input, setInput] = useState('');
  const [includeNoteOverride, setIncludeNoteOverride] = useState<boolean | null>(null);
  const includeNote = includeNoteOverride ?? chat.includeCurrentNote;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [listOpen, setListOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const loadedRef = useRef(false);
  const scrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const vault = typeof window !== 'undefined' ? window.vault : undefined;
      if (!vault?.readNote) return;
      try {
        const parsed = parseEllieConversations(await vault.readNote(ELLIE_CONVERSATIONS_PATH));
        if (cancelled) return;
        const session = getEllieSessionConversation();
        const resolved = resolveInitialConversation(parsed, session);
        // Conversation de session absente du fichier (écriture échouée) :
        // on la réintègre à la liste plutôt que de la perdre.
        setConversations(session && session.messages.length > 0 && !parsed.some((c) => c.id === session.id) ? upsertConversation(parsed, session) : parsed);
        if (resolved) setActiveState(resolved);
      } catch {
        /* fichier encore absent */
      } finally {
        loadedRef.current = true;
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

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
    void vault.writeNote(ELLIE_CONVERSATIONS_PATH, serializeEllieConversations(list)).catch(() => undefined);
  }, []);

  const conversationsRef = useRef(conversations);
  const activeRef = useRef(active);
  const persistRef = useRef(persist);
  useEffect(() => {
    conversationsRef.current = conversations;
    activeRef.current = active;
    persistRef.current = persist;
  }, [conversations, active, persist]);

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
  };

  const send = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    if (!gateway.enabled) {
      setError('L’IA n’est pas activée. Va dans Paramètres → 🤖 IA / Passerelle et coche « Activer la passerelle IA ».');
      return;
    }
    setError(null);
    setInput('');
    const now = new Date().toISOString();
    const userMsg: EllieStoredMessage = { id: newId(), role: 'user', content: trimmed, at: now };
    const started: EllieConversation = {
      ...active,
      title: active.messages.length === 0 ? titleFromUserText(trimmed) : active.title,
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
        userText: trimmed,
        includeNote,
        note: currentNote,
        http: resolveEllieHttp(),
        vault,
        signal: ctrl.signal,
        onDelta: (full) => {
          setDraft(full);
          requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: false }));
        },
      });
      const assistant: EllieStoredMessage = {
        id: newId(),
        role: 'assistant',
        content: result.content || '(réponse vide)',
        at: new Date().toISOString(),
      };
      saveActive({ ...started, updatedAt: assistant.at, messages: [...started.messages, assistant] });
      setDraft('');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!/interrompue|Aborted/i.test(message)) setError(message);
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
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

  const conversationItems = (
    <>
      {conversations.length === 0 && <Text style={{ color: theme.textMuted, padding: 8 }}>Aucune conversation enregistrée.</Text>}
      {conversations.map((c) => (
        <Pressable
          key={c.id}
          onPress={() => {
            setActive(c);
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
                  const fresh = newConversation();
                  setActive(fresh);
                  setError(null);
                  setDraft('');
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
                Écris à {chat.name} ci-dessous. Elle lit tes notes en lecture seule (verrous 🔒 et autorisations de la passerelle respectés) et
                ne modifie rien sans ton clic sur « Insérer dans la note ».
              </Text>
            )}
            {active.messages.map((msg) => (
              <View
                key={msg.id}
                style={[
                  styles.bubble,
                  { borderColor: theme.border, backgroundColor: msg.role === 'user' ? `${theme.accent}14` : theme.background },
                ]}
              >
                <Text style={[styles.who, { color: theme.textMuted }]}>{msg.role === 'user' ? 'Toi' : chat.name}</Text>
                {msg.role === 'assistant' ? (
                  <NoteRenderer content={msg.content} theme={theme} onOpenWikilink={onOpenWikilink ?? (() => undefined)} />
                ) : (
                  <Text selectable style={{ color: theme.text, fontSize, lineHeight }}>{msg.content}</Text>
                )}
                {msg.role === 'assistant' && (
                  <View style={styles.actions}>
                    <EllieBtn theme={theme} label={copiedId === msg.id ? 'Copié' : 'Copier'} onPress={() => void copy(msg.id, msg.content)} />
                    <EllieBtn
                      theme={theme}
                      label={isPage ? 'Insérer dans la note (à la fin)' : 'Insérer dans la note'}
                      a11y={isPage ? 'Ajouter la réponse à la fin de la note ouverte' : 'Insérer la suggestion dans la note ouverte'}
                      disabled={!onInsertIntoNote || !currentNote}
                      onPress={() => onInsertIntoNote?.(msg.content)}
                    />
                  </View>
                )}
              </View>
            ))}
            {busy && (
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
            <TextInput
              value={input}
              onChangeText={setInput}
              placeholder={isPage ? `Écrire à ${chat.name}… (Entrée pour envoyer, Maj+Entrée pour un retour à la ligne)` : `Écrire à ${chat.name}…`}
              placeholderTextColor={theme.textMuted}
              multiline
              editable={!busy}
              onSubmitEditing={() => void send(input)}
              onKeyPress={onComposerKeyPress}
              blurOnSubmit={Platform.OS === 'web'}
              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background, fontSize }]}
            />
            {busy ? (
              <EllieBtn theme={theme} label="Stop" a11y="Arrêter la réponse" onPress={stop} />
            ) : (
              <EllieBtn theme={theme} label="Envoyer" accent disabled={!input.trim()} onPress={() => void send(input)} />
            )}
          </View>
        </View>
      </View>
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
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  btn: { paddingVertical: 5, paddingHorizontal: 8, borderRadius: 6, borderWidth: 1 },
  error: { fontSize: 12, paddingHorizontal: 10, paddingVertical: 4 },
  include: { paddingHorizontal: 10, paddingVertical: 6 },
  composer: { borderTopWidth: 1, padding: 8, gap: 8 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, minHeight: 44, maxHeight: 120, fontSize: 14 },
});
