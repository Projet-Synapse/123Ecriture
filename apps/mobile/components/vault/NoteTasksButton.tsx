import { useCallback, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';

import { errorMessage } from '../../lib/errorMessage';
import { addNoteLink, removeNoteLink, linkedNotesOf } from '../../lib/tasks/taskNoteLinks';
import { useNoteTaskLinks } from '../../lib/tasks/useNoteTaskLinks';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/vault/NoteTasksButton.tsx — ☑ de l'en-tête de l'éditeur + aperçu des tâches de la note
//////////////////////////////////////////////////////////////////////////////
//
// Petite icône ☑ à côté de l'ampoule 💡, du ⋯ et du 💬 : avec un badge
// (tâches restantes) quand la note a des listes de tâches associées, discrète
// sinon. Un clic ouvre, juste en dessous, un aperçu : listes associées,
// leurs tâches avec cases à cocher (qui mettent réellement la tâche à jour,
// même écriture que l'écran Tâches), ajout rapide, « Ouvrir la liste » et
// « Associer une liste… ».
//
// L'association est stockée dans tasklists.json (lib/tasks/taskNoteLinks.ts) :
// la note n'est JAMAIS modifiée. Aucune dépendance native : une Modal
// transparente ancrée sous le bouton (mesure measureInWindow), identique sur
// web, desktop et Android — une vue absolue hors du parent ne recevrait pas
// les touches sur Android.
//
// SOMMAIRE :
//   1. Bouton ☑ et badge
//   2. Aperçu (listes, tâches, ajout rapide, association)
//   3. Styles
//
//////////////////////////////////////////////////////////////////////////////

type Props = {
  theme: Theme;
  relPath: string;
  noteName: string;
  // Ouvre l'écran Tâches sur cette liste (NotesScreen → onRequestOpenTask).
  onOpenList: (listId: string) => void;
};

const MAX_TASKS_PER_LIST = 8;

//////// 1. Bouton ☑ et badge ///////////////////////////////////////////////

export function NoteTasksButton({ theme, relPath, noteName, onOpenList }: Props) {
  const bridgesAvailable =
    typeof window !== 'undefined' && !!window.tasks && !!window.taskLists && !!window.vault;
  const links = useNoteTaskLinks(bridgesAvailable ? relPath : null);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const buttonRef = useRef<View>(null);

  const openPopover = useCallback(() => {
    // Mesure au moment du clic : l'en-tête a pu bouger (barre latérale,
    // redimensionnement) depuis le dernier rendu.
    const node = buttonRef.current;
    if (node?.measureInWindow) {
      node.measureInWindow((x, y, width, height) => {
        setAnchor({ x, y, width, height });
        setOpen(true);
      });
    } else {
      setAnchor(null);
      setOpen(true);
    }
  }, []);

  if (!bridgesAvailable) return null;

  const linked = links.entries.length > 0;
  const label = linked
    ? `Tâches de cette note : ${links.remaining} restante${links.remaining > 1 ? 's' : ''}`
    : 'Tâches de cette note (aucune liste associée)';
  return (
    <>
      <Pressable
        ref={buttonRef}
        collapsable={false}
        onPress={openPopover}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        style={[styles.button, !linked && !open && { opacity: 0.55 }]}
      >
        <Text style={{ fontSize: 16, color: linked || open ? theme.accent : theme.textMuted }}>☑</Text>
        {linked && links.remaining > 0 && (
          <View style={[styles.badge, { backgroundColor: theme.accent }]}>
            <Text style={styles.badgeText}>{links.remaining > 99 ? '99+' : links.remaining}</Text>
          </View>
        )}
      </Pressable>
      {open && (
        <NoteTasksPopover
          theme={theme}
          relPath={relPath}
          noteName={noteName}
          anchor={anchor}
          links={links}
          onClose={() => setOpen(false)}
          onOpenList={(listId) => {
            setOpen(false);
            onOpenList(listId);
          }}
        />
      )}
    </>
  );
}

//////// 2. Aperçu ///////////////////////////////////////////////////////////

type PopoverProps = {
  theme: Theme;
  relPath: string;
  noteName: string;
  anchor: { x: number; y: number; width: number; height: number } | null;
  links: ReturnType<typeof useNoteTaskLinks>;
  onClose: () => void;
  onOpenList: (listId: string) => void;
};

function NoteTasksPopover({ theme, relPath, noteName, anchor, links, onClose, onOpenList }: PopoverProps) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [targetListId, setTargetListId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [showDone, setShowDone] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);

  const taskLists = typeof window !== 'undefined' ? window.taskLists : undefined;
  const tasksBridge = typeof window !== 'undefined' ? window.tasks : undefined;

  const popoverWidth = Math.min(340, windowWidth - 16);
  // Sous le bouton, aligné sur son bord droit, sans jamais sortir de l'écran
  // (écran étroit : le bord gauche est borné à 8 px, pas rogné).
  const top = anchor ? anchor.y + anchor.height + 4 : 48;
  const preferredLeft = anchor ? anchor.x + anchor.width - popoverWidth : windowWidth - popoverWidth - 8;
  const left = Math.min(Math.max(8, preferredLeft), Math.max(8, windowWidth - popoverWidth - 8));
  const maxHeight = Math.max(160, windowHeight - top - 12);

  const target = links.entries.find((entry) => entry.list.id === targetListId)?.list ?? links.entries[0]?.list ?? null;

  const run = useCallback(
    async (action: () => Promise<void>) => {
      setError(null);
      setBusy(true);
      try {
        await action();
      } catch (e) {
        console.error('[tasks] aperçu de la note :', e);
        setError(errorMessage(e));
      } finally {
        await links.reload();
        setBusy(false);
      }
    },
    [links],
  );

  const toggle = (taskId: string) =>
    run(async () => {
      await tasksBridge?.toggle(taskId);
    });

  const addTask = () => {
    const text = draft.trim();
    if (!text || !target) return;
    setDraft('');
    void run(async () => {
      await tasksBridge?.add(text, target.id);
    });
  };

  const linkList = (listId: string) =>
    run(async () => {
      const list = links.allLists.find((entry) => entry.id === listId);
      if (!list || !taskLists) return;
      await taskLists.setLinkedNotes(listId, addNoteLink(linkedNotesOf(list), relPath));
      setPicking(false);
      setTargetListId(listId);
    });

  const unlinkList = (listId: string) =>
    run(async () => {
      const list = links.allLists.find((entry) => entry.id === listId);
      if (!list || !taskLists) return;
      await taskLists.setLinkedNotes(listId, removeNoteLink(linkedNotesOf(list), relPath));
    });

  // Nouvelle liste portant le nom de la note, déjà associée. `create` rend
  // active la liste créée : on remet la liste active d'avant pour ne pas
  // changer ce que l'écran Tâches affichera.
  const createAndLink = () =>
    run(async () => {
      if (!taskLists) return;
      const previousActive = await taskLists.getActive();
      const known = new Set(links.allLists.map((list) => list.id));
      const after = await taskLists.create(noteName || 'Nouvelle liste');
      const created = after.find((list) => !list.isFolder && !known.has(list.id) && list.name === (noteName || 'Nouvelle liste'));
      if (previousActive && created) await taskLists.switch(previousActive);
      if (created) await taskLists.setLinkedNotes(created.id, [relPath]);
      setPicking(false);
      if (created) setTargetListId(created.id);
    });

  const unlinked = links.allLists.filter((list) => !links.entries.some((entry) => entry.list.id === list.id));

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Fermer l'aperçu des tâches" accessibilityRole="button">
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={[
            styles.popover,
            { top, left, width: popoverWidth, maxHeight, backgroundColor: theme.surface, borderColor: theme.border },
          ]}
          accessibilityLabel="Tâches associées à cette note"
        >
          <View style={styles.popoverHeader}>
            <Text style={[styles.popoverTitle, { color: theme.text }]} numberOfLines={1}>
              ☑ Tâches de la note
            </Text>
            <Pressable onPress={onClose} style={styles.closeButton} accessibilityLabel="Fermer" accessibilityRole="button">
              <Text style={{ color: theme.textMuted }}>✕</Text>
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll}>
            {links.loaded && links.entries.length === 0 && (
              <Text style={[styles.muted, { color: theme.textMuted }]}>
                Aucune liste de tâches n’est associée à cette note.
              </Text>
            )}
            {links.entries.map(({ list, tasks, remaining }) => {
              const pending = tasks.filter((task) => !task.done);
              const done = tasks.filter((task) => task.done);
              const shown = [...pending.slice(0, MAX_TASKS_PER_LIST), ...(showDone[list.id] ? done : [])];
              return (
                <View key={list.id} style={styles.listBlock}>
                  <View style={styles.listHeader}>
                    <Text style={[styles.listName, { color: theme.text }]} numberOfLines={1}>
                      📋 {list.name}
                    </Text>
                    <Text style={{ color: theme.textMuted, fontSize: 11 }}>{remaining} restante{remaining > 1 ? 's' : ''}</Text>
                    <Pressable onPress={() => onOpenList(list.id)} style={styles.smallAction} accessibilityLabel={`Ouvrir la liste ${list.name}`}>
                      <Text style={{ color: theme.accent, fontSize: 12 }}>Ouvrir</Text>
                    </Pressable>
                    <Pressable onPress={() => void unlinkList(list.id)} style={styles.smallAction} accessibilityLabel={`Dissocier la liste ${list.name} de cette note`}>
                      <Text style={{ color: theme.textMuted, fontSize: 12 }}>Dissocier</Text>
                    </Pressable>
                  </View>
                  {tasks.length === 0 && <Text style={[styles.muted, { color: theme.textMuted }]}>Liste vide.</Text>}
                  {shown.map((task) => (
                    <Pressable
                      key={task.id}
                      onPress={() => void toggle(task.id)}
                      disabled={busy}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: task.done }}
                      accessibilityLabel={task.text}
                      style={styles.taskRow}
                    >
                      <Text style={{ color: task.done ? theme.accent : theme.textMuted, fontSize: 16 }}>{task.done ? '☑' : '☐'}</Text>
                      <Text
                        style={[styles.taskText, { color: task.done ? theme.textMuted : theme.text }, task.done && styles.taskDone]}
                        numberOfLines={2}
                      >
                        {task.text}
                      </Text>
                    </Pressable>
                  ))}
                  {pending.length > MAX_TASKS_PER_LIST && (
                    <Pressable onPress={() => onOpenList(list.id)}>
                      <Text style={[styles.muted, { color: theme.accent }]}>
                        + {pending.length - MAX_TASKS_PER_LIST} autre{pending.length - MAX_TASKS_PER_LIST > 1 ? 's' : ''} dans la liste complète
                      </Text>
                    </Pressable>
                  )}
                  {done.length > 0 && (
                    <Pressable onPress={() => setShowDone((prev) => ({ ...prev, [list.id]: !prev[list.id] }))}>
                      <Text style={[styles.muted, { color: theme.textMuted }]}>
                        {showDone[list.id] ? 'Masquer' : 'Voir'} {done.length > 1 ? `les ${done.length} terminées` : 'la tâche terminée'}
                      </Text>
                    </Pressable>
                  )}
                </View>
              );
            })}

            {target && (
              <View style={styles.addBlock}>
                {links.entries.length > 1 && (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chips} keyboardShouldPersistTaps="handled">
                    {links.entries.map(({ list }) => (
                      <Pressable
                        key={list.id}
                        onPress={() => setTargetListId(list.id)}
                        style={[styles.chip, { borderColor: list.id === target.id ? theme.accent : theme.border }]}
                      >
                        <Text style={{ color: list.id === target.id ? theme.accent : theme.textMuted, fontSize: 11 }} numberOfLines={1}>
                          {list.name}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                )}
                <TextInput
                  value={draft}
                  onChangeText={setDraft}
                  onSubmitEditing={addTask}
                  placeholder={`Nouvelle tâche dans « ${target.name} »…`}
                  placeholderTextColor={theme.textMuted}
                  returnKeyType="done"
                  style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]}
                />
              </View>
            )}

            {picking ? (
              <View style={styles.pickBlock}>
                <Text style={[styles.pickTitle, { color: theme.text }]}>Associer une liste à cette note</Text>
                {unlinked.length === 0 && <Text style={[styles.muted, { color: theme.textMuted }]}>Toutes tes listes sont déjà associées.</Text>}
                {unlinked.map((list) => (
                  <Pressable key={list.id} onPress={() => void linkList(list.id)} style={styles.pickRow} accessibilityLabel={`Associer la liste ${list.name}`}>
                    <Text style={{ color: theme.text, fontSize: 13 }} numberOfLines={1}>📋 {list.name}</Text>
                  </Pressable>
                ))}
                <Pressable onPress={() => void createAndLink()} style={styles.pickRow} accessibilityLabel="Créer une liste pour cette note">
                  <Text style={{ color: theme.accent, fontSize: 13 }} numberOfLines={1}>＋ Nouvelle liste « {noteName} »</Text>
                </Pressable>
                <Pressable onPress={() => setPicking(false)} style={styles.pickRow}>
                  <Text style={{ color: theme.textMuted, fontSize: 12 }}>Annuler</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable onPress={() => setPicking(true)} style={styles.associate} accessibilityRole="button">
                <Text style={{ color: theme.accent, fontSize: 13 }}>🔗 Associer une liste…</Text>
              </Pressable>
            )}
            {error && <Text style={[styles.muted, { color: theme.danger }]}>{error}</Text>}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

