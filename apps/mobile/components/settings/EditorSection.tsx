import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { CANVAS_TOOLBAR_DESCRIPTIONS } from '../../lib/editor/canvasToolbarActions';
import { EDITOR_FONT_STACKS } from '../editors/MdxEditor';
import { CHART_TOOLBAR_DESCRIPTIONS } from '../../lib/editor/chartToolbarActions';
import { NOTES_TOOLBAR_DESCRIPTIONS } from '../../lib/editor/notesToolbarActions';
import { resolveOccurrencePreviewSettings } from '../../lib/editor/occurrencePreview';
import { usePreferences } from '../../preferences/PreferencesContext';
import { SettingsToggle } from './SettingsToggle';
import { settingsStyles as s } from './settingsStyles';
import { ToolbarGroupsEditor } from './ToolbarGroupsEditor';
import { ToolbarOrderEditor } from './ToolbarOrderEditor';

const MIN_FONT_SIZE = 12;
const MAX_FONT_SIZE = 22;

const DEFAULT_MODE_OPTIONS: { value: EditorViewMode; label: string }[] = [
  { value: 'source', label: 'Source' },
  { value: 'split', label: 'Intermédiaire' },
  { value: 'reading', label: 'Aperçu' },
];

const FONT_FAMILY_OPTIONS: { value: EditorFontFamily; label: string }[] = [
  { value: 'system', label: 'Système' },
  { value: 'sans', label: 'Sans-serif' },
  { value: 'serif', label: 'Serif' },
  { value: 'mono', label: 'Monospace' },
  { value: 'dyslexic', label: 'Dyslexie' },
];

// ✒️ 123ECRITURE — components/settings/EditorSection.tsx — les réglages de l'éditeur
//////////////////////////////////////////////////////////////////////////////
//
// Section "Éditeur" : taille et police, mode d'ouverture, crochets
// automatiques, titre inline, et les barres d'outils
// Notes/Canvas/Graphiques.
//
// Invariants du fichier :
//   • Tous ces réglages sont lus par MdxEditor.tsx et NotesScreen.tsx à
//     chaque ouverture/rendu de note (preferences.editorFontSize,
//     .editorDefaultMode, .editorCloseBrackets) — le titre est toujours dans l’éditeur (NotesScreen, renderContentTitle).
//   • Les trois barres d'outils vivent au MÊME endroit (lues par
//     NotesScreen.tsx/CanvasEditor.tsx/ChartEditor.tsx via
//     preferences.notesToolbarGroups/canvasToolbarOrder/
//     chartToolbarOrder) — jamais une barre dans Personnalisation et les
//     autres ici.
//
//////////////////////////////////////////////////////////////////////////////

// Délais proposés pour l'aperçu des occurrences (ms).
const OCCURRENCE_DELAY_OPTIONS = [
  { value: 800, label: '0,8 s' },
  { value: 1500, label: '1,5 s' },
  { value: 2500, label: '2,5 s' },
  { value: 4000, label: '4 s' },
];

