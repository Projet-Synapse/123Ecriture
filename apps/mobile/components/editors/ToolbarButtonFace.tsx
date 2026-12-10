import { Pressable, StyleSheet, Text, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

import { TOOLBAR_TOUCH_TARGET } from '../../lib/editor/toolbarItems';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/editors/ToolbarButtonFace.tsx — l'apparence d'un bouton de la barre d'outils
//////////////////////////////////////////////////////////////////////////////
//
// SOURCE UNIQUE de l'apparence d'un bouton de barre : EditorToolbar.tsx
// (la vraie barre de l'éditeur) ET Paramètres → Éditeur (aperçu fidèle,
// settings/ToolbarGroupsEditor.tsx) rendent leurs boutons avec ce composant,
// avec les mêmes styles — jamais deux copies qui dériveraient.
//
// Invariants du fichier :
//   • Ce composant ne décide d'aucune action : il affiche (libellé, ▾/▴ pour
//     un groupe dépliant, état « ouvert ») et relaie onPress/onLongPress.
//   • `compact` = cible tactile (mobile) ; sinon rendu bureau.
//
//////////////////////////////////////////////////////////////////////////////

type Props = {
  label: string;
  theme: Theme;
  compact?: boolean;
  // Groupe dépliant : ajoute le chevron ▾ (ou ▴ s'il est ouvert).
  caret?: 'closed' | 'open';
  // Groupe dépliant actuellement ouvert : teinte d'accent.
  active?: boolean;
  // Fond propre (menu flottant opaque).
  backgroundColor?: string;
  style?: StyleProp<ViewStyle>;
  onPress?: PressableProps['onPress'];
  onLongPress?: PressableProps['onLongPress'];
  onPressOut?: PressableProps['onPressOut'];
  delayLongPress?: number;
  accessibilityLabel?: string;
  accessibilityState?: PressableProps['accessibilityState'];
  pressedTint?: boolean;
};

export const ToolbarButtonFace = (props: Props) => {
  const { label, theme, compact = false, caret, active = false, backgroundColor, style, pressedTint = false } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={props.accessibilityState ?? (caret ? { expanded: caret === 'open' } : undefined)}
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      onPressOut={props.onPressOut}
      delayLongPress={props.delayLongPress}
      style={({ pressed }) => [
        styles.toolbarButton,
        compact && styles.compactButton,
        { backgroundColor: backgroundColor ?? theme.surface },
        pressedTint && pressed && { backgroundColor: `${theme.accent}22` },
        active && { backgroundColor: `${theme.accent}22` },
        style,
      ]}
    >
      <Text
        numberOfLines={1}
        style={[
          styles.toolbarButtonText,
          compact && styles.compactButtonText,
          { color: active ? theme.accent : theme.text },
        ]}
      >
        {label}
        {caret ? (caret === 'open' ? ' ▴' : ' ▾') : ''}
      </Text>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  toolbarButton: {
    minWidth: 32,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 6,
    alignItems: 'center',
  },
  toolbarButtonText: {
    fontSize: 13,
    fontWeight: '600',
  },
  compactButton: {
    minWidth: TOOLBAR_TOUCH_TARGET,
    minHeight: TOOLBAR_TOUCH_TARGET,
    justifyContent: 'center',
    paddingVertical: 0,
  },
  compactButtonText: {
    fontSize: 15,
  },
});
