import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import type { GraphGroup } from '../../../lib/graph/graphGroups';
import {
  applyView,
  captureView,
  isActiveViewModified,
  MAX_GRAPH_VIEWS,
  MAX_VIEW_NAME_LENGTH,
  newViewId,
  withSavedView,
  type GraphSettings,
} from '../../../lib/graph/graphSettings';
import type { Theme } from '../../../theme';

// ✒️ 123ECRITURE — components/editors/graph/GraphViewsEditor.tsx — vues nommées du graphe
//////////////////////////////////////////////////////////////////////////////
//
// Section « Vues » du panneau du graphe : pastilles des vues enregistrées
// (toucher = basculer), champ « Nouvelle vue » et, pour la vue active,
// « Mettre à jour » (réécrit la copie avec l'état courant) et « Supprimer ».
// Une vue garde filtres, groupes, formes, tailles, focus, épingles, types de
// liens et images (lib/graph/graphSettings.ts, section 7).
//
//////////////////////////////////////////////////////////////////////////////

export function GraphViewsEditor({
  settings,
  groups,
  onUpdateSettings,
  onSetGroups,
  theme,
  hideTitle = false,
}: {
  settings: GraphSettings;
  groups: readonly GraphGroup[];
  onUpdateSettings: (update: (current: GraphSettings) => GraphSettings) => void;
  onSetGroups: (groups: GraphGroup[]) => void;
  theme: Theme;
  // Titre masqué quand un en-tête de section le porte déjà.
  hideTitle?: boolean;
}) {
  const [name, setName] = useState('');
  const views = Object.entries(settings.views ?? {});
  const active = settings.activeView;
  const modified = isActiveViewModified(settings, groups);

  const choose = (id: string) => {
    const view = settings.views?.[id];
    if (!view) return;
    onUpdateSettings((cur) => applyView(cur, id) ?? cur);
    onSetGroups(view.groups);
  };
  const saveNew = () => {
    const clean = name.trim();
    if (!clean) return;
    onUpdateSettings((cur) => withSavedView(cur, newViewId(cur), captureView(cur, groups, clean)));
    setName('');
  };
  const button = (label: string, onPress: () => void, a11y: string) => (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      style={{ borderRadius: 8, borderWidth: 1, borderColor: theme.border, paddingVertical: 4, paddingHorizontal: 10 }}
    >
      <Text style={{ color: theme.text, fontSize: 12 }}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={{ gap: 6 }}>
      {!hideTitle && <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600' }}>Vues</Text>}
      {views.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
          {views.map(([id, view]) => {
            const on = id === active;
            return (
              <Pressable
                key={id}
                onPress={() => choose(id)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`Vue : ${view.name}`}
                style={{
                  borderRadius: 12,
                  borderWidth: 1,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderColor: on ? theme.accent : theme.border,
                  backgroundColor: on ? theme.accent : 'transparent',
                }}
              >
                <Text style={{ color: on ? '#ffffff' : theme.text, fontSize: 12 }}>
                  {view.name}
                  {on && modified ? ' •' : ''}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
      {active && settings.views?.[active] && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {modified && (
            <Text style={{ color: theme.textMuted, fontSize: 11 }}>Modifiée depuis l’enregistrement</Text>
          )}
          {modified &&
            button(
              'Mettre à jour',
              () => onUpdateSettings((cur) => withSavedView(cur, active, captureView(cur, groups, cur.views?.[active]?.name ?? 'Vue'))),
              'Mettre à jour la vue active',
            )}
          {button('Supprimer', () => onUpdateSettings((cur) => withSavedView(cur, active, null)), 'Supprimer la vue active')}
        </View>
      )}
      {views.length < MAX_GRAPH_VIEWS && (
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
          <TextInput
            value={name}
            onChangeText={setName}
            onSubmitEditing={saveNew}
            maxLength={MAX_VIEW_NAME_LENGTH}
            placeholder="Nom de la nouvelle vue…"
            placeholderTextColor={theme.textMuted}
            accessibilityLabel="Nom de la nouvelle vue"
            style={{ flex: 1, borderWidth: 1, borderRadius: 8, paddingVertical: 4, paddingHorizontal: 8, fontSize: 12, color: theme.text, borderColor: theme.border }}
          />
          {button('Enregistrer', saveNew, 'Enregistrer la vue')}
        </View>
      )}
      <Text style={{ color: theme.textMuted, fontSize: 11 }}>
        Une vue garde filtres, groupes, formes, tailles, focus, épingles et types de liens.
      </Text>
    </View>
  );
}