export function EditorSection() {
  const {
    preferences,
    theme,
    setEditorFontSize,
    setEditorFontFamily,
    setEditorDefaultMode,
    setEditorCloseBrackets,
    setOccurrencePreview,
    setNotesToolbarGroups,
    setCanvasToolbarOrder,
    setChartToolbarOrder,
  } = usePreferences();
  const occurrencePreview = resolveOccurrencePreviewSettings(preferences.occurrencePreview);

  const adjustFontSize = (delta: 1 | -1) => {
    const next = preferences.editorFontSize + delta;
    if (next < MIN_FONT_SIZE || next > MAX_FONT_SIZE) return;
    void setEditorFontSize(next);
  };

  return (
    <View style={styles.stack}>
      <View style={[s.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[s.cardTitle, { color: theme.text }]}>✍️ Éditeur</Text>

        <Text style={[s.label, { color: theme.textMuted }]}>Taille de police</Text>
        <View style={s.stepperRow}>
          <Pressable
            onPress={() => adjustFontSize(-1)}
            disabled={preferences.editorFontSize <= MIN_FONT_SIZE}
            style={[
              s.stepperButton,
              { borderColor: theme.border },
              preferences.editorFontSize <= MIN_FONT_SIZE && { opacity: 0.3 },
            ]}
          >
            <Text style={{ color: theme.text }}>−</Text>
          </Pressable>
          <Text style={[s.stepperValue, { color: theme.text }]}>{preferences.editorFontSize}px</Text>
          <Pressable
            onPress={() => adjustFontSize(1)}
            disabled={preferences.editorFontSize >= MAX_FONT_SIZE}
            style={[
              s.stepperButton,
              { borderColor: theme.border },
              preferences.editorFontSize >= MAX_FONT_SIZE && { opacity: 0.3 },
            ]}
          >
            <Text style={{ color: theme.text }}>+</Text>
          </Pressable>
        </View>

        <Text style={[s.label, { color: theme.textMuted }]}>Police d’écriture</Text>
        <View style={s.row}>
          {FONT_FAMILY_OPTIONS.map((option) => {
            const isActive = preferences.editorFontFamily === option.value;
            return (
              <Pressable
                key={option.value}
                onPress={() => void setEditorFontFamily(option.value)}
                style={[
                  s.modeButton,
                  { borderColor: theme.border },
                  isActive && { backgroundColor: theme.accent, borderColor: theme.accent },
                ]}
              >
                <Text
                  style={{
                    color: isActive ? '#fff' : theme.text,
                    fontFamily: option.value === 'system' ? undefined : EDITOR_FONT_STACKS[option.value],
                  }}
                >
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={[s.label, { color: theme.textMuted }]}>Mode d’édition par défaut à l’ouverture</Text>
        <View style={s.row}>
          {DEFAULT_MODE_OPTIONS.map((option) => {
            const isActive = preferences.editorDefaultMode === option.value;
            return (
              <Pressable
                key={option.value}
                onPress={() => void setEditorDefaultMode(option.value)}
                style={[
                  s.modeButton,
                  { borderColor: theme.border },
                  isActive && { backgroundColor: theme.accent, borderColor: theme.accent },
                ]}
              >
                <Text style={{ color: isActive ? '#fff' : theme.text }}>{option.label}</Text>
              </Pressable>
            );
          })}
        </View>

        <SettingsToggle
          label="Association automatique de crochets/guillemets"
          value={preferences.editorCloseBrackets}
          onChange={(value) => void setEditorCloseBrackets(value)}
          theme={theme}
        />
      </View>

      <View style={[s.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[s.cardTitle, { color: theme.text }]}>🔤 Occurrences</Text>
        <Text style={[s.label, { color: theme.textMuted }]}>
          Quand le curseur reste sur un mot-clé du dictionnaire des occurrences, sa définition s’affiche juste en dessous.
          Délai avant l’aperçu :
        </Text>
        <View style={s.row}>
          {OCCURRENCE_DELAY_OPTIONS.map((option) => {
            const isActive = occurrencePreview.delayMs === option.value;
            return (
              <Pressable
                key={option.value}
                onPress={() => void setOccurrencePreview({ delayMs: option.value })}
                style={[
                  s.modeButton,
                  { borderColor: theme.border },
                  isActive && { backgroundColor: theme.accent, borderColor: theme.accent },
                ]}
              >
                <Text style={{ color: isActive ? '#fff' : theme.text }}>{option.label}</Text>
              </Pressable>
            );
          })}
        </View>
        {Platform.OS === 'web' && (
          <SettingsToggle
            label="Afficher aussi l’aperçu au survol de la souris"
            value={occurrencePreview.mouseHover}
            onChange={(value) => void setOccurrencePreview({ mouseHover: value })}
            theme={theme}
          />
        )}
        <SettingsToggle
          label="Souligner discrètement les occurrences (pointillés)"
          value={occurrencePreview.underline}
          onChange={(value) => void setOccurrencePreview({ underline: value })}
          theme={theme}
        />
      </View>

      <View style={[s.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[s.cardTitle, { color: theme.text }]}>📝 Barre d’outils Notes</Text>
        <Text style={[s.label, { color: theme.textMuted }]}>
          Ce que tu vois ici est la barre de l’éditeur : mêmes boutons, mêmes groupes, même ordre. Glisse les groupes (poignée
          ⠿) et les boutons pour les réorganiser, ou dépose-les dans « Boutons masqués » pour les retirer de la barre. Les
          changements s’appliquent tout de suite.
        </Text>
        <ToolbarGroupsEditor
          groups={preferences.notesToolbarGroups}
          descriptions={NOTES_TOOLBAR_DESCRIPTIONS}
          onChange={(groups) => void setNotesToolbarGroups(groups)}
          theme={theme}
        />
      </View>

      <View style={[s.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[s.cardTitle, { color: theme.text }]}>🖼️ Barre d’outils Canvas</Text>
        <Text style={[s.label, { color: theme.textMuted }]}>Ordre et boutons affichés</Text>
        <ToolbarOrderEditor
          items={preferences.canvasToolbarOrder}
          descriptions={CANVAS_TOOLBAR_DESCRIPTIONS}
          onChange={(order) => void setCanvasToolbarOrder(order)}
          theme={theme}
        />
      </View>

      <View style={[s.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[s.cardTitle, { color: theme.text }]}>📊 Barre d’outils Graphiques</Text>
        <Text style={[s.label, { color: theme.textMuted }]}>Ordre et boutons affichés</Text>
        <ToolbarOrderEditor
          items={preferences.chartToolbarOrder}
          descriptions={CHART_TOOLBAR_DESCRIPTIONS}
          onChange={(order) => void setChartToolbarOrder(order)}
          theme={theme}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: 16,
  },
});
