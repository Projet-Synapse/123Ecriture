import { useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { Theme } from '../../../theme';

// ✒️ 123ECRITURE — components/editors/graph/GraphPanelSection.tsx — section repliable du panneau du graphe
//////////////////////////////////////////////////////////////////////////////
//
// Panneau de la vue graphique plus lisible pour qui découvre l'appli
// (30/12/2026) : chaque groupe de réglages devient une section repliable,
// avec une icône, un titre clair, un résumé de ce qui est actif et une
// courte aide. L'état ouvert/fermé est LOCAL (jamais enregistré) : les
// vues et préférences existantes ne changent pas.
//
//////////////////////////////////////////////////////////////////////////////

export function GraphPanelSection({
  icon,
  title,
  hint,
  summary,
  defaultOpen = false,
  theme,
  children,
}: {
  icon: string;
  title: string;
  // Courte aide affichée sous le titre quand la section est ouverte.
  hint?: string;
  // Ce qui est actif dans la section, visible même repliée (ex. « 2 actifs »).
  summary?: string;
  defaultOpen?: boolean;
  theme: Theme;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: open ? theme.accent + '66' : theme.border,
        borderRadius: 10,
        backgroundColor: theme.surface ?? 'transparent',
        overflow: 'hidden',
      }}
    >
      <Pressable
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${title}${summary ? ', ' + summary : ''}`}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, paddingHorizontal: 10 }}
      >
        <Text style={{ fontSize: 15 }}>{icon}</Text>
        <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600', flex: 1 }}>{title}</Text>
        {summary ? (
          <View style={{ borderRadius: 10, paddingHorizontal: 7, paddingVertical: 1, backgroundColor: theme.accent }}>
            <Text style={{ color: '#ffffff', fontSize: 11 }}>{summary}</Text>
          </View>
        ) : null}
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>{open ? '▾' : '▸'}</Text>
      </Pressable>
      {open && (
        <View style={{ paddingHorizontal: 10, paddingBottom: 12, gap: 10 }}>
          {hint ? <Text style={{ color: theme.textMuted, fontSize: 11 }}>{hint}</Text> : null}
          {children}
        </View>
      )}
    </View>
  );
}
