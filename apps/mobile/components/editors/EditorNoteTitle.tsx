import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, TextInput, View, type StyleProp, type TextStyle } from 'react-native';

import { decideTitleCommit, titleRenameFailureMessage } from '../../lib/notes/editorTitleRename';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/editors/EditorNoteTitle.tsx — titre de la note toujours éditable
//////////////////////////////////////////////////////////////////////////////
//
// Titre en haut de l'éditeur, TOUJOURS un champ de saisie (comme Obsidian) :
// plus besoin de cliquer dessus pour passer en « mode renommage », plus de
// boutons ✓/✕.
//   • Validation : Entrée (clavier « Terminé » sur mobile), perte du focus,
//     Tab (qui envoie ensuite le focus vers le corps de la note).
//   • Annulation : Échap → retour à l'ancien titre, sans renommer.
//   • Jamais de renommage à la frappe : le brouillon reste local.
//   • Nom vide / caractère interdit / nom déjà pris : message sous le titre
//     et retour à l'ancien titre.
//
//////////////////////////////////////////////////////////////////////////////

export type EditorNoteTitleHandle = {
  focus: () => void;
};

export type TitleRenameOutcome =
  | { ok: true; name: string; noteKey: string }
  | { ok: false; message: string };

type Props = {
  // Identité de la note : un changement de note réinitialise le brouillon.
  noteKey: string;
  // Titre actuel (nom du fichier sans extension).
  name: string;
  // Renomme réellement (même logique que le renommage existant).
  onRename: (name: string) => Promise<TitleRenameOutcome>;
  // Tab : focus vers le corps de la note.
  onMoveToBody?: () => void;
  theme: Theme;
  style?: StyleProp<TextStyle>;
  // Style du conteneur (largeur dans l'en-tête…).
  containerStyle?: StyleProp<object>;
};

export const EditorNoteTitle = forwardRef<EditorNoteTitleHandle, Props>(function EditorNoteTitleField(
  { noteKey, name, onRename, onMoveToBody, theme, style, containerStyle },
  ref,
) {
  const inputRef = useRef<TextInput>(null);
  const [draft, setDraft] = useState(name);
  const draftRef = useRef(name);
  const [error, setError] = useState<string | null>(null);
  const focusedRef = useRef(false);
  // Renommage en cours : évite un second envoi (Entrée puis blur).
  const pendingRef = useRef<string | null>(null);
  const nameRef = useRef(name);
  nameRef.current = name;
  // Note à laquelle appartient le brouillon. Suit `noteKey` SAUF tant que le
  // champ a le focus : si la note ouverte change sous un titre en cours
  // d'édition, on ne renomme jamais la nouvelle note avec l'ancien brouillon.
  const noteKeyRef = useRef(noteKey);

  const setDraftBoth = useCallback((value: string) => {
    draftRef.current = value;
    setDraft(value);
  }, []);

  // Changement de note (champ sans focus), ou titre changé ailleurs
  // (explorateur, synchro) : le brouillon suit le titre actuel. Pendant
  // l'édition (focus) ou un renommage en cours, on ne touche pas au brouillon.
  useEffect(() => {
    // Champ en cours d'édition, ou renommage en cours : brouillon intact.
    // Si la note a changé, c'est la perte du focus qui abandonnera le brouillon.
    if (focusedRef.current || pendingRef.current !== null) return;
    noteKeyRef.current = noteKey;
    setDraftBoth(name);
    setError(null);
  }, [noteKey, name, setDraftBoth]);

  useImperativeHandle(ref, () => ({
    focus: () => inputRef.current?.focus(),
  }));

  const commit = useCallback(async () => {
    if (pendingRef.current !== null) return;
    if (noteKeyRef.current !== noteKey) {
      // La note ouverte a changé pendant l'édition du titre : brouillon
      // abandonné, aucun renommage.
      noteKeyRef.current = noteKey;
      setDraftBoth(nameRef.current);
      setError(null);
      return;
    }
    const decision = decideTitleCommit(nameRef.current, draftRef.current);
    if (decision.kind === 'unchanged') {
      setDraftBoth(nameRef.current);
      return;
    }
    if (decision.kind === 'invalid') {
      setDraftBoth(nameRef.current);
      setError(decision.message);
      return;
    }
    pendingRef.current = decision.name;
    const draftAtStart = draftRef.current;
    setError(null);
    let outcome: TitleRenameOutcome;
    try {
      outcome = await onRename(decision.name);
    } catch (e) {
      outcome = { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
    pendingRef.current = null;
    if (outcome.ok) {
      // Nom réellement obtenu (extension retirée, « .mdx » saisi…) ; si la
      // note ouverte a changé entre-temps, l'effet de synchronisation suit.
      // Le chemin a changé (c'est la même note, renommée) : le brouillon
      // appartient à la note sous son nouveau chemin.
      noteKeyRef.current = outcome.noteKey;
      // Sauf si l'utilisateur a recommencé à taper pendant le renommage.
      if (draftRef.current === draftAtStart) setDraftBoth(outcome.name);
    } else {
      setDraftBoth(nameRef.current);
      setError(titleRenameFailureMessage(outcome.message));
    }
  }, [noteKey, onRename, setDraftBoth]);

  // Échap : brouillon = ancien titre. Le blur éventuel qui suit voit alors
  // un titre inchangé et ne renomme rien.
  const cancel = useCallback(() => {
    setDraftBoth(nameRef.current);
    setError(null);
  }, [setDraftBoth]);

  return (
    <View style={containerStyle}>
      <TextInput
        ref={inputRef}
        value={draft}
        onChangeText={(value) => {
          setDraftBoth(value);
          if (error) setError(null);
        }}
        onFocus={() => {
          focusedRef.current = true;
        }}
        onBlur={() => {
          focusedRef.current = false;
          void commit();
        }}
        onSubmitEditing={() => void commit()}
        onKeyPress={(event) => {
          const key = event.nativeEvent.key;
          if (key === 'Escape') {
            cancel();
            return;
          }
          if (key === 'Tab') {
            const webEvent = event as unknown as { preventDefault?: () => void; shiftKey?: boolean };
            if (webEvent.shiftKey || !onMoveToBody) return; // Maj+Tab : navigation normale
            webEvent.preventDefault?.();
            void commit();
            onMoveToBody();
          }
        }}
        underlineColorAndroid="transparent"
        returnKeyType="done"
        enterKeyHint="done"
        accessibilityLabel="Titre de la note (nom du fichier)"
        placeholder="Sans titre"
        placeholderTextColor={theme.textMuted}
        style={[
          style,
          { color: theme.text },
          Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : null,
        ]}
      />
      {error && (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={[styles.error, { color: theme.danger }]}
        >
          {error}
        </Text>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  error: {
    fontSize: 12,
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
});