//////// 3. Styles //////////////////////////////////////////////////////////

const styles = StyleSheet.create({
  // Même gabarit tactile que les autres boutons de l'en-tête (32 px) : le
  // badge est en position absolue, il ne pousse aucun voisin hors de l'écran.
  button: {
    minWidth: 32,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: 0,
    right: -2,
    minWidth: 15,
    height: 15,
    borderRadius: 8,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#fff', fontSize: 9, fontWeight: '700' },
  backdrop: { flex: 1, backgroundColor: Platform.OS === 'web' ? 'transparent' : 'rgba(0,0,0,0.12)' },
  popover: {
    position: 'absolute',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  popoverHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  popoverTitle: { fontSize: 14, fontWeight: '700', flex: 1 },
  closeButton: { paddingHorizontal: 8, paddingVertical: 4 },
  scroll: { flexGrow: 0 },
  muted: { fontSize: 12, paddingVertical: 4 },
  listBlock: { marginBottom: 10 },
  listHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
  listName: { fontSize: 13, fontWeight: '600', flex: 1 },
  smallAction: { paddingHorizontal: 4, paddingVertical: 4 },
  taskRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 5, minHeight: 32 },
  taskText: { flex: 1, fontSize: 13 },
  taskDone: { textDecorationLine: 'line-through' },
  addBlock: { marginTop: 2, marginBottom: 8, gap: 6 },
  chips: { flexGrow: 0 },
  chip: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3, marginRight: 6, maxWidth: 160 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, fontSize: 13 },
  associate: { paddingVertical: 8 },
  pickBlock: { marginTop: 4 },
  pickTitle: { fontSize: 12, fontWeight: '600', marginBottom: 2 },
  pickRow: { paddingVertical: 8 },
});
