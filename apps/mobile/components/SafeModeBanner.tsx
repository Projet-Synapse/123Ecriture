// ✒️ 123ECRITURE — components/SafeModeBanner.tsx — bandeau du démarrage de secours Android
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useSafeMode } from '../lib/startup/SafeModeContext';
import { useVaults } from '../lib/sync/VaultsContext';
import { usePreferences } from '../preferences/PreferencesContext';
import type { Theme } from '../theme';

type Props = {
  theme: Theme;
  onOpenSettings: () => void;
};

export function SafeModeBanner({ theme, onOpenSettings }: Props) {
  const { safeMode, reason, exitSafeMode } = useSafeMode();
  const { vaults, lastKnownVaultId, switchVault } = useVaults();
  const { preferences, setAutoSyncEnabled } = usePreferences();

  if (!safeMode) return null;

  const rememberedVault =
    (lastKnownVaultId ? vaults.find((v) => v.id === lastKnownVaultId) : null) ?? vaults[0] ?? null;

  const handleReopenVault = () => {
    exitSafeMode();
    if (rememberedVault) {
      void switchVault(rememberedVault.id);
    }
  };

  return (
    <View
      style={[
        styles.banner,
        {
          backgroundColor: theme.surface,
          borderBottomColor: theme.border,
        },
      ]}
      accessibilityRole="alert"
    >
      <Text style={[styles.title, { color: theme.text }]}>
        Démarrage en mode sûr
      </Text>
      <Text style={[styles.body, { color: theme.textMuted }]}>
        {reason ? `L'application s'est arrêtée au lancement précédent (${reason}). ` : ''}
        Le coffre, la synchro automatique et l’indexation ont été mis en pause sans toucher à tes données.
      </Text>
      <View style={styles.actions}>
        <Pressable
          onPress={onOpenSettings}
          style={[styles.btn, { backgroundColor: theme.accent }]}
          accessibilityRole="button"
        >
          <Text style={styles.btnPrimaryText}>Ouvrir les Paramètres</Text>
        </Pressable>
        {rememberedVault ? (
          <Pressable
            onPress={handleReopenVault}
            style={[styles.btn, { borderColor: theme.border, borderWidth: 1 }]}
            accessibilityRole="button"
          >
            <Text style={[styles.btnText, { color: theme.text }]}>
              Rouvrir {rememberedVault.name}
            </Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => {
            void setAutoSyncEnabled(false);
          }}
          disabled={!preferences.autoSyncEnabled}
          style={[
            styles.btn,
            {
              borderColor: theme.border,
              borderWidth: 1,
              opacity: preferences.autoSyncEnabled ? 1 : 0.6,
            },
          ]}
          accessibilityRole="button"
        >
          <Text style={[styles.btnText, { color: theme.text }]}>
            {preferences.autoSyncEnabled ? 'Couper la synchro auto' : 'Synchro auto coupée'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    gap: 6,
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
  },
  body: {
    fontSize: 13,
    lineHeight: 18,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  btn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  btnPrimaryText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  btnText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
