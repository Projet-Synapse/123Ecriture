import { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useMentions } from '../../lib/mentions';
import { linkInNotes, outcomeMessage, type RewriteNote } from '../../lib/mentions/applyLinks';
import { compileMentionMatcher, occurrenceReplacement, type Mention, type MentionExcerpt } from '../../lib/mentions/mentionScan';
import { occurrenceQuery } from '../../lib/mentions/mentionTargets';
import type { OccurrenceRecord } from '../../lib/occurrences/occurrenceModel';
import type { Theme } from '../../theme';
import { MentionsList } from './MentionsList';

// ✒️ 123ECRITURE — components/mentions/OccurrenceMentions.tsx — « Mentions » dans la fiche d'une occurrence
//////////////////////////////////////////////////////////////////////////////
//
// Section de la fiche d'une occurrence (OccurrencesPanel.tsx, onglet 🔤) :
//   • « Non liées » : les notes où un de ses mots-clés est écrit en texte
//     brut (hors {{…}}, [[…]], code, frontmatter), avec extraits et boutons
//     « Lier » / « Tout lier » (→ {{mot}}) ;
//   • « Déjà liées » : les notes qui contiennent {{nom}} — ce qui remplace
//     l'ancienne liste, limitée à la seule syntaxe {{nom}} exacte.
//
// Invariants du fichier :
//   • Monté UNIQUEMENT quand la fiche est ouverte (aucun calcul sinon).
//   • Ne modifie un fichier que par une action explicite de la liste
//     (via `rewriteNote`, fournie par NotesScreen) ; la recherche est relancée
//     après chaque action.
//
//////////////////////////////////////////////////////////////////////////////

type Props = {
  theme: Theme;
  record: OccurrenceRecord;
  readNote: (relPath: string) => Promise<string>;
  rewriteNote: RewriteNote;
  onOpenNote: (relPath: string) => void;
};

export function OccurrenceMentions({ theme, record, readNote, rewriteNote, onOpenNote }: Props) {
  const query = useMemo(() => occurrenceQuery(record), [record]);
  const mentions = useMentions(query, readNote);
  const { result, refresh } = mentions;
  const matcher = useMemo(() => compileMentionMatcher({ id: query.id, name: query.name, keywords: query.keywords }), [query]);
  const replacementFor = useCallback((m: Mention) => occurrenceReplacement(record.word, m.text), [record.word]);
  const [showLinked, setShowLinked] = useState(false);

  const link = useCallback(
    async (relPaths: string[], only?: { ordinal: number; start: number; text: string }) => {
      const outcome = await linkInNotes({ relPaths, matcher, replacementFor, rewriteNote, only });
      refresh();
      return outcomeMessage(outcome);
    },
    [matcher, replacementFor, rewriteNote, refresh],
  );

  const label = `{{${record.word}}}`;
  const noKeywords = query.keywords.length === 0;
  return (
    <View style={styles.section}>
      <View style={[styles.divider, { backgroundColor: theme.border }]} />
      <Text style={[styles.title, { color: theme.text }]}>Mentions dans les notes</Text>
      <Status theme={theme} state={mentions} noKeywords={noKeywords} />
      {result && !noKeywords && (
        <>
          <Text style={{ color: theme.text, fontSize: 12, fontWeight: '600' }}>
            Non liées : {result.unlinkedTotal} dans {result.unlinked.length} note{result.unlinked.length > 1 ? 's' : ''}
          </Text>
          {result.unlinked.length === 0 ? (
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>Aucun mot-clé écrit en texte brut. Tout est déjà lié, ou rien n’est écrit.</Text>
          ) : (
            <MentionsList
              theme={theme}
              rows={result.unlinked}
              total={result.unlinkedTotal}
              targetLabel={label}
              previewReplacement={(text) => occurrenceReplacement(record.word, text)}
              onOpenNote={onOpenNote}
              onLinkOne={(relPath: string, excerpt: MentionExcerpt) => link([relPath], { ordinal: excerpt.ordinal, start: excerpt.start, text: excerpt.match })}
              onLinkNote={(relPath) => link([relPath])}
              onLinkAll={() => link(result.unlinked.map((row) => row.relPath))}
            />
          )}
          <Pressable onPress={() => setShowLinked((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: showLinked }} style={styles.toggle}>
            <Text style={{ color: theme.text, fontSize: 12, fontWeight: '600' }}>
              {showLinked ? '▾' : '▸'} Déjà liées {label} : {result.linkedTotal} dans {result.linked.length} note{result.linked.length > 1 ? 's' : ''}
            </Text>
          </Pressable>
          {showLinked &&
            result.linked.slice(0, 100).map((row) => (
              <Pressable key={row.relPath} onPress={() => onOpenNote(row.relPath)} style={styles.noteRow}>
                <Text style={{ color: theme.accent, fontSize: 12 }} numberOfLines={1}>
                  📝 {row.relPath} ({row.linked})
                </Text>
              </Pressable>
            ))}
        </>
      )}
    </View>
  );
}

export function Status({ theme, state, noKeywords }: { theme: Theme; state: ReturnType<typeof useMentions>; noKeywords?: boolean }) {
  const { indexProgress, result, running, progress, error } = state;
  const lines: string[] = [];
  if (noKeywords) lines.push('Aucun mot-clé : rien à chercher.');
  else if (indexProgress.running) lines.push(`Indexation du coffre : ${indexProgress.done}/${indexProgress.total}… (résultats partiels jusque-là)`);
  else if (running) lines.push(progress ? `Recherche… ${progress.done}/${progress.total} notes` : 'Recherche…');
  if (result && !result.complete && !indexProgress.running) lines.push('Certaines notes ne sont pas encore indexées : résultat partiel.');
  if (error) lines.push(`⚠️ ${error}`);
  if (lines.length === 0) return null;
  return (
    <Text style={{ color: error ? theme.danger : theme.textMuted, fontSize: 11 }} accessibilityLiveRegion="polite">
      {lines.join(' ')}
    </Text>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  divider: { height: 1, marginVertical: 6 },
  title: { fontSize: 12, fontWeight: '700' },
  toggle: { paddingVertical: 4 },
  noteRow: { paddingVertical: 3 },
});
