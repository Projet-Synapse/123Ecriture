import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { flattenNotes } from '../../lib/notes/vaultTree';
import { useVaultTreeEntry } from '../../lib/notes/useVaultTree';
import { useVaults } from '../../lib/sync/VaultsContext';
import { WikilinkSuggestTextInput } from '../editors/WikilinkSuggestTextInput';

import { DEFAULT_PATH_WIDTH, DEFAULT_WALL_WIDTH, DEFAULT_ZONE_OPACITY, PATH_DASHES, PATH_WIDTHS, ROOM_FILLS, WALL_WIDTHS, ZONE_OPACITIES, type MapPath, type MapRoom, type MapZone, type ShapeKind } from '../../lib/maps/mapShapes';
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

type Shape = MapZone | MapPath | MapRoom;
type Props = {
  theme: Theme;
  kind: ShapeKind;
  shape: Shape;
  color: string;
  noteTitle: string | null;
  noteDescription?: string | null;
  editing: boolean;
  onPatch: (patch: Partial<MapZone & MapPath & MapRoom>) => void;
  // Pièces : ouvrir le [[lien]] du nom, redimensionner (± une case).
  onOpenLink?: () => void;
  onResize?: (dw: number, dh: number) => void;
  onLinkNote: () => void;
  onOpenNote: () => void;
  onToggleEdit: () => void;
  onDelete: () => void;
  onClose: () => void;
};

