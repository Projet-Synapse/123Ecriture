import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useVaultLinkIndex } from '../../lib/linkIndex';
import { createLinkResolver, inverseFieldsByTag, inverseRelations } from '../../lib/supertags/relations';
import type { Supertag } from '../../lib/supertags/supertags';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/supertags/InverseRelations.tsx — relations inverses dans Propriétés
//////////////////////////////////////////////////////////////////////////////
//
// Liste calculée des notes qui pointent vers la note ouverte par un champ
// lien à relation inverse (lib/supertags/relations). Lit l'INDEX DES LIENS :
// recalcul seulement quand l'index ou les supertags changent, jamais à la
// frappe. Rien n'est écrit dans les fichiers.
//
//////////////////////////////////////////////////////////////////////////////

export function InverseRelations({ theme, supertags, relPath, onOpenNote }: { theme: Theme; supertags: readonly Supertag[]; relPath: string; onOpenNote?: (relPath: string) => void }) {
  const index = useVaultLinkIndex();
  const byTag = useMemo(() => inverseFieldsByTag(supertags), [supertags]);
  const resolver = useMemo(() => createLinkResolver(index.entries.keys()), [index.entries]);
  const groups = useMemo(() => (relPath ? inverseRelations(supertags, index.entries, relPath, byTag, resolver) : []), [supertags, index.entries, relPath, byTag, resolver]);
  if (groups.length === 0) return null;
  return (
    <View style={styles.wrap}>
      {groups.map((g) => (
        <View key={g.name} style={[styles.group, { borderColor: theme.border }]}>
          <Text style={[styles.title, { color: theme.text }]}>↩ {g.name} <Text style={{ color: theme.textMuted, fontWeight: '400' }}>({g.notes.length}, via « {g.field.name} » de #{g.tagName})</Text></Text>
          {g.notes.map((n) => (
            <Pressable key={n.relPath} disabled={!onOpenNote} onPress={() => onOpenNote?.(n.relPath)} accessibilityRole="link" style={styles.row}>
              <Text style={{ color: onOpenNote ? theme.accent : theme.text, fontSize: 12 }} numberOfLines={1}>📝 {n.title}</Text>
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6, marginBottom: 8 },
  group: { borderLeftWidth: 3, paddingLeft: 8, gap: 2 },
  title: { fontSize: 12, fontWeight: '700' },
  row: { paddingVertical: 3 },
});
