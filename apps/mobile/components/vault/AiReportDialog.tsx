// ✒️ 123ECRITURE — components/vault/AiReportDialog.tsx — fenêtre de signalement d'une réponse de l'Assistant
//////////////////////////////////////////////////////////////////////////////
//
// Ouverte par « ⚑ Signaler » sous la dernière réponse. Choix multiple des
// types de faute (cases à cocher), petit champ libre facultatif, puis
// « Signaler et régénérer » : l'Assistant examine, écrit son rapport et
// régénère sa réponse.
//
//////////////////////////////////////////////////////////////////////////////

import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { AI_REPORT_DETAIL_MAX, AI_REPORT_KINDS, type AiReportKind } from '../../lib/ai/aiReports';
import type { Theme } from '../../theme';

export function AiReportDialog({
  visible,
  theme,
  assistantName,
  onCancel,
  onSubmit,
}: {
  visible: boolean;
  theme: Theme;
  assistantName: string;
  onCancel: () => void;
  onSubmit: (kinds: AiReportKind[], detail: string) => void;
}) {
  const [kinds, setKinds] = useState<AiReportKind[]>([]);
  const [detail, setDetail] = useState('');


  const toggle = (id: AiReportKind) => setKinds((cur) => (cur.includes(id) ? cur.filter((k) => k !== id) : [...cur, id]));
  const canSubmit = kinds.length > 0;
  const reset = () => {
    setKinds([]);
    setDetail('');
  };
  const cancel = () => {
    reset();
    onCancel();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={cancel}>
      <Pressable style={styles.backdrop} onPress={cancel} accessibilityRole="button" accessibilityLabel="Fermer le signalement">
        <Pressable style={[styles.dialog, { backgroundColor: theme.surface, borderColor: theme.border }]} onPress={(e) => e.stopPropagation()}>
          <Text style={[styles.title, { color: theme.text }]}>⚑ Signaler cette réponse</Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            Réservé aux fautes importantes de {assistantName}. Coche un ou plusieurs types. {assistantName} examinera ce qui s’est passé, écrira un
            rapport (consultable dans Paramètres → 🤖 IA / Passerelle), puis régénérera sa réponse.
          </Text>
          <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
            {AI_REPORT_KINDS.map((kind) => {
              const checked = kinds.includes(kind.id);
              return (
                <Pressable
                  key={kind.id}
                  onPress={() => toggle(kind.id)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked }}
                  accessibilityLabel={kind.label}
                  style={[styles.row, { borderColor: checked ? theme.accent : theme.border }]}
                >
                  <Text style={{ color: checked ? theme.accent : theme.textMuted, fontSize: 16, width: 22 }}>{checked ? '☑' : '☐'}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontSize: 14, fontWeight: '600' }}>{kind.label}</Text>
                    <Text style={{ color: theme.textMuted, fontSize: 11 }}>{kind.hint}</Text>
                  </View>
                </Pressable>
              );
            })}
            <TextInput
              value={detail}
              onChangeText={setDetail}
              multiline
              maxLength={AI_REPORT_DETAIL_MAX}
              placeholder="Précision (facultatif)"
              placeholderTextColor={theme.textMuted}
              accessibilityLabel="Précision facultative sur le problème"
              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]}
            />
          </ScrollView>
          <View style={styles.actions}>
            <Pressable onPress={cancel} accessibilityRole="button" style={[styles.btn, { borderColor: theme.border }]}>
              <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600' }}>Annuler</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                if (!canSubmit) return;
                onSubmit(kinds, detail.trim());
                reset();
              }}
              disabled={!canSubmit}
              accessibilityRole="button"
              accessibilityState={{ disabled: !canSubmit }}
              style={[styles.btn, { borderColor: theme.accent, backgroundColor: theme.accent, opacity: canSubmit ? 1 : 0.45 }]}
            >
              <Text style={{ color: '#fff', fontSize: 13, fontWeight: '600' }}>Signaler et régénérer</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  dialog: { width: '100%', maxWidth: 460, maxHeight: '90%', borderWidth: 1, borderRadius: 12, padding: 14, gap: 10 },
  title: { fontSize: 16, fontWeight: '700' },
  hint: { fontSize: 12, lineHeight: 17 },
  list: { flexGrow: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 8, padding: 8, marginBottom: 6 },
  input: { borderWidth: 1, borderRadius: 8, padding: 8, minHeight: 60, fontSize: 13, textAlignVertical: 'top' },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  btn: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7 },
});
