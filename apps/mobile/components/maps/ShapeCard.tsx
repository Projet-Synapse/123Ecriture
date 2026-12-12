import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { DEFAULT_PATH_WIDTH, DEFAULT_ZONE_OPACITY, PATH_DASHES, PATH_WIDTHS, ZONE_OPACITIES, type MapPath, type MapZone, type ShapeKind } from '../../lib/maps/mapShapes';
import { MAP_PALETTE } from '../../lib/maps/mapStyle';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/maps/ShapeCard.tsx — fiche d'une zone ou d'un chemin
//////////////////////////////////////////////////////////////////////////////
//
// Nom, couleur, opacité (zone) ou épaisseur et pointillés (chemin), note
// liée, édition des sommets, suppression. Chaque choix est enregistré
// aussitôt dans .123ecriture/maps.json.
//
//////////////////////////////////////////////////////////////////////////////

type Shape = MapZone | MapPath;
type Props = {
  theme: Theme;
  kind: ShapeKind;
  shape: Shape;
  color: string;
  noteTitle: string | null;
  editing: boolean;
  onPatch: (patch: Partial<MapZone & MapPath>) => void;
  onLinkNote: () => void;
  onOpenNote: () => void;
  onToggleEdit: () => void;
  onDelete: () => void;
  onClose: () => void;
};

export function ShapeCard({ theme, kind, shape, color, noteTitle, editing, onPatch, onLinkNote, onOpenNote, onToggleEdit, onDelete, onClose }: Props) {
  const [name, setName] = useState(shape.name ?? '');
  const btn = [styles.btn, { borderColor: theme.border }];
  const opt = (sel: boolean) => [styles.btn, { borderColor: sel ? theme.accent : theme.border, backgroundColor: sel ? theme.accent + '33' : 'transparent' }];
  const txt = { color: theme.text, fontSize: 12 };
  const commitName = () => {
    const t = name.trim();
    if (t !== (shape.name ?? '')) onPatch({ name: t || undefined });
  };
  const zone = kind === 'zones' ? (shape as MapZone) : null;
  const path = kind === 'paths' ? (shape as MapPath) : null;
  return (
    <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <View style={styles.row}>
        <Text style={{ color, fontSize: 16 }}>{kind === 'zones' ? '⬠' : '〰'}</Text>
        <TextInput value={name} onChangeText={setName} onBlur={commitName} onSubmitEditing={commitName} placeholder={kind === 'zones' ? 'Nom de la zone' : 'Nom du chemin'} placeholderTextColor={theme.textMuted} accessibilityLabel={kind === 'zones' ? 'Nom de la zone' : 'Nom du chemin'} style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
      </View>
      <Text style={{ color: theme.textMuted, fontSize: 12 }}>{noteTitle ? '📝 ' + noteTitle : 'Aucune note liée'}</Text>
      <View style={styles.row}>
        {MAP_PALETTE.map((c) => (
          <Pressable key={c} onPress={() => onPatch({ color: c })} style={[styles.swatch, { backgroundColor: c, borderColor: shape.color === c ? theme.text : 'transparent' }]} accessibilityLabel={'Couleur ' + c} />
        ))}
        <Pressable onPress={() => onPatch({ color: undefined })} style={opt(!shape.color)} accessibilityLabel="Couleur automatique"><Text style={txt}>Auto</Text></Pressable>
      </View>
      {zone && (
        <View style={styles.row}>
          <Text style={{ color: theme.textMuted, fontSize: 11 }}>Opacité</Text>
          {ZONE_OPACITIES.map((o) => (
            <Pressable key={o} onPress={() => onPatch({ opacity: o === DEFAULT_ZONE_OPACITY ? undefined : o })} style={opt((zone.opacity ?? DEFAULT_ZONE_OPACITY) === o)} accessibilityLabel={'Opacité ' + Math.round(o * 100) + ' %'}><Text style={txt}>{Math.round(o * 100)} %</Text></Pressable>
          ))}
        </View>
      )}
      {path && (
        <View style={styles.row}>
          <Text style={{ color: theme.textMuted, fontSize: 11 }}>Épaisseur</Text>
          {PATH_WIDTHS.map((wd) => (
            <Pressable key={wd} onPress={() => onPatch({ width: wd === DEFAULT_PATH_WIDTH ? undefined : wd })} style={opt((path.width ?? DEFAULT_PATH_WIDTH) === wd)} accessibilityLabel={'Épaisseur ' + wd}><Text style={txt}>{wd}</Text></Pressable>
          ))}
          {PATH_DASHES.map((d) => (
            <Pressable key={d.id} onPress={() => onPatch({ dash: d.id === 'solid' ? undefined : d.id })} style={opt((path.dash ?? 'solid') === d.id)} accessibilityLabel={'Trait ' + d.label}><Text style={txt}>{d.label}</Text></Pressable>
          ))}
        </View>
      )}
      <View style={styles.row}>
        {noteTitle && <Pressable onPress={onOpenNote} style={[styles.btn, { borderColor: theme.accent }]} accessibilityLabel="Ouvrir la note liée"><Text style={{ color: theme.accent, fontSize: 12 }}>Ouvrir</Text></Pressable>}
        <Pressable onPress={onLinkNote} style={btn} accessibilityLabel="Lier une note"><Text style={txt}>{noteTitle ? 'Changer de note' : 'Lier une note'}</Text></Pressable>
        <Pressable onPress={onToggleEdit} style={opt(editing)} accessibilityLabel="Modifier les sommets"><Text style={txt}>✎ Sommets</Text></Pressable>
        <Pressable onPress={onDelete} style={btn} accessibilityLabel={kind === 'zones' ? 'Supprimer la zone' : 'Supprimer le chemin'}><Text style={{ color: theme.danger, fontSize: 12 }}>Supprimer</Text></Pressable>
        <Pressable onPress={onClose} style={btn} accessibilityLabel="Fermer la fiche"><Text style={{ color: theme.textMuted, fontSize: 12 }}>Fermer</Text></Pressable>
      </View>
      {editing && <Text style={{ color: theme.textMuted, fontSize: 11 }}>Glisse un sommet pour le déplacer, un point du milieu pour en ajouter un ; touche un sommet pour le retirer.</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { position: 'absolute', left: 12, right: 12, bottom: 12, borderWidth: 1, borderRadius: 8, padding: 10, gap: 5, elevation: 4 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, alignItems: 'center' },
  btn: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  swatch: { width: 22, height: 22, borderRadius: 11, borderWidth: 2 },
  input: { flex: 1, borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, fontSize: 13 },
});
