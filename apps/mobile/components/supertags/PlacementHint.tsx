import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { suggestedFolder } from '../../lib/supertags/placement';
import type { Supertag } from '../../lib/supertags/supertags';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/supertags/PlacementHint.tsx — rangement suggéré (Propriétés)
//////////////////////////////////////////////////////////////////////////////
//
// « 📁 Ranger dans Monde/Personnages ? [Déplacer] [Plus tard] ». Rien ne
// bouge sans clic ; « Plus tard » masque la suggestion pour cette note
// jusqu'au prochain lancement. Le déplacement est celui de l'explorateur
// (liens mis à jour comme pour un renommage), fourni par l'écran.
//
//////////////////////////////////////////////////////////////////////////////

export function PlacementHint({ theme, supertags, tags, relPath, onMove }: { theme: Theme; supertags: readonly Supertag[]; tags: readonly string[]; relPath: string; onMove?: (folder: string) => Promise<void> }) {
  const s = useMemo(() => suggestedFolder(supertags, tags, relPath), [supertags, tags, relPath]);
  const [later, setLater] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!s || !onMove || later === relPath + '→' + s.folder) return null;
  return (
    <View style={[styles.box, { borderColor: theme.border }]}>
      <Text style={[styles.text, { color: theme.textMuted }]}>📁 Ranger dans « {s.folder} » (dossier conseillé de #{s.tagName}) ?</Text>
      <View style={styles.row}>
        <Pressable
          disabled={busy}
          accessibilityRole="button"
          onPress={() => {
            setBusy(true);
            void onMove(s.folder)
              .catch((e: unknown) => console.error('[supertags] rangement impossible :', e))
              .finally(() => setBusy(false));
          }}
        >
          <Text style={{ color: theme.accent, fontSize: 12 }}>{busy ? 'Déplacement…' : 'Déplacer'}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => setLater(relPath + '→' + s.folder)}>
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>Plus tard</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderStyle: 'dashed', borderRadius: 8, padding: 6, gap: 4, marginBottom: 6 },
  text: { fontSize: 11 },
  row: { flexDirection: 'row', gap: 14 },
});
