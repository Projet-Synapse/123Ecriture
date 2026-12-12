import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { MapPin } from '../../lib/maps/mapsFile';
import { LABEL_MODES, MAP_PALETTE, PIN_ICONS, PIN_SHAPES, PIN_SIZES } from '../../lib/maps/mapStyle';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/maps/PinStyleEditor.tsx — apparence d'une épingle
//////////////////////////////////////////////////////////////////////////////
//
// Icône, couleur, forme, taille et mode d'étiquette. Chaque choix est
// enregistré aussitôt dans .123ecriture/maps.json (champs facultatifs ;
// « Auto » retire le champ : couleur du supertag, épingle, moyenne…).
//
//////////////////////////////////////////////////////////////////////////////

export type PinStylePatch = Partial<Pick<MapPin, 'icon' | 'color' | 'shape' | 'size' | 'labelMode'>>;

type Props = { theme: Theme; pin: MapPin; autoColor: string; onChange: (patch: PinStylePatch) => void };

export function PinStyleEditor({ theme, pin, autoColor, onChange }: Props) {
  const opt = (selected: boolean) => [styles.opt, { borderColor: selected ? theme.accent : theme.border, backgroundColor: selected ? theme.accent + '33' : 'transparent' }];
  const txt = { color: theme.text, fontSize: 12 };
  return (
    <View style={styles.wrap}>
      <Text style={[styles.h, { color: theme.textMuted }]}>Icône</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        <Pressable onPress={() => onChange({ icon: undefined })} style={opt(!pin.icon)} accessibilityLabel="Sans icône"><Text style={txt}>Aucune</Text></Pressable>
        {PIN_ICONS.map((ic) => (
          <Pressable key={ic} onPress={() => onChange({ icon: ic })} style={opt(pin.icon === ic)} accessibilityLabel={'Icône ' + ic}><Text style={{ fontSize: 15 }}>{ic}</Text></Pressable>
        ))}
      </ScrollView>
      <Text style={[styles.h, { color: theme.textMuted }]}>Couleur</Text>
      <View style={styles.row}>
        <Pressable onPress={() => onChange({ color: undefined })} style={opt(!pin.color)} accessibilityLabel="Couleur automatique (supertag)">
          <Text style={txt}><Text style={{ color: autoColor }}>●</Text> Auto</Text>
        </Pressable>
        {MAP_PALETTE.map((c) => (
          <Pressable key={c} onPress={() => onChange({ color: c })} style={[styles.swatch, { backgroundColor: c, borderColor: pin.color === c ? theme.text : 'transparent' }]} accessibilityLabel={'Couleur ' + c} />
        ))}
      </View>
      <Text style={[styles.h, { color: theme.textMuted }]}>Forme et taille</Text>
      <View style={styles.row}>
        {PIN_SHAPES.map((s) => (
          <Pressable key={s.id} onPress={() => onChange({ shape: s.id === 'pin' ? undefined : s.id })} style={opt((pin.shape ?? 'pin') === s.id)} accessibilityLabel={'Forme ' + s.label}><Text style={txt}>{s.glyph} {s.label}</Text></Pressable>
        ))}
      </View>
      <View style={styles.row}>
        {PIN_SIZES.map((s) => (
          <Pressable key={s.id} onPress={() => onChange({ size: s.id === 'm' ? undefined : s.id })} style={opt((pin.size ?? 'm') === s.id)} accessibilityLabel={'Taille ' + s.label}><Text style={txt}>{s.label}</Text></Pressable>
        ))}
      </View>
      <Text style={[styles.h, { color: theme.textMuted }]}>Étiquette</Text>
      <View style={styles.row}>
        {LABEL_MODES.map((m) => (
          <Pressable key={m.id} onPress={() => onChange({ labelMode: m.id === 'always' ? undefined : m.id })} style={opt((pin.labelMode ?? 'always') === m.id)} accessibilityLabel={'Étiquette ' + m.label}><Text style={txt}>{m.label}</Text></Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 4, marginTop: 4 },
  h: { fontSize: 11, fontWeight: '700', marginTop: 2 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, alignItems: 'center' },
  opt: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3 },
  swatch: { width: 22, height: 22, borderRadius: 11, borderWidth: 2 },
});
