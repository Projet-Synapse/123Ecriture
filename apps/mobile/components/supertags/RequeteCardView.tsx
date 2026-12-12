import { useEffect, useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useVaultLinkIndex } from '../../lib/linkIndex';
import { parseRequete, runRequete, setRequeteSource } from '../../lib/supertags/requete';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/supertags/RequeteCardView.tsx — bloc « 123-requete » dans l'Aperçu
//////////////////////////////////////////////////////////////////////////////
//
// Tableau calculé EN DIRECT depuis l'index des liens (lib/supertags/requete),
// recalculé quand l'index change (pas à la frappe). Branche aussi l'index
// comme source du rendu Markdown « 123-rendu » (setRequeteSource).
//
//////////////////////////////////////////////////////////////////////////////

export function RequeteCardView({ content, theme, onOpenWikilink }: { content: string; theme: Theme; onOpenWikilink?: (target: string) => void }) {
  const index = useVaultLinkIndex();
  const r = useMemo(() => parseRequete(content), [content]);
  const res = useMemo(() => runRequete(r, index.entries), [r, index.entries]);
  useEffect(() => setRequeteSource(() => index.entries), [index.entries]);
  return (
    <View testID="requete-carte" style={[styles.card, { borderColor: theme.border }]}>
      <Text style={[styles.title, { color: theme.text }]}>🔎 Requête <Text style={{ color: theme.textMuted, fontWeight: '400' }}>{r.requete}</Text></Text>
      {res.error ? (
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>{res.error}</Text>
      ) : res.rows.length === 0 ? (
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>Aucune note ne correspond.</Text>
      ) : (
        <View>
          <View style={[styles.row, { borderColor: theme.border }]}>
            {['Note', ...res.columns].map((c) => (
              <Text key={c} style={[styles.cell, styles.head, { color: theme.textMuted }]}>{c}</Text>
            ))}
          </View>
          {res.rows.map((row) => (
            <View key={row.relPath} style={[styles.row, { borderColor: theme.border }]}>
              <Pressable style={styles.cell} disabled={!onOpenWikilink} onPress={() => onOpenWikilink?.(row.relPath.replace(/\.(md|mdx|markdown)$/i, ''))} accessibilityRole="link">
                <Text style={{ color: theme.accent, fontSize: 12 }}>{row.title}</Text>
              </Pressable>
              {row.cells.map((c, i) => (
                <Text key={i} style={[styles.cell, { color: theme.text }]}>{c}</Text>
              ))}
            </View>
          ))}
          {res.total > res.rows.length && <Text style={{ color: theme.textMuted, fontSize: 11 }}>{res.rows.length} sur {res.total} notes</Text>}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 8, padding: 8, gap: 6, marginVertical: 6 },
  title: { fontSize: 13, fontWeight: '700' },
  row: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 3 },
  cell: { flex: 1, fontSize: 12, paddingRight: 6 },
  head: { fontWeight: '700' },
});
