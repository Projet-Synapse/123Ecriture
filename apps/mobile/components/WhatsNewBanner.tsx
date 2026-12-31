import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { bundledReleaseNotes, normalizeVersion } from '../lib/changelog/releaseNotes';
import { installedAppVersion } from '../lib/updaterAndroid';
import { usePreferences } from '../preferences/PreferencesContext';

const KEY = '123ecriture-last-seen-version';

export function WhatsNewBanner() {
  const { theme } = usePreferences();
  const version = installedAppVersion();
  const [visible, setVisible] = useState(() => {
    if (!version || typeof localStorage === 'undefined') return false;
    const seen = localStorage.getItem(KEY);
    if (!seen) {
      localStorage.setItem(KEY, version);
      return false;
    }
    return normalizeVersion(seen) !== normalizeVersion(version);
  });

  if (!visible || !version) return null;
  const entry = bundledReleaseNotes().find((item) => item.version === normalizeVersion(version));
  const items = entry ? entry.sections.flatMap((section) => section.items).slice(0, 4) : [];
  return (
    <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <Text style={{ color: theme.text, fontWeight: '700' }}>Nouveautés de la version {version}</Text>
      {items.map((item) => (
        <Text key={item} style={{ color: theme.textMuted }}>• {item}</Text>
      ))}
      <Pressable
        onPress={() => {
          localStorage.setItem(KEY, version);
          setVisible(false);
        }}
      >
        <Text style={{ color: theme.accent, fontWeight: '600' }}>Fermer</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 72,
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 4,
    zIndex: 40,
  },
});
