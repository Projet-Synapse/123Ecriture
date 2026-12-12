import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { MentionExcerpt } from '../../lib/mentions/mentionScan';
import type { NoteMentions } from '../../lib/mentions/mentionFinder';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/mentions/MentionsList.tsx — liste des mentions non liées, avec « Lier »
//////////////////////////////////////////////////////////////////////////////
//
// Liste partagée par la fiche d'une occurrence (OccurrenceMentions.tsx) et
// la section « Mentions » d'une note (NoteMentionsPanel.tsx) : une ligne par
// note (nombre de mentions), des extraits avec le mot en évidence, et les
// actions « Lier » (une mention), « Lier tout » (une note) et « Tout lier »
// (toutes les notes, APRÈS confirmation).
//
// Invariants du fichier :
//   • Présentationnel : AUCUNE écriture ici. Les actions appellent les
//     fonctions du parent (`onLink*`), qui renvoient le message à afficher.
//   • « Tout lier » demande toujours une confirmation explicite qui rappelle
//     le nombre de mentions et de notes (le geste est large) ; une seule
//     action à la fois (`busy`), pas de double appui.
//   • Chaque extrait montre ce qui sera écrit (`→ {{Nom}}`), pour qu'on sache
//     ce que « Lier » fait avant de l'appuyer.
//   • Rendu limité (25 notes, 3 extraits par note, « Afficher plus ») : une
//     longue liste ne ralentit pas l'interface.
//
//////////////////////////////////////////////////////////////////////////////

const PAGE = 25;
const EXCERPTS_SHOWN = 3;

type Props = {
  theme: Theme;
  rows: NoteMentions[];
  total: number;
  // Ce qui est écrit à la place du texte (aperçu sous chaque extrait).
  previewReplacement: (text: string) => string;
  // Nom de la cible dans les libellés (« {{Elfe}} », « [[Château]] »).
  targetLabel: string;
  onOpenNote: (relPath: string) => void;
  onLinkOne: (relPath: string, excerpt: MentionExcerpt) => Promise<string>;
  onLinkNote: (relPath: string) => Promise<string>;
  onLinkAll: () => Promise<string>;
};

export function MentionsList({ theme, rows, total, previewReplacement, targetLabel, onOpenNote, onLinkOne, onLinkNote, onLinkAll }: Props) {
  const [shown, setShown] = useState(PAGE);
  const [confirmAll, setConfirmAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const run = async (action: () => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    setConfirmAll(false);
    try {
      setMessage(await action());
    } catch (error) {
      console.error('[mentions] échec :', error);
      setMessage(`⚠️ ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.list}>
      {message && <Text style={[styles.message, { color: theme.textMuted }]}>{message}</Text>}
      {rows.length > 0 && (
        <View style={styles.allRow}>
          {confirmAll ? (
            <View style={styles.confirmBox}>
              <Text style={{ color: theme.danger, fontSize: 12 }}>
                ⚠️ Remplacer {total} mention{total > 1 ? 's' : ''} par {targetLabel} dans {rows.length} note{rows.length > 1 ? 's' : ''} ? Les fichiers seront modifiés.
              </Text>
              <View style={styles.actions}>
                <Pressable onPress={() => void run(onLinkAll)} disabled={busy} accessibilityRole="button" style={[styles.button, { borderColor: theme.danger }]}>
                  <Text style={{ color: theme.danger, fontSize: 12, fontWeight: '700' }}>Confirmer</Text>
                </Pressable>
                <Pressable onPress={() => setConfirmAll(false)} accessibilityRole="button" style={[styles.button, { borderColor: theme.border }]}>
                  <Text style={{ color: theme.textMuted, fontSize: 12 }}>Annuler</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <Pressable onPress={() => setConfirmAll(true)} disabled={busy} accessibilityRole="button" style={[styles.button, { borderColor: theme.accent, opacity: busy ? 0.5 : 1 }]}>
              <Text style={{ color: theme.accent, fontSize: 12, fontWeight: '700' }}>
                Tout lier ({total} dans {rows.length} note{rows.length > 1 ? 's' : ''})
              </Text>
            </Pressable>
          )}
        </View>
      )}
      {rows.slice(0, shown).map((row) => (
        <View key={row.relPath} style={[styles.note, { borderColor: theme.border }]}>
          <View style={styles.noteHead}>
            <Pressable onPress={() => onOpenNote(row.relPath)} style={{ flex: 1 }} accessibilityRole="link" accessibilityLabel={`Ouvrir ${row.relPath}`}>
              <Text style={{ color: theme.accent, fontSize: 12, fontWeight: '600' }} numberOfLines={1}>
                📝 {row.relPath.replace(/\.mdx?$/i, '')}
              </Text>
            </Pressable>
            <Text style={{ color: theme.textMuted, fontSize: 11 }}>{row.count}</Text>
            {row.count > 1 && (
              <Pressable onPress={() => void run(() => onLinkNote(row.relPath))} disabled={busy} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Lier les ${row.count} mentions de ${row.relPath}`}>
                <Text style={{ color: theme.accent, fontSize: 11 }}>Lier ces {row.count}</Text>
              </Pressable>
            )}
          </View>
          {row.excerpts.slice(0, EXCERPTS_SHOWN).map((excerpt) => (
            <View key={`${excerpt.start}`} style={styles.excerptRow}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontSize: 12, lineHeight: 17 }} numberOfLines={3}>
                  {excerpt.before}
                  <Text style={{ fontWeight: '700', color: theme.accent }}>{excerpt.match}</Text>
                  {excerpt.after}
                </Text>
                <Text style={{ color: theme.textMuted, fontSize: 10 }} numberOfLines={1}>
                  → {previewReplacement(excerpt.match)}
                </Text>
              </View>
              <Pressable
                onPress={() => void run(() => onLinkOne(row.relPath, excerpt))}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={`Lier « ${excerpt.match} » dans ${row.relPath}`}
                style={[styles.button, { borderColor: theme.accent, opacity: busy ? 0.5 : 1 }]}
              >
                <Text style={{ color: theme.accent, fontSize: 12 }}>Lier</Text>
              </Pressable>
            </View>
          ))}
          {row.count > Math.min(row.excerpts.length, EXCERPTS_SHOWN) && (
            <Text style={{ color: theme.textMuted, fontSize: 11 }}>… et {row.count - Math.min(row.excerpts.length, EXCERPTS_SHOWN)} autre{row.count - Math.min(row.excerpts.length, EXCERPTS_SHOWN) > 1 ? 's' : ''} dans cette note</Text>
          )}
        </View>
      ))}
      {rows.length > shown && (
        <Pressable onPress={() => setShown((n) => n + PAGE)} accessibilityRole="button" style={styles.more}>
          <Text style={{ color: theme.accent, fontSize: 12 }}>Afficher plus ({rows.length - shown} notes)</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 8 },
  message: { fontSize: 12 },
  allRow: { flexDirection: 'row' },
  confirmBox: { gap: 6, flex: 1 },
  actions: { flexDirection: 'row', gap: 8 },
  button: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  note: { borderTopWidth: 1, paddingTop: 6, gap: 4 },
  noteHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  excerptRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  more: { paddingVertical: 4 },
});
