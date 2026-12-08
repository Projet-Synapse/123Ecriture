import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { NODE_MENU_WIDTH } from '../../../lib/graph/graphHit';
import type { Theme } from '../../../theme';

// ✒️ 123ECRITURE — components/editors/graph/GraphNodeMenu.tsx — menu contextuel d'un nœud
//////////////////////////////////////////////////////////////////////////////
//
// Petite fenêtre posée sur le graphe, près du nœud visé (clic droit sur PC,
// appui long sur mobile). Le contenu (actions) est fourni par GraphView.
// Position bornée au cadre du graphe : jamais coupée sur un bord.
//
// Invariants du fichier :
//   • Un appui ailleurs dans le graphe la ferme (voir onResponderGrant de
//     GraphView) ; « ✕ » la ferme aussi.
//   • Les appuis dans le menu ne déplacent pas le graphe : le menu capte ses
//     propres gestes (onStartShouldSetResponder).
//
//////////////////////////////////////////////////////////////////////////////

export function GraphNodeMenu({
  theme,
  title,
  position,
  onClose,
  children,
}: {
  theme: Theme;
  title: string;
  position: { left: number; top: number };
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <View
      accessibilityLabel={`Menu du nœud ${title}`}
      onStartShouldSetResponder={() => true}
      style={{
        position: 'absolute',
        left: position.left,
        top: position.top,
        width: NODE_MENU_WIDTH,
        padding: 10,
        gap: 8,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.border,
        backgroundColor: theme.background,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text numberOfLines={1} style={{ color: theme.text, fontWeight: '600', fontSize: 13, flex: 1 }}>
          {title}
        </Text>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Fermer le menu" hitSlop={8}>
          <Text style={{ color: theme.textMuted, fontSize: 14 }}>✕</Text>
        </Pressable>
      </View>
      {children}
    </View>
  );
}
