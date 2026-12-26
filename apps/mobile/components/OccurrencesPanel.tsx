import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { Theme } from '../theme';
import { errorMessage } from '../lib/errorMessage';
import {
  filterOccurrenceEntries,
  OCCURRENCE_COLORS,
  splitKeywordInput,
  suggestNotePaths,
} from '../lib/occurrences/occurrenceDictionary';
import { effectiveKeywords } from '../lib/occurrences/occurrenceModel';
import type { RewriteNote } from '../lib/mentions/applyLinks';
import { OccurrenceMentions } from './mentions/OccurrenceMentions';
import { NoteRenderer } from './vault/NoteRenderer';
import { WikilinkSuggestTextInput } from './editors/WikilinkSuggestTextInput';
import { flattenNotes } from '../lib/notes/vaultTree';
import { useVaultTreeEntry } from '../lib/notes/useVaultTree';
import { useVaults } from '../lib/sync/VaultsContext';

// ✒️ 123ECRITURE — components/OccurrencesPanel.tsx — la section « Occurrences » : petit dictionnaire
//////////////////////////////////////////////////////////////////////////////
//
// Section « Occurrences » de la barre latérale (voir RightSidebar.tsx,
// NotesScreen.tsx). Demande de l'utilisatrice : « sa page sera sous forme
// de petit dictionnaire qui stocke des listes séparées de mots-clés, avec
// lesquels on pourra personnaliser le contenu de leur définition ».
// Deux vues :
//   • la LISTE : entrées triées alphabétiquement, recherche (nom, mots-clés,
//     définition), ajout d'une entrée ;
//   • la FICHE d'une entrée : nom, mots-clés (pastilles, ajout/retrait),
//     couleur, note liée (suggestions), définition Markdown (édition /
//     aperçu), suppression confirmée, et les MENTIONS dans les notes
//     (OccurrenceMentions.tsx) : mots-clés écrits en texte brut (avec « Lier »
//     / « Tout lier » → {{mot}}) et notes qui contiennent déjà {{nom}}.
// Les mots-clés sont reconnus dans toutes les notes (majuscules ignorées,
// accents et pluriel exacts) et l'aperçu s'affiche sous le curseur — voir
// lib/editor/occurrencePreview.ts.
//
// Invariants du fichier :
//   • `focusedWord` est piloté par le parent : cliquer une pastille
//     {{occurrence}} ou le nom dans la bulle d'aperçu bascule directement
//     sur la FICHE concernée.
//   • Toute mutation réussie prévient le parent via `onChanged` (NotesScreen
//     tient son PROPRE état du dictionnaire, partagé avec les éditeurs).
//   • Chaque geste = UNE écriture de `.123ecriture/occurrences.json` (au
//     blur / à la validation, jamais à chaque frappe) ; le pont n'écrit que
//     si le contenu change.
//   • Les brouillons de la fiche se resynchronisent par ajustement PENDANT
//     le rendu (pas de setState en tête d'effet, convention du projet).
//
// SOMMAIRE :
//   1. OccurrencesPanel — état et actions
//   2. La fiche d'une entrée
//   3. La liste
//   4. Les styles
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. OccurrencesPanel — état et actions ////////////////////////////////

type Props = {
  theme: Theme;
  focusedWord: string | null;
  onFocusWord: (word: string | null) => void;
  onOpenNote: (relPath: string) => void;
  // Prévient le parent après toute mutation réussie.
  onChanged?: () => void;
  // Chemins des notes du coffre : suggestions pour la note liée.
  notePaths?: string[];
  // [[liens]] cliqués dans l'aperçu de la définition.
  onOpenWikilink?: (target: string) => void;
  // Mentions non liées : lecture à jour d'une note (celle de l'éditeur pour
  // la note ouverte) et réécriture d'une note (action « Lier »).
  readNote?: (relPath: string) => Promise<string>;
  rewriteNote?: RewriteNote;
};

