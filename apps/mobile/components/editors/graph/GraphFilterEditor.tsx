import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import {
  addFilterProperty,
  isFilterActive,
  removeFilterProperty,
  toggleFilterTag,
  toggleFilterValue,
  type FacetIndex,
  type GraphFilter,
} from '../../../lib/graph/graphFacets';
import type { Theme } from '../../../theme';

// ✒️ 123ECRITURE — components/editors/graph/GraphFilterEditor.tsx — filtre « tags et propriétés »
//////////////////////////////////////////////////////////////////////////////
//
// Choix par pastilles (rien à taper) parmi les tags et propriétés qui
// EXISTENT dans les notes lues par le graphe : tags (au moins un / tous),
// puis des critères de propriété (présente, ou l'une des valeurs cochées).
// Chaque appui modifie le filtre (persisté par GraphView) ; l'évaluation est
// immédiate et légère (lib/graph/graphFacets.ts).
//
//////////////////////////////////////////////////////////////////////////////

const SHOWN = 24;
// Panneau simplifié (30/12/2026) : quelques tags seulement au départ.
const COMPACT_SHOWN = 6;

function Chip({ label, active, onPress, theme, a11y }: { label: string; active: boolean; onPress: () => void; theme: Theme; a11y: string }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={a11y}
      style={{
        borderRadius: 12,
        borderWidth: 1,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderColor: active ? theme.accent : theme.border,
        backgroundColor: active ? theme.accent : 'transparent',
      }}
    >
      <Text style={{ color: active ? '#ffffff' : theme.text, fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
}

export function GraphFilterEditor({
  filter,
  index,
  matching,
  onChange,
  theme,
  hideTitle = false,
  compact = false,
}: {
  filter: GraphFilter | undefined;
  index: FacetIndex;
  // Nœuds qui passent le filtre (affiché quand il est actif).
  matching: number;
  onChange: (filter: GraphFilter | undefined) => void;
  theme: Theme;
  // Titre masqué quand un en-tête de section le porte déjà.
  hideTitle?: boolean;
  // Quelques tags au départ + recherche parmi les tags.
  compact?: boolean;
}) {
  const [tagQuery, setTagQuery] = useState('');
  const [allTags, setAllTags] = useState(false);
  const [addingProp, setAddingProp] = useState(false);
  const selectedTags = new Set(filter?.tags ?? []);
  // Les tags choisis restent visibles même s'ils sortent du haut de la liste.
  const shown = compact ? COMPACT_SHOWN : SHOWN;
  const tagNeedle = tagQuery.trim().toLowerCase().replace(/^#/, '');
  const matchingTags = tagNeedle ? index.tags.filter((t) => t.name.toLowerCase().includes(tagNeedle)) : index.tags;
  const tagList = allTags || tagNeedle ? matchingTags : matchingTags.filter((t, i) => i < shown || selectedTags.has(t.name));
  const usedKeys = new Set((filter?.props ?? []).map((p) => p.key.toLowerCase()));
  const active = isFilterActive(filter);
  const muted = { color: theme.textMuted, fontSize: 11 } as const;

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        {hideTitle ? <View /> : <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600' }}>Tags et propriétés</Text>}
        {active && (
          <Pressable onPress={() => onChange(undefined)} accessibilityRole="button" hitSlop={6}>
            <Text style={{ color: theme.accent, fontSize: 12 }}>Effacer</Text>
          </Pressable>
        )}
      </View>
      {active && <Text style={muted}>{matching} nœud{matching > 1 ? 's' : ''} correspondent.</Text>}

      <Text style={muted}>Tags</Text>
      {compact && index.tags.length > COMPACT_SHOWN && (
        <TextInput
          value={tagQuery}
          onChangeText={setTagQuery}
          placeholder="Chercher un tag…"
          placeholderTextColor={theme.textMuted}
          accessibilityLabel="Chercher un tag"
          style={{ borderWidth: 1, borderRadius: 8, paddingVertical: 4, paddingHorizontal: 8, fontSize: 12, color: theme.text, borderColor: theme.border }}
        />
      )}
      {index.tags.length === 0 ? (
        <Text style={muted}>Aucun tag trouvé dans les notes lues.</Text>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
          {tagList.map((t) => (
            <Chip
              key={t.name}
              label={`#${t.name} · ${t.count}`}
              active={selectedTags.has(t.name)}
              onPress={() => onChange(toggleFilterTag(filter, t.name))}
              theme={theme}
              a11y={`Tag ${t.name}`}
            />
          ))}
          {tagNeedle && matchingTags.length === 0 && <Text style={muted}>Aucun tag ne correspond.</Text>}
          {!tagNeedle && index.tags.length > shown && (
            <Chip
              label={allTags ? 'Moins' : compact ? `Voir tout (${index.tags.length})` : `+ ${index.tags.length - SHOWN}`}
              active={false}
              onPress={() => setAllTags((v) => !v)}
              theme={theme}
              a11y="Afficher tous les tags"
            />
          )}
        </View>
      )}
      {selectedTags.size > 1 && (
        <View style={{ flexDirection: 'row', gap: 4, alignItems: 'center' }}>
          <Chip label="au moins un" active={filter?.tagMode !== 'all'} onPress={() => onChange({ ...filter, tagMode: 'any' })} theme={theme} a11y="Au moins un des tags" />
          <Chip label="tous" active={filter?.tagMode === 'all'} onPress={() => onChange({ ...filter, tagMode: 'all' })} theme={theme} a11y="Tous les tags" />
        </View>
      )}

      <Text style={muted}>Propriétés</Text>
      {(filter?.props ?? []).map((criterion) => {
        const info = index.props.find((p) => p.key === criterion.key.toLowerCase());
        const chosen = new Set(criterion.values.map((v) => v.toLowerCase()));
        return (
          <View key={criterion.key} style={{ gap: 4, borderLeftWidth: 2, borderLeftColor: theme.border, paddingLeft: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={{ color: theme.text, fontSize: 12, fontWeight: '600', flex: 1 }}>{criterion.key}</Text>
              <Text style={muted}>{criterion.values.length === 0 ? 'présente' : 'l’une de ces valeurs'}</Text>
              <Pressable onPress={() => onChange(removeFilterProperty(filter, criterion.key))} accessibilityRole="button" accessibilityLabel={`Retirer le critère ${criterion.key}`} hitSlop={6}>
                <Text style={{ color: theme.textMuted, fontSize: 13 }}>✕</Text>
              </Pressable>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
              {(info?.values ?? []).slice(0, SHOWN).map((v) => (
                <Chip
                  key={v.value}
                  label={`${v.value} · ${v.count}`}
                  active={chosen.has(v.value.toLowerCase())}
                  onPress={() => onChange(toggleFilterValue(filter, criterion.key, v.value))}
                  theme={theme}
                  a11y={`${criterion.key} = ${v.value}`}
                />
              ))}
            </View>
          </View>
        );
      })}
      {addingProp ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
          {index.props
            .filter((p) => !usedKeys.has(p.key))
            .slice(0, 40)
            .map((p) => (
              <Chip
                key={p.key}
                label={`${p.label} · ${p.count}`}
                active={false}
                onPress={() => {
                  setAddingProp(false);
                  onChange(addFilterProperty(filter, p.label));
                }}
                theme={theme}
                a11y={`Filtrer par la propriété ${p.label}`}
              />
            ))}
          <Chip label="Annuler" active={false} onPress={() => setAddingProp(false)} theme={theme} a11y="Annuler l’ajout" />
        </View>
      ) : index.props.length > 0 ? (
        <Pressable onPress={() => setAddingProp(true)} accessibilityRole="button" style={{ alignSelf: 'flex-start' }}>
          <Text style={{ color: theme.accent, fontSize: 12 }}>+ Ajouter une propriété</Text>
        </Pressable>
      ) : (
        <Text style={muted}>Aucune propriété trouvée dans les notes lues.</Text>
      )}
    </View>
  );
}
