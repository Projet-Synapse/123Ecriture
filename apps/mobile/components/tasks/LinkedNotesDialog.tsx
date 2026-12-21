import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { getSharedVaultTree } from '../../lib/notes/useVaultTree';
import { flattenNotes } from '../../lib/notes/vaultTree';
import { addNoteLink, linkedNotesOf, orphanLinkedNotes, removeNoteLink, suggestNotes } from '../../lib/tasks/taskNoteLinks';
import { errorMessage } from '../../lib/errorMessage';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/tasks/LinkedNotesDialog.tsx — notes associées à une liste de tâches
//////////////////////////////////////////////////////////////////////////////
//
// Ouverte depuis le menu ⋯ d'une liste (écran Tâches) : montre les notes déjà
// associées (une note introuvable est signalée « ⚠ introuvable » mais gardée,
// avec un bouton pour la retirer) et propose des notes du coffre au fil de la
// saisie (nom d'abord, puis chemin ; accents et casse ignorés). Chaque
// ajout/retrait écrit tout de suite dans tasklists.json via le pont — la note
// n'est jamais modifiée.
//
//////////////////////////////////////////////////////////////////////////////

type Props = {
  theme: Theme;
  list: TaskList;
  onChanged: (lists: TaskList[]) => void;
  onClose: () => void;
};

export function LinkedNotesDialog({ theme, list, onChanged, onClose }: Props) {
  const [notes, setNotes] = useState<VaultNoteNode[] | null>(null);
  const [query, setQuery] = useState('');
  const [linked, setLinked] = useState<string[]>(() => linkedNotesOf(list));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const tree = await getSharedVaultTree();
        if (!cancelled) setNotes(flattenNotes(tree));
      } catch (e) {
        if (!cancelled) {
          setNotes([]);
          setError(errorMessage(e));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const orphans = useMemo(() => new Set(orphanLinkedNotes({ ...list, linkedNotes: linked }, (notes ?? []).map((n) => n.relPath))), [list, linked, notes]);
  const suggestions = useMemo(() => suggestNotes(notes ?? [], query, linked, 8), [notes, query, linked]);

  const save = async (next: string[]) => {
    const bridge = window.taskLists;
    if (!bridge) return;
    setBusy(true);
    setError(null);
    try {
      const lists = await bridge.setLinkedNotes(list.id, next);
      setLinked(linkedNotesOf(lists.find((entry) => entry.id === list.id) ?? { linkedNotes: next }));
      onChanged(lists);
    } catch (e) {
      console.error('[tasks] association aux notes :', e);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const nameOf = (relPath: string) => (relPath.split('/').pop() ?? relPath).replace(/\.(mdx?|canvas|chart|excalidraw)$/i, '');

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel="Fermer">
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={[styles.dialog, { backgroundColor: theme.surface, borderColor: theme.border }]}
        >
          <Text style={[styles.title, { color: theme.text }]} numberOfLines={2}>
            Notes associées à « {list.name} »
          </Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            La liste s’affichera en aperçu (☑) en haut à droite de ces notes. Les notes ne sont jamais modifiées.
          </Text>
          <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
            {linked.length === 0 && <Text style={[styles.hint, { color: theme.textMuted }]}>Aucune note associée pour l’instant.</Text>}
            {linked.map((relPath) => (
              <View key={relPath} style={styles.row}>
                <View style={styles.rowText}>
                  <Text style={{ color: orphans.has(relPath) ? theme.textMuted : theme.text, fontSize: 13 }} numberOfLines={1}>
                    📝 {nameOf(relPath)}
                    {orphans.has(relPath) ? '  ⚠ introuvable' : ''}
                  </Text>
                  <Text style={{ color: theme.textMuted, fontSize: 11 }} numberOfLines={1}>
                    {relPath}
                  </Text>
                </View>
                <Pressable
                  onPress={() => void save(removeNoteLink(linked, relPath))}
                  disabled={busy}
                  style={styles.remove}
                  accessibilityLabel={`Retirer l'association avec ${nameOf(relPath)}`}
                >
                  <Text style={{ color: theme.textMuted }}>✕</Text>
                </Pressable>
              </View>
            ))}

            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Chercher une note à associer…"
              placeholderTextColor={theme.textMuted}
              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]}
            />
            {notes === null && <Text style={[styles.hint, { color: theme.textMuted }]}>Chargement des notes…</Text>}
            {notes !== null && suggestions.length === 0 && (
              <Text style={[styles.hint, { color: theme.textMuted }]}>{query ? 'Aucune note ne correspond.' : 'Aucune autre note.'}</Text>
            )}
            {suggestions.map((note) => (
              <Pressable
                key={note.relPath}
                onPress={() => void save(addNoteLink(linked, note.relPath))}
                disabled={busy}
                style={styles.row}
                accessibilityLabel={`Associer la note ${note.name}`}
              >
                <View style={styles.rowText}>
                  <Text style={{ color: theme.text, fontSize: 13 }} numberOfLines={1}>
                    ＋ {note.name}
                  </Text>
                  <Text style={{ color: theme.textMuted, fontSize: 11 }} numberOfLines={1}>
                    {note.relPath}
                  </Text>
                </View>
              </Pressable>
            ))}
            {error && <Text style={[styles.hint, { color: theme.danger }]}>{error}</Text>}
          </ScrollView>
          <Pressable onPress={onClose} style={[styles.done, { backgroundColor: theme.accent }]} accessibilityRole="button">
            <Text style={styles.doneText}>Terminé</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  dialog: { width: '100%', maxWidth: 460, maxHeight: '85%', borderWidth: 1, borderRadius: 12, padding: 14 },
  title: { fontSize: 15, fontWeight: '700', marginBottom: 4 },
  hint: { fontSize: 12, paddingVertical: 4 },
  scroll: { flexGrow: 0, marginVertical: 6 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 7, gap: 8 },
  rowText: { flex: 1 },
  remove: { paddingHorizontal: 10, paddingVertical: 6 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, fontSize: 13, marginTop: 10, marginBottom: 4 },
  done: { alignSelf: 'flex-end', borderRadius: 8, paddingHorizontal: 16, paddingVertical: 8 },
  doneText: { color: '#fff', fontWeight: '600' },
});