const noteLabel = (relPath: string) => relPath.replace(/\.mdx?$/i, '');

export function OccurrencesPanel({ theme, focusedWord, onFocusWord, onOpenNote, onChanged, notePaths, onOpenWikilink, readNote, rewriteNote }: Props) {
  const occurrencesBridge = typeof window !== 'undefined' ? window.occurrences : undefined;

  const [entries, setEntries] = useState<OccurrenceEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [newWord, setNewWord] = useState('');
  const [wordDraft, setWordDraft] = useState('');
  const [descriptionDraft, setDescriptionDraft] = useState('');
  const [keywordDraft, setKeywordDraft] = useState('');
  const [noteQuery, setNoteQuery] = useState('');
  const [previewMode, setPreviewMode] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const refresh = useCallback(async () => {
    if (!occurrencesBridge) return;
    setEntries(await occurrencesBridge.list());
  }, [occurrencesBridge]);

  useEffect(() => {
    void (async () => {
      try {
        await refresh();
      } catch (err) {
        console.error('[occurrences] échec du chargement initial :', err);
      }
    })();
  }, [refresh]);

  const focused = entries.find((e) => e.word.toLowerCase() === focusedWord?.toLowerCase()) ?? null;

  const [syncedFocusedId, setSyncedFocusedId] = useState<string | null>(null);
  if (focused && focused.id !== syncedFocusedId) {
    setSyncedFocusedId(focused.id);
    setWordDraft(focused.word);
    setDescriptionDraft(focused.description);
    setKeywordDraft('');
    setNoteQuery('');
    setConfirmDelete(false);
    // Définition vide : on ouvre directement l'édition.
    setPreviewMode(Boolean(focused.description.trim()));
  } else if (!focused && syncedFocusedId !== null) {
    setSyncedFocusedId(null);
  }

  const runAction = useCallback(
    async (action: () => Promise<OccurrenceEntry[]>): Promise<boolean> => {
      setError(null);
      try {
        setEntries(await action());
        onChanged?.();
        return true;
      } catch (err) {
        console.error('[occurrences] échec :', err);
        setError(errorMessage(err));
        return false;
      }
    },
    [onChanged],
  );

  const update = useCallback(
    (patch: OccurrencePatch) => (focused && occurrencesBridge ? runAction(() => occurrencesBridge.update(focused.id, patch)) : Promise.resolve(false)),
    [focused, occurrencesBridge, runAction],
  );

  const submitCreate = useCallback(async () => {
    const word = newWord.trim();
    if (!word || !occurrencesBridge) return;
    if (await runAction(() => occurrencesBridge.create(word))) {
      setNewWord('');
      onFocusWord(word);
    }
  }, [newWord, occurrencesBridge, runAction, onFocusWord]);

  const submitRename = useCallback(async () => {
    if (!focused) return;
    const trimmed = wordDraft.trim();
    if (!trimmed || trimmed === focused.word) return;
    if (await update({ word: trimmed })) onFocusWord(trimmed);
  }, [focused, wordDraft, update, onFocusWord]);

  const submitDescription = useCallback(async () => {
    if (!focused || descriptionDraft === focused.description) return;
    await update({ description: descriptionDraft });
  }, [focused, descriptionDraft, update]);

  // Noms des notes pour les suggestions `[[` de la définition.
  const { activeVaultPath } = useVaults();
  const { tree } = useVaultTreeEntry(activeVaultPath);
  const noteNames = useMemo(() => flattenNotes(tree).map((n) => n.name), [tree]);

  const keywords = focused ? effectiveKeywords(focused) : [];

  const addKeywords = useCallback(async () => {
    if (!focused) return;
    const added = splitKeywordInput(keywordDraft);
    if (added.length === 0) return;
    if (await update({ keywords: [...effectiveKeywords(focused), ...added] })) setKeywordDraft('');
  }, [focused, keywordDraft, update]);

  const removeKeyword = useCallback(
    (keyword: string) => {
      if (!focused) return;
      void update({ keywords: effectiveKeywords(focused).filter((k) => k !== keyword) });
    },
    [focused, update],
  );

  const handleRemove = useCallback(async () => {
    if (!focused || !occurrencesBridge) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    if (await runAction(() => occurrencesBridge.remove(focused.id))) onFocusWord(null);
  }, [focused, occurrencesBridge, confirmDelete, runAction, onFocusWord]);

  const visible = useMemo(() => filterOccurrenceEntries(entries, query), [entries, query]);
  const noteSuggestions = useMemo(() => suggestNotePaths(notePaths ?? [], noteQuery), [notePaths, noteQuery]);

  if (!occurrencesBridge) {
    return (
      <View style={styles.container}>
        <Text style={[styles.muted, { color: theme.textMuted }]}>Aucun coffre ouvert.</Text>
      </View>
    );
  }

  //////// 2. La fiche d'une entrée /////////////////////////////////////////////////////

  if (focused) {
    const inputStyle = [styles.input, { color: theme.text, borderColor: theme.border }];
    return (
      <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable onPress={() => onFocusWord(null)} style={styles.backButton} accessibilityRole="button">
          <Text style={{ color: theme.accent, fontSize: 12 }}>← Toutes les occurrences</Text>
        </Pressable>
        {error && <Text style={[styles.error, { color: theme.danger }]}>⚠️ {error}</Text>}

        <Text style={[styles.label, { color: theme.textMuted }]}>Nom</Text>
        <TextInput
          value={wordDraft}
          onChangeText={setWordDraft}
          onBlur={() => void submitRename()}
          onSubmitEditing={() => void submitRename()}
          style={[styles.wordInput, { color: theme.text, borderColor: theme.border }]}
        />

        <Text style={[styles.label, { color: theme.textMuted }]}>Mots-clés reconnus dans les notes</Text>
        <View style={styles.chips}>
          {keywords.length === 0 && <Text style={[styles.muted, { color: theme.textMuted }]}>Aucun : cette entrée n’apparaît dans aucune note.</Text>}
          {keywords.map((keyword) => (
            <View key={keyword} style={[styles.chip, { borderColor: focused.color || theme.accent }]}>
              <Text style={{ color: theme.text, fontSize: 12 }}>{keyword}</Text>
              <Pressable onPress={() => removeKeyword(keyword)} accessibilityLabel={`Retirer le mot-clé ${keyword}`} hitSlop={8}>
                <Text style={{ color: theme.textMuted, fontSize: 12 }}> ✕</Text>
              </Pressable>
            </View>
          ))}
        </View>
        <View style={styles.createRow}>
          <TextInput
            value={keywordDraft}
            onChangeText={setKeywordDraft}
            onSubmitEditing={() => void addKeywords()}
            placeholder="Ajouter (séparer par des virgules)…"
            placeholderTextColor={theme.textMuted}
            style={[styles.createInput, { color: theme.text, borderColor: theme.border }]}
          />
          <Pressable onPress={() => void addKeywords()} style={[styles.createButton, { backgroundColor: theme.accent }]}>
            <Text style={styles.createButtonText}>+</Text>
          </Pressable>
        </View>
        <Text style={[styles.hint, { color: theme.textMuted }]}>Majuscules ignorées ; accents et pluriel exacts (ajoute le pluriel comme mot-clé si besoin).</Text>

        <Text style={[styles.label, { color: theme.textMuted }]}>Couleur</Text>
        <View style={styles.chips}>
          <Pressable
            onPress={() => void update({ color: null })}
            style={[styles.swatch, { borderColor: !focused.color ? theme.text : theme.border, backgroundColor: theme.accent }]}
            accessibilityLabel="Couleur par défaut"
          />
          {OCCURRENCE_COLORS.map((color) => (
            <Pressable
              key={color}
              onPress={() => void update({ color })}
              style={[styles.swatch, { backgroundColor: color, borderColor: focused.color === color ? theme.text : 'transparent' }]}
              accessibilityLabel={`Couleur ${color}`}
            />
          ))}
        </View>

        <Text style={[styles.label, { color: theme.textMuted }]}>Note liée (facultatif)</Text>
        {focused.notePath ? (
          <View style={styles.linkedRow}>
            <Pressable onPress={() => focused.notePath && onOpenNote(focused.notePath)} style={{ flex: 1 }}>
              <Text style={{ color: theme.accent, fontSize: 12 }} numberOfLines={1}>
                📝 {noteLabel(focused.notePath)}
              </Text>
            </Pressable>
            <Pressable onPress={() => void update({ notePath: null })} hitSlop={8}>
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>Retirer</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <TextInput
              value={noteQuery}
              onChangeText={setNoteQuery}
              placeholder="Chercher une note…"
              placeholderTextColor={theme.textMuted}
              style={inputStyle}
            />
            {noteSuggestions.map((relPath) => (
              <Pressable
                key={relPath}
                onPress={() => {
                  setNoteQuery('');
                  void update({ notePath: relPath });
                }}
                style={styles.noteRow}
              >
                <Text style={{ color: theme.text, fontSize: 12 }} numberOfLines={1}>
                  📝 {noteLabel(relPath)}
                </Text>
              </Pressable>
            ))}
          </>
        )}

        <View style={styles.definitionHeader}>
          <Text style={[styles.label, { color: theme.textMuted, flex: 1 }]}>Définition (Markdown)</Text>
          <Pressable
            onPress={() => {
              if (!previewMode) void submitDescription();
              setPreviewMode((v) => !v);
            }}
            hitSlop={8}
          >
            <Text style={{ color: theme.accent, fontSize: 12 }}>{previewMode ? '✏️ Modifier' : '👁 Aperçu'}</Text>
          </Pressable>
        </View>
        {previewMode ? (
          <View style={[styles.preview, { borderColor: theme.border }]}>
            {descriptionDraft.trim() ? (
              <NoteRenderer content={descriptionDraft} theme={theme} onOpenWikilink={onOpenWikilink ?? (() => undefined)} />
            ) : (
              <Text style={[styles.muted, { color: theme.textMuted }]}>Pas encore de définition.</Text>
            )}
          </View>
        ) : (
          <WikilinkSuggestTextInput
            value={descriptionDraft}
            onChangeText={setDescriptionDraft}
            onBlur={() => void submitDescription()}
            noteNames={noteNames}
            theme={theme}
            onPicked={(text) => {
              if (focused && text !== focused.description) void update({ description: text });
            }}
            multiline
            placeholder="Définition… (**gras**, *italique*, listes, [[liens]])"
            placeholderTextColor={theme.textMuted}
            style={[styles.descriptionInput, { color: theme.text, borderColor: theme.border }]}
          />
        )}

        <Pressable onPress={() => void handleRemove()} style={styles.deleteButton}>
          <Text style={{ color: theme.danger, fontSize: 12 }}>
            {confirmDelete ? '⚠️ Confirmer la suppression de cette entrée ?' : '🗑️ Supprimer cette entrée'}
          </Text>
        </Pressable>
        {confirmDelete && (
          <Pressable onPress={() => setConfirmDelete(false)} style={styles.deleteButton}>
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>Annuler</Text>
          </Pressable>
        )}

        {readNote && rewriteNote && (
          <OccurrenceMentions theme={theme} record={focused} readNote={readNote} rewriteNote={rewriteNote} onOpenNote={onOpenNote} />
        )}
      </ScrollView>
    );
  }

  //////// 3. La liste ////////////////////////////////////////////////////////////////////

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {error && <Text style={[styles.error, { color: theme.danger }]}>⚠️ {error}</Text>}
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="🔍 Rechercher une occurrence…"
        placeholderTextColor={theme.textMuted}
        style={[styles.input, { color: theme.text, borderColor: theme.border }]}
      />
      {entries.length === 0 ? (
        <Text style={[styles.muted, { color: theme.textMuted }]}>
          Aucune occurrence pour l’instant. Ajoute un nom ci-dessous, puis ses mots-clés et sa définition : dans tes notes, laisse le
          curseur sur un mot-clé pour voir la définition.
        </Text>
      ) : visible.length === 0 ? (
        <Text style={[styles.muted, { color: theme.textMuted }]}>Aucun résultat.</Text>
      ) : null}
      {visible.map((entry) => {
        const kws = effectiveKeywords(entry).filter((k) => k !== entry.word);
        return (
          <Pressable key={entry.id} onPress={() => onFocusWord(entry.word)} style={styles.entryRow}>
            <View style={styles.entryHead}>
              <View style={[styles.dot, { backgroundColor: entry.color || theme.accent }]} />
              <Text style={[styles.entryWord, { color: theme.text }]} numberOfLines={1}>
                {entry.word}
              </Text>
            </View>
            {kws.length > 0 && (
              <Text style={[styles.entryKeywords, { color: theme.textMuted }]} numberOfLines={1}>
                {kws.join(' · ')}
              </Text>
            )}
            {entry.description ? (
              <Text style={[styles.entryDescription, { color: theme.textMuted }]} numberOfLines={2}>
                {entry.description}
              </Text>
            ) : null}
          </Pressable>
        );
      })}

      <View style={styles.createRow}>
        <TextInput
          value={newWord}
          onChangeText={setNewWord}
          onSubmitEditing={() => void submitCreate()}
          placeholder="Nouvelle occurrence…"
          placeholderTextColor={theme.textMuted}
          style={[styles.createInput, { color: theme.text, borderColor: theme.border }]}
        />
        <Pressable onPress={() => void submitCreate()} style={[styles.createButton, { backgroundColor: theme.accent }]}>
          <Text style={styles.createButtonText}>Ajouter</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

//////// 4. Les styles ////////////////////////////////////////////////////////////////////

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 12, gap: 8 },
  muted: { fontSize: 12, lineHeight: 18 },
  hint: { fontSize: 11, lineHeight: 15 },
  error: { fontSize: 12 },
  label: { fontSize: 11, fontWeight: '600', marginTop: 4 },
  backButton: { paddingVertical: 2 },
  wordInput: { fontSize: 15, fontWeight: '700', borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6 },
  input: { fontSize: 13, borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6 },
  descriptionInput: { fontSize: 13, borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6, minHeight: 120, textAlignVertical: 'top' },
  preview: { borderWidth: 1, borderRadius: 6, padding: 8, minHeight: 60 },
  definitionHeader: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3 },
  swatch: { width: 22, height: 22, borderRadius: 11, borderWidth: 2 },
  linkedRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  deleteButton: { paddingVertical: 4 },
  divider: { height: 1, marginVertical: 6 },
  sectionTitle: { fontSize: 12, fontWeight: '700' },
  noteRow: { paddingVertical: 4 },
  entryRow: { paddingVertical: 6, gap: 2 },
  entryHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  entryWord: { fontSize: 13, fontWeight: '700', flexShrink: 1 },
  entryKeywords: { fontSize: 11, fontStyle: 'italic' },
  entryDescription: { fontSize: 12 },
  createRow: { flexDirection: 'row', gap: 6, alignItems: 'center', marginTop: 4 },
  createInput: { flex: 1, fontSize: 13, borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6 },
  createButton: { borderRadius: 6, paddingHorizontal: 10, paddingVertical: 7 },
  createButtonText: { color: '#fff', fontSize: 12, fontWeight: '700' },
});
