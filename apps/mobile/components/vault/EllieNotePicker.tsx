import { useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { canAttachNote, filterEllieAttachableNotes, type EllieAttachmentRef } from '../../lib/ai/ellieAttachments';
import type { AiGatewaySettings } from '../../lib/ai/aiPolicy';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/vault/EllieNotePicker.tsx — sélecteur de notes à joindre à Ellie
//////////////////////////////////////////////////////////////////////////////
//
// Modale de recherche des notes du coffre, ouverte par le bouton 📎 du
// compositeur Ellie. Filtre par nom ou chemin (accents ignorés). Une note
// verrouillée 🔒, hors dossiers autorisés ou interdite par la passerelle
// n'est pas joignable : le tap renvoie la raison, sans l'ajouter.
//
//////////////////////////////////////////////////////////////////////////////

type Props = {
  visible: boolean;
  theme: Theme;
  notes: EllieAttachmentRef[];
  loading?: boolean;
  attachedPaths: readonly string[];
  gateway: AiGatewaySettings;
  locked: readonly string[];
  onClose: () => void;
  onSelect: (note: EllieAttachmentRef) => void;
  onDeny: (reason: string) => void;
};

export function EllieNotePicker({
  visible,
  theme,
  notes,
  loading,
  attachedPaths,
  gateway,
  locked,
  onClose,
  onSelect,
  onDeny,
}: Props) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => filterEllieAttachableNotes(notes, query), [notes, query]);
  const attached = useMemo(() => new Set(attachedPaths), [attachedPaths]);

  const close = () => {
    setQuery('');
    onClose();
  };

  const pick = (note: EllieAttachmentRef) => {
    if (attached.has(note.relPath)) return;
    const allowed = canAttachNote(gateway, locked, note.relPath);
    if (!allowed.ok) {
      onDeny(allowed.reason);
      return;
    }
    onSelect(note);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <Pressable style={styles.backdrop} onPress={close} accessibilityRole="button" accessibilityLabel="Fermer le sélecteur de notes">
        <Pressable
          style={[styles.dialog, { backgroundColor: theme.surface, borderColor: theme.border }]}
          onPress={(e) => e.stopPropagation()}
        >
          <Text style={[styles.title, { color: theme.text }]}>Joindre une note</Text>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Rechercher par nom…"
            placeholderTextColor={theme.textMuted}
            autoFocus
            style={[styles.search, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]}
          />
          {loading ? (
            <View style={styles.empty}>
              <ActivityIndicator size="small" color={theme.accent} />
            </View>
          ) : (
            <ScrollView style={styles.list} keyboardShouldPersistTaps="handled" accessibilityLabel="Notes du coffre">
              {filtered.length === 0 && (
                <Text style={[styles.hint, { color: theme.textMuted }]}>
                  {notes.length === 0 ? 'Aucune note dans le coffre.' : 'Aucune note ne correspond.'}
                </Text>
              )}
              {filtered.slice(0, 80).map((note) => {
                const allowed = canAttachNote(gateway, locked, note.relPath);
                const already = attached.has(note.relPath);
                const forbidden = !allowed.ok;
                return (
                  <Pressable
                    key={note.relPath}
                    onPress={() => pick(note)}
                    disabled={already}
                    accessibilityRole="button"
                    accessibilityLabel={
                      already
                        ? `« ${note.name} » déjà jointe`
                        : forbidden
                          ? `« ${note.name} » non joignable`
                          : `Joindre « ${note.name} »`
                    }
                    style={[styles.row, already && { opacity: 0.55 }]}
                  >
                    <Text style={{ color: forbidden ? theme.textMuted : theme.text, fontSize: 14 }} numberOfLines={1}>
                      {forbidden ? '🔒 ' : already ? '📎 ' : ''}
                      {note.name}
                    </Text>
                    <Text style={{ color: theme.textMuted, fontSize: 11 }} numberOfLines={1}>
                      {note.relPath}
                    </Text>
                  </Pressable>
                );
              })}
              {filtered.length > 80 && (
                <Text style={[styles.hint, { color: theme.textMuted }]}>+ {filtered.length - 80} autres — affine la recherche</Text>
              )}
            </ScrollView>
          )}
          <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Fermer" style={[styles.close, { borderColor: theme.border }]}>
            <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600' }}>Fermer</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  dialog: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '80%',
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  title: { fontSize: 16, fontWeight: '700' },
  search: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14 },
  list: { minHeight: 120, maxHeight: 320 },
  row: { paddingVertical: 8, paddingHorizontal: 4, gap: 2 },
  hint: { fontSize: 12, paddingVertical: 8, paddingHorizontal: 4 },
  empty: { minHeight: 120, alignItems: 'center', justifyContent: 'center' },
  close: { alignSelf: 'flex-end', paddingVertical: 6, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1 },
});
