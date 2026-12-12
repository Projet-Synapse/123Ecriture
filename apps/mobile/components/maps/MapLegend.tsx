import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/maps/MapLegend.tsx — légende repliable de la carte
//////////////////////////////////////////////////////////////////////////////
//
// Supertags 🗺️ Cartographiques présents (icône, couleur, nombre ; un appui
// les masque/affiche comme les pastilles), icônes et couleurs propres
// utilisées. Repliée par défaut sur petit écran.
//
//////////////////////////////////////////////////////////////////////////////

export type LegendTag = { id: string; name: string; color: string; icon: string | null; count: number };
type Props = { theme: Theme; tags: LegendTag[]; icons: [string, number][]; colors: [string, number][]; hidden: ReadonlySet<string>; onToggleTag: (id: string) => void; startOpen: boolean };

export function MapLegend({ theme, tags, icons, colors, hidden, onToggleTag, startOpen }: Props) {
  const [open, setOpen] = useState(startOpen);
  if (!tags.length && !icons.length && !colors.length) return null;
  return (
    <View style={[styles.box, { backgroundColor: theme.surface + 'ee', borderColor: theme.border }]}>
      <Pressable onPress={() => setOpen((o) => !o)} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={open ? 'Replier la légende' : 'Déplier la légende'}>
        <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>{open ? '▾' : '▸'} Légende</Text>
      </Pressable>
      {open && (
        <ScrollView style={styles.scroll} contentContainerStyle={{ gap: 2 }}>
          {tags.map((t) => {
            const off = hidden.has(t.id);
            return (
              <Pressable key={t.id} onPress={() => onToggleTag(t.id)} accessibilityLabel={(off ? 'Afficher #' : 'Masquer #') + t.name} style={{ opacity: off ? 0.45 : 1 }}>
                <Text style={{ color: theme.text, fontSize: 12 }}><Text style={{ color: t.color }}>●</Text> {t.icon ? t.icon + ' ' : ''}#{t.name} · {t.count}</Text>
              </Pressable>
            );
          })}
          {icons.length > 0 && <Text style={[styles.h, { color: theme.textMuted }]}>Icônes</Text>}
          {icons.length > 0 && (
            <View style={styles.row}>
              {icons.map(([ic, n]) => <Text key={ic} style={{ color: theme.text, fontSize: 12 }}>{ic} {n}</Text>)}
            </View>
          )}
          {colors.length > 0 && <Text style={[styles.h, { color: theme.textMuted }]}>Couleurs propres</Text>}
          {colors.length > 0 && (
            <View style={styles.row}>
              {colors.map(([c, n]) => <Text key={c} style={{ color: theme.text, fontSize: 12 }}><Text style={{ color: c }}>●</Text> {n}</Text>)}
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { position: 'absolute', left: 8, top: 8, borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5, maxWidth: 220 },
  scroll: { maxHeight: 220, marginTop: 4 },
  h: { fontSize: 11, fontWeight: '700', marginTop: 4 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
