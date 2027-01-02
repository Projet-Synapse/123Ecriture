import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Theme } from '../../theme';

// Bulle dédiée à la note ouverte jointe par la case « Joindre la note ouverte ».
// Affichée au-dessus du champ de saisie avant l'envoi, et sous le message une fois envoyé.
export function AiOpenNoteChip({
  note,
  theme,
  onRemove,
}: {
  note: { relPath: string; name: string };
  theme: Theme;
  onRemove?: () => void;
}) {
  return (
    <View
      style={[styles.chip, { borderColor: theme.accent, backgroundColor: theme.surface }]}
      accessibilityLabel={'Note jointe : ' + note.name}
    >
      <Text style={styles.icon}>📝</Text>
      <View style={styles.text}>
        <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>{note.name}</Text>
        <Text style={[styles.path, { color: theme.textMuted }]} numberOfLines={1}>Note ouverte · {note.relPath}</Text>
      </View>
      {onRemove ? (
        <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel="Ne plus joindre la note ouverte" hitSlop={8}>
          <Text style={{ color: theme.textMuted, fontSize: 14, fontWeight: '700' }}>×</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    marginTop: 6,
    marginHorizontal: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderRadius: 12,
    maxWidth: '92%',
  },
  icon: { fontSize: 16 },
  text: { flexShrink: 1 },
  title: { fontSize: 13, fontWeight: '600' },
  path: { fontSize: 11 },
});