export function ShapeCard({ theme, kind, shape, color, noteTitle, noteDescription, editing, onPatch, onLinkNote, onOpenNote, onToggleEdit, onDelete, onClose, onOpenLink, onResize }: Props) {
  const [name, setName] = useState(shape.name ?? '');
  const btn = [styles.btn, { borderColor: theme.border }];
  const opt = (sel: boolean) => [styles.btn, { borderColor: sel ? theme.accent : theme.border, backgroundColor: sel ? theme.accent + '33' : 'transparent' }];
  const txt = { color: theme.text, fontSize: 12 };
  const commitName = (value = name) => {
    const t = value.trim();
    if (t !== (shape.name ?? '')) onPatch({ name: t || undefined });
  };
  // Pièces : le nom peut être un [[lien interne]] — suggestions des notes du coffre.
  const { activeVaultPath } = useVaults();
  const { tree } = useVaultTreeEntry(activeVaultPath);
  const noteNames = useMemo(() => flattenNotes(tree).map((n) => n.name), [tree]);
  const zone = kind === 'zones' ? (shape as MapZone) : null;
  const path = kind === 'paths' ? (shape as MapPath) : null;
  const room = kind === 'rooms' ? (shape as MapRoom) : null;
  const what = room ? 'de la pièce' : zone ? 'de la zone' : 'du chemin';
  return (
    <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <View style={styles.row}>
        <Text style={{ color: room ? theme.text : color, fontSize: 16 }}>{room ? '⬡' : kind === 'zones' ? '⬠' : '〰'}</Text>
        {room ? (
          <WikilinkSuggestTextInput value={name} onChangeText={setName} onBlur={() => commitName()} onSubmitEditing={() => commitName()} onPicked={(t) => commitName(t)} noteNames={noteNames} theme={theme} placeholder="Nom (ou [[Note]])" placeholderTextColor={theme.textMuted} accessibilityLabel={'Nom ' + what} wrapStyle={styles.inputWrap} style={[styles.input, styles.inputInWrap, { color: theme.text, borderColor: theme.border }]} />
        ) : (
        <TextInput value={name} onChangeText={setName} onBlur={() => commitName()} onSubmitEditing={() => commitName()} placeholder={'Nom ' + what} placeholderTextColor={theme.textMuted} accessibilityLabel={'Nom ' + what} style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
        )}
      </View>
      {room ? (
        noteDescription ? (
          <View style={[styles.descBox, { borderLeftColor: theme.accent, backgroundColor: theme.accent + '14' }]} accessibilityLabel="Aperçu de la description de la note liée">
            <Text style={{ color: theme.text, fontSize: 12 }} numberOfLines={3}>{noteDescription}</Text>
          </View>
        ) : (
          <Text style={{ color: theme.textMuted, fontSize: 11 }}>Écris le nom entre [[crochets]] pour en faire un lien : un appui sur le nom ouvre la note (créée si besoin). Glisse la pièce pour la déplacer ; glisse les poignées de ses angles et de ses côtés pour la redimensionner.</Text>
        )
      ) : (
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>{noteTitle ? '📝 ' + noteTitle : 'Aucune note liée'}</Text>
      )}
      {room && (
        <>
          <View style={styles.row}>
            <Text style={{ color: theme.textMuted, fontSize: 11 }}>Sol</Text>
            {ROOM_FILLS.map((c) => (
              <Pressable key={c} onPress={() => onPatch({ color: c === ROOM_FILLS[0] ? undefined : c })} style={[styles.swatch, { backgroundColor: c, borderColor: (room.color ?? ROOM_FILLS[0]) === c ? theme.text : theme.border }]} accessibilityLabel={'Sol ' + c} />
            ))}
          </View>
          <View style={styles.row}>
            <Text style={{ color: theme.textMuted, fontSize: 11 }}>Murs</Text>
            {['#3b3a36', '#7a5a3a', '#8a8270', '#2f4f6f', '#7c2d2d'].map((c) => (
              <Pressable key={c} onPress={() => onPatch({ wallColor: c === '#3b3a36' ? undefined : c })} style={[styles.swatch, { backgroundColor: c, borderColor: (room.wallColor ?? '#3b3a36') === c ? theme.accent : 'transparent' }]} accessibilityLabel={'Murs ' + c} />
            ))}
            {WALL_WIDTHS.map((wd) => (
              <Pressable key={wd} onPress={() => onPatch({ wallWidth: wd === DEFAULT_WALL_WIDTH ? undefined : wd })} style={opt((room.wallWidth ?? DEFAULT_WALL_WIDTH) === wd)} accessibilityLabel={'Épaisseur des murs ' + wd}><Text style={txt}>{wd}</Text></Pressable>
            ))}
          </View>
          {onResize && (
            <View style={styles.row}>
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>Taille</Text>
              <Pressable onPress={() => onResize(-1, 0)} style={btn} accessibilityLabel="Moins large"><Text style={txt}>↔ −</Text></Pressable>
              <Pressable onPress={() => onResize(1, 0)} style={btn} accessibilityLabel="Plus large"><Text style={txt}>↔ ＋</Text></Pressable>
              <Pressable onPress={() => onResize(0, -1)} style={btn} accessibilityLabel="Moins haute"><Text style={txt}>↕ −</Text></Pressable>
              <Pressable onPress={() => onResize(0, 1)} style={btn} accessibilityLabel="Plus haute"><Text style={txt}>↕ ＋</Text></Pressable>
            </View>
          )}
        </>
      )}
      {!room && <View style={styles.row}>
        {MAP_PALETTE.map((c) => (
          <Pressable key={c} onPress={() => onPatch({ color: c })} style={[styles.swatch, { backgroundColor: c, borderColor: shape.color === c ? theme.text : 'transparent' }]} accessibilityLabel={'Couleur ' + c} />
        ))}
        <Pressable onPress={() => onPatch({ color: undefined })} style={opt(!shape.color)} accessibilityLabel="Couleur automatique"><Text style={txt}>Auto</Text></Pressable>
      </View>}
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
        {onOpenLink && <Pressable onPress={onOpenLink} style={[styles.btn, { borderColor: theme.accent }]} accessibilityLabel="Ouvrir le lien de la pièce"><Text style={{ color: theme.accent, fontSize: 12 }}>Ouvrir la note</Text></Pressable>}
        {noteTitle && <Pressable onPress={onOpenNote} style={[styles.btn, { borderColor: theme.accent }]} accessibilityLabel="Ouvrir la note liée"><Text style={{ color: theme.accent, fontSize: 12 }}>Ouvrir</Text></Pressable>}
        {!room && <Pressable onPress={onLinkNote} style={btn} accessibilityLabel="Lier une note"><Text style={txt}>{noteTitle ? 'Changer de note' : 'Lier une note'}</Text></Pressable>}
        <Pressable onPress={onToggleEdit} style={opt(editing)} accessibilityLabel="Modifier les sommets"><Text style={txt}>✎ Sommets</Text></Pressable>
        <Pressable onPress={onDelete} style={btn} accessibilityLabel={'Supprimer ' + (room ? 'la pièce' : zone ? 'la zone' : 'le chemin')}><Text style={{ color: theme.danger, fontSize: 12 }}>Supprimer</Text></Pressable>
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
  inputWrap: { flex: 1 },
  inputInWrap: { flex: undefined },
  input: { flex: 1, borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, fontSize: 13 },
  descBox: { borderLeftWidth: 2, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 5 },
});
