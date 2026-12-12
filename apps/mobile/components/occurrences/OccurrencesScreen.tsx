// ✒️ 123ECRITURE — components/occurrences/OccurrencesScreen.tsx — section « Occurrences »
//////////////////////////////////////////////////////////////////////////////
//
// Demande de l'utilisatrice (2026-12) : « une section Occurrences là où se
// trouvent les autres, pour consulter directement les occurrences
// existantes ». Le dictionnaire existait déjà (#328) mais seulement comme
// ONGLET 🔤 de la barre latérale DROITE de l'écran Notes — repliée par
// défaut, visible seulement avec une note ouverte : introuvable en
// pratique. Cette section de navigation principale (menu de gauche sur
// PC, menu de l'app sur mobile) réutilise le MÊME composant
// OccurrencesPanel (recherche, liste, fiche, mentions non liées) en
// pleine largeur — aucune logique dupliquée. L'onglet latéral reste.
//
//////////////////////////////////////////////////////////////////////////////

import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { vaultLinkIndex } from '../../lib/linkIndex';
import type { Theme } from '../../theme';
import { OccurrencesPanel } from '../OccurrencesPanel';

type Props = {
  theme: Theme;
  onOpenNote: (relPath: string) => void;
};

export function OccurrencesScreen({ theme, onOpenNote }: Props) {
  const [focusedWord, setFocusedWord] = useState<string | null>(null);
  const vault = typeof window !== 'undefined' ? window.vault : undefined;

  const readNote = useCallback(async (relPath: string) => {
    if (!vault) throw new Error('coffre indisponible');
    return vault.readNote(relPath);
  }, [vault]);

  // Action « Lier » des mentions : aucune note n'est ouverte ici, on relit
  // le fichier, on applique la transformation et on réécrit (même contrat
  // que rewriteNoteForMentions dans NotesScreen.tsx).
  const rewriteNote = useCallback(
    async (relPath: string, transform: (source: string) => { content: string; count: number } | null): Promise<number> => {
      if (!vault) throw new Error('coffre indisponible');
      const source = await vault.readNote(relPath);
      const result = transform(source);
      if (!result || result.count === 0 || result.content === source) return 0;
      await vault.writeNote(relPath, result.content);
      vaultLinkIndex.updateFromContent(relPath, result.content);
      return result.count;
    },
    [vault],
  );

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <Text style={[styles.title, { color: theme.text }]}>🔤 Occurrences</Text>
        <Text style={[styles.subtitle, { color: theme.textMuted }]}>Ton dictionnaire : cherche, ouvre une fiche, lie ses mentions.</Text>
      </View>
      <View style={styles.body}>
        <OccurrencesPanel
          theme={theme}
          focusedWord={focusedWord}
          onFocusWord={setFocusedWord}
          onOpenNote={onOpenNote}
          readNote={vault ? readNote : undefined}
          rewriteNote={vault ? rewriteNote : undefined}
          onOpenWikilink={(target) => onOpenNote(/\.mdx?$/i.test(target) ? target : target + '.md')}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { fontSize: 20, fontWeight: '700' },
  subtitle: { fontSize: 13, marginTop: 2 },
  body: { flex: 1, width: '100%', maxWidth: 820, alignSelf: 'center' },
});
