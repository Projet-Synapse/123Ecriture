import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { loadReleaseNotes, type ReleaseNoteEntry } from '../../lib/changelog/releaseNotes';
import { usePreferences } from '../../preferences/PreferencesContext';
import { settingsStyles as s } from './settingsStyles';

export function ReleaseNotesCard() {
  const { theme } = usePreferences();
  const [entries, setEntries] = useState<ReleaseNoteEntry[]>([]);
  const [source, setSource] = useState<'github' | 'bundled'>('bundled');
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadReleaseNotes().then((result) => {
      if (cancelled) return;
      setEntries(result.entries);
      setSource(result.source);
      setOpen(result.entries[0]?.version ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <View style={[s.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <Text style={[s.cardTitle, { color: theme.text }]}>Nouveautés</Text>
      <Text style={[s.cardValue, { color: theme.textMuted }]}>
        {source === 'github' ? 'Notes lues depuis les releases GitHub.' : 'Notes embarquées, disponibles hors ligne.'}
      </Text>
      {entries.map((entry) => (
        <View key={entry.version} style={{ marginTop: 8 }}>
          <Pressable onPress={() => setOpen((current) => (current === entry.version ? null : entry.version))}>
            <Text style={{ color: theme.text, fontWeight: '600' }}>
              {open === entry.version ? '▾' : '▸'} Version {entry.version}{entry.date ? ' — ' + entry.date : ''}
            </Text>
          </Pressable>
          {open === entry.version
            ? entry.sections.map((section) => (
                <View key={section.heading} style={{ marginTop: 4, marginLeft: 8 }}>
                  <Text style={{ color: theme.text }}>{section.heading}</Text>
                  {section.items.map((item) => (
                    <Text key={item} style={[s.cardValue, { color: theme.textMuted }]}>• {item}</Text>
                  ))}
                </View>
              ))
            : null}
        </View>
      ))}
    </View>
  );
}
