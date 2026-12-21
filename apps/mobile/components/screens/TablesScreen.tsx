import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { useVaultLinkIndex } from '../../lib/linkIndex';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/screens/TablesScreen.tsx — vue « Dataview-lite » des propriétés du coffre
//////////////////////////////////////////////////////////////////////////////
//
// Vue TABLE des notes du coffre par propriété frontmatter : on choisit une
// propriété (ex. Statut, Modèle), on filtre par texte, les notes
// correspondantes s'affichent cliquables. Volontairement simple : une
// propriété, un filtre, un tableau.
//
// Lit directement l'index des liens en mémoire (`useVaultLinkIndex`) qui
// tient déjà le frontmatter (`entry.data`) de chaque note Markdown à jour
// de façon incrémentale — ZERO `listTree()` et ZERO relecture disque à
// l'ouverture de l'écran.
//
// SOMMAIRE :
//   1. Lecture depuis l'index en mémoire (instantané, incrémental)
//   2. Dérivés et rendu (propriétés, filtre, lignes)
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Lecture depuis l'index en mémoire //////////////////////////////

type Row = { relPath: string; name: string; props: Record<string, string> };

type Props = {
  theme: Theme;
  onOpenNote: (relPath: string) => void;
};

const IGNORED_KEYS = new Set<string>();

function valueToString(value: unknown): string {
  if (Array.isArray(value)) return value.join(', ');
  return String(value ?? '');
}

export function TablesScreen({ theme, onOpenNote }: Props) {
  const linkIndex = useVaultLinkIndex();
  const [filter, setFilter] = useState('');
  const [propKey, setPropKey] = useState('');

  const rows = useMemo<Row[]>(() => {
    const collected: Row[] = [];
    for (const file of linkIndex.files) {
      if (file.kind !== 'markdown' || !/\.(md|mdx)$/i.test(file.relPath)) continue;
      const entry = linkIndex.entries.get(file.relPath);
      const props: Record<string, string> = {};
      if (entry?.data) {
        for (const [key, value] of Object.entries(entry.data)) {
          if (value === null || value === undefined) continue;
          props[key] = valueToString(value);
        }
      }
      collected.push({ relPath: file.relPath, name: file.name, props });
    }
    return collected;
  }, [linkIndex]);

  const loading = rows.length === 0 && linkIndex.progress.running;

//////// 2. Dérivés et rendu (propriétés, filtre, lignes) //////////////////

  const propKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const row of rows) for (const key of Object.keys(row.props)) if (!IGNORED_KEYS.has(key)) keys.add(key);
    return [...keys].sort((a, b) => a.localeCompare(b, 'fr'));
  }, [rows]);

  const activeKey = propKeys.includes(propKey) ? propKey : (propKeys[0] ?? '');
  const needle = filter.trim().toLowerCase();
  const visible = rows
    .filter((row) => {
      if (!needle) return true;
      const value = (activeKey ? (row.props[activeKey] ?? '') : '').toLowerCase();
      return row.name.toLowerCase().includes(needle) || value.includes(needle);
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));

  return (
    <View style={{ flex: 1 }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 10 }}>
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: '700' }}>🗂️ Tables du coffre</Text>
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>
          Version simple du plugin Dataview : choisis une propriété, filtre, ouvre.
        </Text>
        <TextInput
          value={filter}
          onChangeText={setFilter}
          placeholder="Filtrer par nom ou par valeur…"
          placeholderTextColor={theme.textMuted}
          style={{
            borderWidth: 1,
            borderColor: theme.border,
            borderRadius: 8,
            paddingVertical: 8,
            paddingHorizontal: 10,
            color: theme.text,
          }}
        />

        {loading ? (
          <Text style={{ color: theme.textMuted }}>Lecture du coffre…</Text>
        ) : (
          <>
            {propKeys.length > 0 && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {propKeys.map((key) => (
                  <Pressable
                    key={key}
                    onPress={() => setPropKey(key)}
                    style={{
                      borderWidth: 1,
                      borderColor: key === activeKey ? theme.accent : theme.border,
                      backgroundColor: key === activeKey ? `${theme.accent}22` : 'transparent',
                      borderRadius: 6,
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                    }}
                  >
                    <Text style={{ color: theme.text, fontSize: 12 }}>{key}</Text>
                  </Pressable>
                ))}
              </View>
            )}

            {visible.map((row) => (
              <Pressable
                key={row.relPath}
                onPress={() => onOpenNote(row.relPath)}
                style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 8, padding: 10, gap: 4 }}
              >
                <Text style={{ color: theme.text, fontWeight: '600' }}>{row.name}</Text>
                {activeKey && row.props[activeKey] !== undefined && (
                  <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                    {activeKey} : {row.props[activeKey]}
                  </Text>
                )}
              </Pressable>
            ))}
            {visible.length === 0 && <Text style={{ color: theme.textMuted }}>Aucune note ne correspond.</Text>}
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>
              {rows.length} notes lues · {visible.length} affichées
            </Text>
          </>
        )}
      </ScrollView>
    </View>
  );
}

