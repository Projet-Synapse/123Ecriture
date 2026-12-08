import { Pressable, Text, View } from 'react-native';

import type { Theme } from '../../../theme';

// ✒️ 123ECRITURE — components/editors/graph/ChoiceChips.tsx — choix unique parmi des pastilles
//////////////////////////////////////////////////////////////////////////////
//
// Rangée de pastilles à choix unique (réglages du graphe : fonction de
// taille des nœuds, des liens…).
//
//////////////////////////////////////////////////////////////////////////////

export function ChoiceChips<T extends string>({
  options,
  labels,
  value,
  onChange,
  theme,
  label,
}: {
  options: readonly T[];
  labels: Record<T, string>;
  value: T;
  onChange: (value: T) => void;
  theme: Theme;
  // Début des libellés d'accessibilité.
  label: string;
}) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
      {options.map((option) => {
        const active = option === value;
        return (
          <Pressable
            key={option}
            onPress={() => onChange(option)}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${label} : ${labels[option]}`}
            style={{
              borderRadius: 12,
              borderWidth: 1,
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderColor: active ? theme.accent : theme.border,
              backgroundColor: active ? theme.accent : 'transparent',
            }}
          >
            <Text style={{ color: active ? '#ffffff' : theme.text, fontSize: 12 }}>{labels[option]}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
