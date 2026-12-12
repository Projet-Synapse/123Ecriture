import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useVaultLinkIndex, vaultLinkIndex } from '../../lib/linkIndex';
import { useMentions } from '../../lib/mentions';
import { linkInNotes, outcomeMessage, type RewriteNote } from '../../lib/mentions/applyLinks';
import { compileMentionMatcher, noteReplacement, type Mention, type MentionExcerpt } from '../../lib/mentions/mentionScan';
import { noteBaseName, noteLinkTarget, noteQuery } from '../../lib/mentions/mentionTargets';
import type { Theme } from '../../theme';
import { MentionsList } from './MentionsList';
import { Status } from './OccurrenceMentions';

// ✒️ 123ECRITURE — components/mentions/NoteMentionsPanel.tsx — « Mentions » de la note ouverte (barre latérale)
//////////////////////////////////////////////////////////////////////////////
//
// Section REPLIABLE au pied de la barre latérale droite, au-dessus du graphe
// local (comme le panneau « Rétroliens » d'Obsidian) :
//   • « Liens entrants » : les notes qui pointent vers la note ouverte
//     (lues dans l'index des liens, aucun calcul) ;
//   • « Mentions non liées » : les autres notes qui écrivent son titre (ou un
//     de ses alias du frontmatter) en texte brut, avec « Lier » /
//     « Tout lier » (→ [[Titre]] ou [[Titre|texte d'origine]]).
//
// Invariants du fichier :
//   • Repliée par défaut : seul l'en-tête est rendu (la recherche ne démarre
//     qu'à l'ouverture de la section, et s'arrête à sa fermeture).
//   • Ne modifie un fichier que sur action explicite (via `rewriteNote`).
//   • Une note dont le titre contient `[ ] | # ^` ou fait moins de 2 caractères
//     n'a pas de mentions (un lien ne pourrait pas l'écrire correctement).
//
//////////////////////////////////////////////////////////////////////////////

type Props = {
  theme: Theme;
  activePath: string | null;
  readNote: (relPath: string) => Promise<string>;
  rewriteNote: RewriteNote;
  onOpenNote: (relPath: string) => void;
};

export function NoteMentionsPanel(props: Props) {
  const { theme } = props;
  const [open, setOpen] = useState(false);
  return (
    <View style={[styles.section, { borderColor: theme.border }]}>
      <Pressable
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel="Mentions et liens entrants"
        accessibilityState={{ expanded: open }}
        style={styles.header}
      >
        <Text style={{ color: theme.textMuted, fontSize: 12, width: 14 }}>{open ? '▾' : '▸'}</Text>
        <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13, flex: 1 }}>🔗 Mentions</Text>
      </Pressable>
      {open && <NoteMentionsBody {...props} />}
    </View>
  );
}

function NoteMentionsBody({ theme, activePath, readNote, rewriteNote, onOpenNote }: Props) {
  const index = useVaultLinkIndex();
  const entry = activePath ? index.entries.get(activePath) : undefined;
  const data = entry?.data;
  const query = useMemo(() => (activePath ? noteQuery(activePath, data) : null), [activePath, data]);
  const mentions = useMentions(query, readNote);
  const { result, refresh } = mentions;
  const matcher = useMemo(() => (query ? compileMentionMatcher({ id: query.id, name: query.name, keywords: query.keywords }) : null), [query]);
  const markdownPaths = useMemo(() => index.files.filter((f) => f.kind === 'markdown').map((f) => f.relPath), [index.files]);
  const target = activePath ? noteLinkTarget(activePath, markdownPaths) : '';
  const title = query?.title ?? '';
  const backlinks = useMemo(
    () => (activePath && index.files.length > 0 ? vaultLinkIndex.backlinks(activePath) : []),
    // La version de l'index change quand les liens changent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activePath, index.version, index.files.length],
  );
  const replacementFor = useCallback((m: Mention) => noteReplacement(target, title, m.text, m.inTable), [target, title]);

  const link = useCallback(
    async (relPaths: string[], only?: { ordinal: number; start: number; text: string }) => {
      if (!matcher) return '';
      const outcome = await linkInNotes({ relPaths, matcher, replacementFor, rewriteNote, only });
      refresh();
      return outcomeMessage(outcome);
    },
    [matcher, replacementFor, rewriteNote, refresh],
  );

  if (!activePath) return null;
  return (
    <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} nestedScrollEnabled keyboardShouldPersistTaps="handled">
      <Text style={{ color: theme.text, fontSize: 12, fontWeight: '600' }}>Liens entrants ({backlinks.length})</Text>
      {backlinks.length === 0 ? (
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>Aucune note ne pointe vers celle-ci.</Text>
      ) : (
        backlinks.slice(0, 50).map((relPath) => (
          <Pressable key={relPath} onPress={() => onOpenNote(relPath)} style={styles.noteRow}>
            <Text style={{ color: theme.accent, fontSize: 12 }} numberOfLines={1}>
              📝 {noteBaseName(relPath)}
            </Text>
          </Pressable>
        ))
      )}
      <View style={[styles.divider, { backgroundColor: theme.border }]} />
      <Text style={{ color: theme.text, fontSize: 12, fontWeight: '600' }}>
        Mentions non liées{result ? ` (${result.unlinkedTotal} dans ${result.unlinked.length} note${result.unlinked.length > 1 ? 's' : ''})` : ''}
      </Text>
      {!query ? (
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>
          Le titre de cette note ne peut pas s’écrire dans un lien (moins de 2 caractères, ou contient [ ] | # ^).
        </Text>
      ) : (
        <>
          <Text style={{ color: theme.textMuted, fontSize: 11 }}>Cherché : {query.keywords.join(' · ')}</Text>
          <Status theme={theme} state={mentions} />
          {result && result.unlinked.length === 0 && !mentions.running && (
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>Aucune autre note n’écrit ce titre en texte brut.</Text>
          )}
          {result && result.unlinked.length > 0 && (
            <MentionsList
              theme={theme}
              rows={result.unlinked}
              total={result.unlinkedTotal}
              targetLabel={`[[${target}]]`}
              previewReplacement={(text) => noteReplacement(target, title, text, false)}
              onOpenNote={onOpenNote}
              onLinkOne={(relPath: string, excerpt: MentionExcerpt) => link([relPath], { ordinal: excerpt.ordinal, start: excerpt.start, text: excerpt.match })}
              onLinkNote={(relPath) => link([relPath])}
              onLinkAll={() => link(result.unlinked.map((row) => row.relPath))}
            />
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  section: { borderTopWidth: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, gap: 4 },
  body: { maxHeight: 360 },
  bodyContent: { paddingHorizontal: 12, paddingBottom: 12, gap: 8 },
  divider: { height: 1, marginVertical: 4 },
  noteRow: { paddingVertical: 3 },
});
