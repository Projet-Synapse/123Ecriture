import { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, Text, TextInput, View } from 'react-native';

import {
  SHORTCUTS,
  chordFromEvent,
  chordOf,
  findConflicts,
  formatChord,
  normalizeOverrides,
  reservedWarning,
} from '../../lib/shortcuts/shortcutRegistry';
import { usePreferences } from '../../preferences/PreferencesContext';
import { settingsStyles as s } from './settingsStyles';

export function ShortcutsSection() {
  const { theme, preferences, setShortcutOverrides } = usePreferences();
  const overrides = normalizeOverrides(preferences.shortcutOverrides);
  const [query, setQuery] = useState('');
  const [capturing, setCapturing] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform ?? '');


  useEffect(() => {
    if (!capturing || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setCapturing(null);
        setMessage(null);
        return;
      }
      const chord = chordFromEvent(event);
      if (!chord) return;
      const conflicts = findConflicts(capturing, chord, overrides);
      if (conflicts.length > 0) {
        setMessage('Conflit avec : ' + conflicts.map((item) => item.label).join(', ') + '.');
        return;
      }
      const warning = reservedWarning(chord, capturing);
      const next = { ...overrides, [capturing]: chord };
      const def = SHORTCUTS.find((item) => item.id === capturing);
      if (def && chord === def.defaultChord) delete next[capturing];
      void setShortcutOverrides(next);
      setCapturing(null);
      setMessage(warning);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capturing, overrides, setShortcutOverrides]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return SHORTCUTS.filter((item) => {
      if (!q) return true;
      const chord = formatChord(chordOf(item.id, overrides), mac).toLowerCase();
      return item.label.toLowerCase().includes(q) || item.group.toLowerCase().includes(q) || chord.includes(q);
    });
  }, [query, overrides, mac]);

  return (
    <View style={[s.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <Text style={[s.cardTitle, { color: theme.text }]}>⌨️ Raccourcis</Text>
      <Text style={[s.cardValue, { color: theme.textMuted }]}>
        Cliquez sur une combinaison, puis appuyez sur les nouvelles touches. Échap annule. Les réglages suivent le coffre, comme les autres préférences.
      </Text>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Rechercher un raccourci"
        placeholderTextColor={theme.textMuted}
        style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, color: theme.text, marginVertical: 8 }}
      />
      <Pressable onPress={() => { void setShortcutOverrides({}); setMessage('Tous les raccourcis sont revenus aux valeurs par défaut.'); }} style={[s.button, { backgroundColor: theme.accent, alignSelf: 'flex-start' }]}>
        <Text style={s.buttonText}>Tout réinitialiser</Text>
      </Pressable>
      {message ? <Text style={{ color: theme.text, marginTop: 8 }}>{message}</Text> : null}
      {rows.map((item) => {
        const chord = chordOf(item.id, overrides);
        const custom = Boolean(overrides[item.id]);
        return (
          <View key={item.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: theme.border }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: theme.text }}>{item.label}</Text>
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>{item.group}</Text>
            </View>
            <Pressable
              onPress={() => { setCapturing(item.id); setMessage('Appuyez sur la nouvelle combinaison.'); }}
              style={{ borderWidth: 1, borderColor: capturing === item.id ? theme.accent : theme.border, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 }}
            >
              <Text style={{ color: theme.text }}>{capturing === item.id ? '…' : formatChord(chord, mac)}</Text>
            </Pressable>
            {custom ? (
              <Pressable onPress={() => { const next = { ...overrides }; delete next[item.id]; void setShortcutOverrides(next); }}>
                <Text style={{ color: theme.accent }}>Réinitialiser</Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
