import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { Theme } from '../../theme';
import type { ConflictResolution } from '../../lib/sync/conflictResolution';
import { settingsStyles as s } from './settingsStyles';

// ✒️ 123ECRITURE — components/settings/ConflictResolutionPicker.tsx
//////////////////////////////////////////////////////////////////////////////
//
// Ligne « Résolution des conflits » des paramètres de synchronisation
// (style Obsidian Sync) : libellé + texte d'aide à gauche, liste déroulante
// à droite. Desktop et mobile partagent ce composant.
//
//////////////////////////////////////////////////////////////////////////////

type Props = {
  theme: Theme;
  value: ConflictResolution;
  options: { value: ConflictResolution; label: string }[];
  onChange: (value: ConflictResolution) => void;
};

export const CONFLICT_RESOLUTION_TITLE = 'Résolution des conflits';
export const CONFLICT_RESOLUTION_HELP =
  "Choisissez comment les conflits sont résolus lorsqu'une note est modifiée indépendamment sur plusieurs appareils.";

export function ConflictResolutionPicker({ theme, value, options, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value)?.label ?? options[0]?.label ?? '';
  return (
    <View style={{ gap: 6, paddingVertical: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <View style={{ flex: 1, minWidth: 200, gap: 2 }}>
          <Text style={[s.cardValue, { color: theme.text }]}>{CONFLICT_RESOLUTION_TITLE}</Text>
          <Text style={[s.hint, { color: theme.textMuted }]}>{CONFLICT_RESOLUTION_HELP}</Text>
        </View>
        <Pressable
          onPress={() => setOpen((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel={`${CONFLICT_RESOLUTION_TITLE} : ${current}`}
          style={[s.input, { borderColor: theme.border, flex: 0, flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 200 }]}
        >
          <Text style={{ color: theme.text, flex: 1, fontSize: 13 }}>{current}</Text>
          <Text style={{ color: theme.textMuted }}>▾</Text>
        </Pressable>
      </View>
      {open && (
        <View style={{ alignSelf: 'flex-end', minWidth: 200, borderWidth: 1, borderRadius: 8, borderColor: theme.border, backgroundColor: theme.surface }}>
          {options.map((o) => {
            const selected = o.value === value;
            return (
              <Pressable
                key={o.value}
                onPress={() => {
                  onChange(o.value);
                  setOpen(false);
                }}
                accessibilityRole="menuitem"
                style={{ paddingVertical: 8, paddingHorizontal: 10, flexDirection: 'row', gap: 8 }}
              >
                <Text style={{ color: theme.accent, width: 14 }}>{selected ? '✓' : ''}</Text>
                <Text style={{ color: theme.text, fontSize: 13 }}>{o.label}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}
