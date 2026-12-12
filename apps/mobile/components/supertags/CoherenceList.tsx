import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useVaultLinkIndex } from '../../lib/linkIndex';
import { noteIssues, tagsByNoteKey, vaultIssues } from '../../lib/supertags/coherence';
import type { Supertag } from '../../lib/supertags/supertags';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/supertags/CoherenceList.tsx — cohérence du monde (liste + signalement discret)
//////////////////////////////////////////////////////////////////////////////
//
// CoherenceList : section Supertags, « ⚠️ Cohérence (n) » repliable, une
// ligne par note avec ses problèmes, clic = ouvrir la note.
// CoherenceHints : panneau Propriétés de la note ouverte, petites lignes
// discrètes. Les deux lisent l'index (lib/supertags/coherence) ; recalcul
// seulement quand l'index, les supertags ou les valeurs de la note changent.
//
//////////////////////////////////////////////////////////////////////////////

export function CoherenceList({ theme, supertags, onOpenNote }: { theme: Theme; supertags: readonly Supertag[]; onOpenNote?: (relPath: string) => void }) {
  const index = useVaultLinkIndex();
  const [open, setOpen] = useState(false);
  const list = useMemo(() => vaultIssues(supertags, index.entries), [supertags, index.entries]);
  if (list.length === 0) return null;
  const total = list.reduce((n, x) => n + x.issues.length, 0);
  return (
    <View style={[styles.box, { borderColor: theme.border }]}>
      <Pressable onPress={() => setOpen((v) => !v)} accessibilityRole="button">
        <Text style={[styles.title, { color: theme.text }]}>{open ? '▾' : '▸'} ⚠️ Cohérence : {total} point(s) dans {list.length} note(s)</Text>
      </Pressable>
      {open &&
        list.map(({ relPath, issues }) => (
          <Pressable key={relPath} onPress={() => onOpenNote?.(relPath)} accessibilityRole="link" style={styles.item}>
            <Text style={{ color: theme.accent, fontSize: 12 }}>📝 {relPath.replace(/\.(md|mdx)$/i, '')}</Text>
            {issues.map((i, k) => (
              <Text key={k} style={[styles.muted, { color: theme.textMuted }]}>· {i.message}</Text>
            ))}
          </Pressable>
        ))}
    </View>
  );
}

export function CoherenceHints({ theme, supertags, tags, data, relPath = '' }: { theme: Theme; supertags: readonly Supertag[]; tags: readonly string[]; data: Record<string, unknown>; relPath?: string }) {
  const index = useVaultLinkIndex();
  const targets = useMemo(() => tagsByNoteKey(index.entries), [index.entries]);
  const issues = useMemo(() => noteIssues(supertags, { tags, data }, targets, relPath), [supertags, tags, data, targets, relPath]);
  if (issues.length === 0) return null;
  return (
    <View style={styles.hints}>
      {issues.map((i, k) => (
        <Text key={k} style={[styles.muted, { color: theme.textMuted }]}>⚠️ {i.message}</Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: 8, padding: 8, gap: 4, marginVertical: 6 },
  title: { fontSize: 13, fontWeight: '700' },
  item: { paddingVertical: 3, gap: 1 },
  muted: { fontSize: 11 },
  hints: { gap: 1, marginBottom: 6 },
});
