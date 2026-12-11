import { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { useVaultLinkIndex } from '../../lib/linkIndex';
import { filterRows, sortRows, supertagRows } from '../../lib/supertags/supertagTable';
import { FIELD_TYPE_ICONS, findSupertag, type Supertag } from '../../lib/supertags/supertags';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/supertags/SupertagTable.tsx — vue en tableau des notes d'un supertag
//////////////////////////////////////////////////////////////////////////////
//
// Plein écran (Modal, desktop et téléphone) : une ligne par note portant le
// supertag (ou un descendant), une colonne par champ. Clic sur un en-tête
// = tri (puis tri inverse), champ de filtre, clic sur une ligne = ouvre la
// note. Données : l'index des liens (aucune lecture du coffre).
//
//////////////////////////////////////////////////////////////////////////////

type Props = {
  theme: Theme;
  supertags: readonly Supertag[];
  supertagId: string | null;
  onClose: () => void;
  onOpenNote: (relPath: string) => void;
};

const COL_WIDTH = 140;

export function SupertagTable({ theme, supertags, supertagId, onClose, onOpenNote }: Props) {
  const snapshot = useVaultLinkIndex();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ column: string; direction: 'asc' | 'desc' }>({ column: 'title', direction: 'asc' });
  const tag = findSupertag(supertags, supertagId ?? undefined);
  const { fields, rows } = useMemo(
    () => (supertagId ? supertagRows(supertags, supertagId, snapshot.entries) : { fields: [], rows: [] }),
    [supertags, supertagId, snapshot.entries],
  );
  const shown = useMemo(() => sortRows(filterRows(rows, query), sort.column, sort.direction), [rows, query, sort]);
  const toggleSort = (column: string) =>
    setSort((cur) => ({ column, direction: cur.column === column && cur.direction === 'asc' ? 'desc' : 'asc' }));
  const arrow = (column: string) => (sort.column === column ? (sort.direction === 'asc' ? ' ▲' : ' ▼') : '');

  return (
    <Modal visible={Boolean(tag)} animationType="slide" onRequestClose={onClose} transparent={false}>
      <View style={[styles.screen, { backgroundColor: theme.background }]}>
        <View style={[styles.header, { borderBottomColor: theme.border }]}>
          <Text style={[styles.title, { color: tag?.color ?? theme.text }]} numberOfLines={1}>
            {tag?.icon ? `${tag.icon} ` : ''}#{tag?.name} · {shown.length} note{shown.length > 1 ? 's' : ''}
          </Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Fermer le tableau" style={styles.close}>
            <Text style={{ color: theme.textMuted }}>Fermer</Text>
          </Pressable>
        </View>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Filtrer (titre ou valeurs)…"
          placeholderTextColor={theme.textMuted}
          style={[styles.filter, { color: theme.text, borderColor: theme.border }]}
        />
        {(snapshot.progress.running || snapshot.fromCache) && (
          <Text style={[styles.muted, { color: theme.textMuted }]}>Index des liens en cours de mise à jour…</Text>
        )}
        <ScrollView horizontal style={styles.flex}>
          <View>
            <View style={[styles.row, styles.headRow, { borderBottomColor: theme.border }]}>
              <Pressable onPress={() => toggleSort('title')} style={[styles.cell, styles.titleCell]}>
                <Text style={[styles.head, { color: theme.text }]}>Note{arrow('title')}</Text>
              </Pressable>
              {fields.map((f) => (
                <Pressable key={f.id} onPress={() => toggleSort(f.id)} style={styles.cell}>
                  <Text style={[styles.head, { color: theme.text }]} numberOfLines={1}>
                    {FIELD_TYPE_ICONS[f.type]} {f.name}
                    {arrow(f.id)}
                  </Text>
                </Pressable>
              ))}
            </View>
            <ScrollView style={styles.flex}>
              {shown.map((r) => (
                <Pressable
                  key={r.relPath}
                  onPress={() => {
                    onClose();
                    onOpenNote(r.relPath);
                  }}
                  style={[styles.row, { borderBottomColor: theme.border }]}
                >
                  <View style={[styles.cell, styles.titleCell]}>
                    <Text style={{ color: theme.accent, fontSize: 12 }} numberOfLines={1}>{r.title}</Text>
                    {r.via.toLowerCase() !== tag?.name.toLowerCase() && (
                      <Text style={[styles.via, { color: theme.textMuted }]}>#{r.via}</Text>
                    )}
                  </View>
                  {fields.map((f) => (
                    <View key={f.id} style={styles.cell}>
                      <Text style={{ color: theme.text, fontSize: 12 }} numberOfLines={2}>{r.cells[f.id] || '—'}</Text>
                    </View>
                  ))}
                </Pressable>
              ))}
              {shown.length === 0 && (
                <Text style={[styles.muted, { color: theme.textMuted }]}>
                  {rows.length === 0 ? 'Aucune note ne porte encore ce supertag.' : 'Aucune note ne correspond au filtre.'}
                </Text>
              )}
            </ScrollView>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1 },
  title: { fontSize: 14, fontWeight: '700', flex: 1 },
  close: { paddingHorizontal: 8, paddingVertical: 4 },
  filter: { margin: 10, borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6, fontSize: 13 },
  muted: { fontSize: 12, padding: 10 },
  row: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth },
  headRow: { borderBottomWidth: 1 },
  cell: { width: COL_WIDTH, paddingHorizontal: 8, paddingVertical: 8, justifyContent: 'center' },
  titleCell: { width: 180 },
  head: { fontSize: 12, fontWeight: '700' },
  via: { fontSize: 10 },
});
