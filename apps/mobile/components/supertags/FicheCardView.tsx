import { StyleSheet, Text, View } from 'react-native';

import { ficheView } from '../../lib/supertags/ficheCard';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/supertags/FicheCardView.tsx — la fiche en carte dans l'Aperçu
//////////////////////////////////////////////////////////////////////////////
//
// Mode lecture (NoteRenderer, rule « fence ») : même contenu que la carte
// de l'éditeur (lib/editor/ficheWidget), en lecture seule ; les [[liens]]
// des valeurs sont cliquables. On édite en mode Intermédiaire ou dans le
// panneau Propriétés.
//
//////////////////////////////////////////////////////////////////////////////

export function FicheCardView({ content, theme, onOpenWikilink }: { content: string; theme: Theme; onOpenWikilink?: (target: string) => void }) {
  const v = ficheView(content.replace(/\n$/, ''));
  return (
    <View testID="fiche-carte-apercu" style={[styles.card, { borderColor: theme.border, borderLeftColor: theme.accent, backgroundColor: theme.surface }]}>
      <View style={styles.head}>
        <Text style={[styles.title, { color: theme.text }]}>📇 Fiche</Text>
        {v.tags.map((t) => (
          <Text key={t} style={[styles.tag, { color: theme.accent, backgroundColor: theme.accent + '1f' }]}>#{t}</Text>
        ))}
        {v.templateCount > 0 && <Text style={[styles.muted, { color: theme.textMuted }]}>📄 gabarit lié</Text>}
      </View>
      {v.broken ? (
        <Text style={[styles.muted, { color: theme.textMuted }]}>⚠️ Contenu illisible (YAML) : à corriger en mode Source.</Text>
      ) : (
        v.rows.map((row) => (
          <View key={row.key} style={styles.row}>
            <Text style={[styles.key, { color: theme.textMuted }]}>{row.key}</Text>
            <Text style={[styles.value, { color: theme.text }]}>
              {splitLinks(row.text).map((part, i) =>
                part.link ? (
                  <Text key={i} style={{ color: theme.accent, textDecorationLine: 'underline' }} onPress={() => onOpenWikilink?.(part.link as string)}>
                    {part.link}
                  </Text>
                ) : (
                  <Text key={i}>{part.text}</Text>
                ),
              )}
            </Text>
          </View>
        ))
      )}
    </View>
  );
}

function splitLinks(text: string): { text: string; link?: string }[] {
  const out: { text: string; link?: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ text: text.slice(last, at) });
    out.push({ text: m[0], link: m[1].trim() });
    last = at + m[0].length;
  }
  if (last < text.length || out.length === 0) out.push({ text: text.slice(last) || '—' });
  return out;
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderLeftWidth: 3, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, marginVertical: 6, gap: 2 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 2 },
  title: { fontWeight: '700', fontSize: 14 },
  tag: { borderRadius: 4, paddingHorizontal: 5, fontSize: 12, overflow: 'hidden' },
  muted: { fontSize: 12 },
  row: { flexDirection: 'row', gap: 10 },
  key: { minWidth: 70, fontSize: 13 },
  value: { flex: 1, fontSize: 13 },
});
