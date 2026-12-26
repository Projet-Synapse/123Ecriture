import { useMemo, useRef, useState } from 'react';
import { TextInput, View, type NativeSyntheticEvent, type StyleProp, type TextInputKeyPressEventData, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';

import { applyWikilinkFieldPick, wikilinkFieldSuggestions } from '../../lib/editor/wikilinkFieldSuggestions';
import type { ValueSuggestion } from '../../lib/properties/propertyValueSuggestions';
import type { Theme } from '../../theme';
import { SuggestionList } from '../properties/SuggestionList';

// ✒️ 123ECRITURE — components/editors/WikilinkSuggestTextInput.tsx — champ texte avec suggestions [[liens]]
//////////////////////////////////////////////////////////////////////////////
//
// TextInput contrôlé qui propose les notes du coffre dès qu'un `[[` est
// ouvert avant le curseur, comme le frontmatter (même SuggestionList :
// flottante sous le champ sur desktop/web, au-dessus s'il manque de place ;
// dans le flux sur Android) et l'éditeur (mêmes candidats).
// Clavier : ↓/↑ parcourent, Entrée ou Tab choisit la suggestion surlignée
// (la première si aucune), Échap ferme la liste sans toucher au texte.
// Les autres props d'un TextInput (multiline, onBlur, style…) sont transmises.
//
//////////////////////////////////////////////////////////////////////////////

type Props = Omit<TextInputProps, 'value' | 'onChangeText'> & {
  value: string;
  onChangeText: (text: string) => void;
  noteNames: readonly string[];
  theme: Theme;
  wrapStyle?: StyleProp<ViewStyle>;
  style?: StyleProp<TextStyle>;
  // Appelé après l'insertion d'une suggestion (ex. enregistrer tout de suite).
  onPicked?: (text: string) => void;
};

export function WikilinkSuggestTextInput({ value, onChangeText, noteNames, theme, wrapStyle, onPicked, onBlur, onFocus, onKeyPress, onSelectionChange, ...rest }: Props) {
  const anchorRef = useRef<View>(null);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const [cursor, setCursor] = useState(value.length);
  // Sélection forcée juste après une insertion, relâchée dès que le champ bouge.
  const [forcedSelection, setForcedSelection] = useState<{ start: number; end: number } | undefined>(undefined);

  const suggestions = useMemo(
    () => (focused ? wikilinkFieldSuggestions(value, Math.min(cursor, value.length), noteNames) : []),
    [focused, value, cursor, noteNames],
  );
  const open = focused && !dismissed && suggestions.length > 0;
  const current = highlighted < suggestions.length ? highlighted : -1;

  const pick = (suggestion: ValueSuggestion) => {
    const applied = applyWikilinkFieldPick(value, Math.min(cursor, value.length), suggestion.value);
    setHighlighted(-1);
    if (!applied) return;
    onChangeText(applied.text);
    setCursor(applied.cursor);
    setForcedSelection({ start: applied.cursor, end: applied.cursor });
    onPicked?.(applied.text);
  };

  const handleKeyPress = (event: NativeSyntheticEvent<TextInputKeyPressEventData>) => {
    onKeyPress?.(event);
    const key = event.nativeEvent.key;
    if (!open) {
      if (key === 'ArrowDown' && suggestions.length > 0 && dismissed) {
        setDismissed(false);
        event.preventDefault?.();
      }
      return;
    }
    if (key === 'ArrowDown') {
      event.preventDefault?.();
      setHighlighted((current + 1) % suggestions.length);
    } else if (key === 'ArrowUp') {
      event.preventDefault?.();
      setHighlighted(current <= 0 ? suggestions.length - 1 : current - 1);
    } else if (key === 'Enter' || key === 'Tab') {
      // Un lien en cours : Entrée choisit au lieu de valider ou de sauter une ligne.
      event.preventDefault?.();
      const suggestion = suggestions[current >= 0 ? current : 0];
      if (suggestion) pick(suggestion);
    } else if (key === 'Escape') {
      event.preventDefault?.();
      setDismissed(true);
      setHighlighted(-1);
    }
  };

  return (
    <View ref={anchorRef} style={wrapStyle}>
      <TextInput
        {...rest}
        value={value}
        selection={forcedSelection}
        onChangeText={(text) => {
          setDismissed(false);
          setHighlighted(-1);
          setForcedSelection(undefined);
          // Sans évènement de sélection (frappe en fin de texte), le curseur suit la fin.
          setCursor((c) => (c >= value.length ? text.length : Math.min(c, text.length)));
          onChangeText(text);
        }}
        onSelectionChange={(event) => {
          setCursor(event.nativeEvent.selection.end);
          setForcedSelection(undefined);
          onSelectionChange?.(event);
        }}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          setHighlighted(-1);
          onBlur?.(event);
        }}
        onKeyPress={handleKeyPress}
        placeholderTextColor={rest.placeholderTextColor ?? theme.textMuted}
      />
      <SuggestionList
        anchorRef={anchorRef}
        open={open}
        suggestions={suggestions}
        highlighted={current}
        onPick={pick}
        onHover={setHighlighted}
        theme={theme}
      />
    </View>
  );
}
