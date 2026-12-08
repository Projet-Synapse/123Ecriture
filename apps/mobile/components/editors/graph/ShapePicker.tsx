import { Pressable, Text, View } from 'react-native';

import { NODE_SHAPES, SHAPE_GLYPHS, SHAPE_LABELS, type NodeShape } from '../../../lib/graph/graphShapes';
import type { Theme } from '../../../theme';

// ✒️ 123ECRITURE — components/editors/graph/ShapePicker.tsx — choix d'une forme de nœud
//////////////////////////////////////////////////////////////////////////////
//
// Rangée de pastilles (● ■ ◆ ▲ ⬢ ★). Sert aux réglages globaux, à chaque
// groupe de couleur et au menu d'un nœud. `value` null = « par défaut » :
// aucune pastille n'est active ; si `allowDefault` est fourni, une pastille
// « Défaut » la sélectionne explicitement.
//
//////////////////////////////////////////////////////////////////////////////

export function ShapePicker({
  value,
  onChange,
  theme,
  label,
  defaultLabel,
}: {
  value: NodeShape | null;
  onChange: (shape: NodeShape | null) => void;
  theme: Theme;
  // Début des libellés d'accessibilité (« Forme du groupe 2 »).
  label: string;
  // Fournir pour proposer la pastille « par défaut » (renvoie null).
  defaultLabel?: string;
}) {
  const chip = (active: boolean) => ({
    minWidth: 28,
    height: 26,
    paddingHorizontal: 6,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    borderColor: active ? theme.accent : theme.border,
    backgroundColor: active ? theme.accent : 'transparent',
  });
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
      {defaultLabel !== undefined && (
        <Pressable
          onPress={() => onChange(null)}
          accessibilityRole="button"
          accessibilityState={{ selected: value === null }}
          accessibilityLabel={`${label} : ${defaultLabel}`}
          style={chip(value === null)}
        >
          <Text style={{ color: value === null ? '#ffffff' : theme.textMuted, fontSize: 11 }}>{defaultLabel}</Text>
        </Pressable>
      )}
      {NODE_SHAPES.map((shape) => {
        const active = value === shape;
        return (
          <Pressable
            key={shape}
            onPress={() => onChange(shape)}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${label} : ${SHAPE_LABELS[shape]}`}
            style={chip(active)}
          >
            <Text style={{ color: active ? '#ffffff' : theme.text, fontSize: 13 }}>{SHAPE_GLYPHS[shape]}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
