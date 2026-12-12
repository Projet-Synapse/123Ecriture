// ✒️ 123ECRITURE — components/supertags/SupertagsScreen.tsx — section « Supertags »
//////////////////////////////////////////////////////////////////////////////
//
// Demande de l'utilisatrice (2026-12) : une section dédiée aux supertags
// dans la barre latérale de gauche. Jusqu'ici, ils n'existaient que comme
// ONGLET ＃ de la barre latérale DROITE de l'écran Notes — repliée par
// défaut et visible seulement avec une note ouverte : introuvable en
// pratique. Cette section de navigation principale (menu de gauche sur PC,
// barre des sections sur mobile) réutilise le MÊME composant
// SupertagsPanel (liste et héritage, création, renommage, suppression,
// couleur, champs typés, rôles ⏳/🗺️, tableau ▦ des notes) en pleine
// largeur — aucune logique dupliquée, et aucune note n'a besoin d'être
// ouverte. L'onglet latéral reste.
//
// Ouvrir une note (depuis le tableau ▦) bascule sur Notes, comme les
// sections Occurrences et Frise. « ⏳ Ouvrir la Frise » bascule sur la Frise
// filtrée sur le supertag.
//
//////////////////////////////////////////////////////////////////////////////

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { Theme } from '../../theme';
import { SupertagsPanel } from './SupertagsPanel';

type Props = {
  theme: Theme;
  onOpenNote: (relPath: string) => void;
  onOpenTimeline?: (supertagId?: string) => void;
};

export function SupertagsScreen({ theme, onOpenNote, onOpenTimeline }: Props) {
  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <Text style={[styles.title, { color: theme.text }]}>＃ Supertags</Text>
        <Text style={[styles.subtitle, { color: theme.textMuted }]}>
          Tes modèles de notes : crée un supertag, règle ses champs et ses rôles, retrouve les notes qui le portent.
        </Text>
      </View>
      <View style={styles.body}>
        <SupertagsPanel theme={theme} onOpenNote={onOpenNote} onOpenTimeline={onOpenTimeline} />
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
