import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { ColorField } from '../properties/ColorField';
import type { FacetIndex } from '../../lib/graph/graphFacets';
import {
  GRAPH_GROUP_COLORS,
  MAX_GRAPH_GROUPS,
  appendQueryToken,
  createGraphGroup,
  moveGraphGroup,
  orderedGroupDisplayEntries,
  propertyQueryToken,
  sanitizeGroupParentIds,
  tagQueryToken,
  wouldCreateGroupCycle,
  type GraphGroup,
} from '../../lib/graph/graphGroups';
import { applyPathSuggestion, pathQueryAt, suggestPaths, type FolderSuggestion } from '../../lib/graph/pathSuggestions';
import { insertSearchOperator, SEARCH_OPERATOR_HINTS } from '../../lib/search/queryParser';
import type { Theme } from '../../theme';
import { ShapePicker } from './graph/ShapePicker';

// ✒️ 123ECRITURE — components/editors/GraphGroupsEditor.tsx — section « Groupes » de la vue graphique
//////////////////////////////////////////////////////////////////////////////
//
// Comme le panneau de réglages du graphe d'Obsidian : une ligne par groupe
// (champ de requête, pastille de couleur → roue des couleurs, ✕ pour
// supprimer) et un bouton « Nouveau groupe ». Des flèches ▲▼ changent la
// priorité (le premier groupe qui correspond gagne).
//
// Invariants du fichier :
//   • Le champ de requête garde SON texte en local et ne le propage qu'après
//     une pause de frappe (500 ms), à Entrée ou à la sortie du champ : chaque
//     propagation écrit les préférences (et les répliquent dans le coffre) et
//     ré-évalue le groupe — pas à chaque touche. L'évaluation elle-même se
//     fait hors du rendu, par tranches (GraphView + fillGroupMatchCache).
//   • Le texte local n'est écrasé par la valeur reçue que si elle vient
//     d'AILLEURS (synchro, autre appareil), jamais par l'écho de sa propre
//     propagation (sinon la frappe en cours serait rognée).
//   • « Options de recherche » (⚙, comme Obsidian) : liste des opérateurs
//     (path:, file:, tag:, line:, section:, [propriété]) et, parmi les tags
//     et propriétés qui existent dans les notes lues, des pastilles qui
//     insèrent `tag:…` / `[propriété]` dans la requête — on filtre par
//     propriétés sans rien connaître de la syntaxe.
//   • SUGGESTIONS DE CHEMINS (lib/graph/pathSuggestions.ts) : dès que la
//     requête se termine par `path:`, la liste des dossiers du coffre
//     (nombre de notes) s'affiche sous le champ, filtrée au fil de la
//     frappe ; clic ou ↑/↓ + Entrée écrit `path:"…"` et applique le groupe
//     tout de suite (sans attendre la pause de frappe). Échap la ferme.
//
//////////////////////////////////////////////////////////////////////////////

const COMMIT_DELAY_MS = 500;
// Pastilles de suggestion affichées par catégorie (tags / propriétés).
const SUGGESTIONS_SHOWN = 12;

function GroupRow({
  group,
  index,
  total,
  depth,
  candidateParents,
  parentGroup,
  count,
  facets,
  folders,
  theme,
  onChange,
  onRemove,
  onMove,
}: {
  group: GraphGroup;
  index: number;
  total: number;
  depth: number;
  candidateParents: readonly GraphGroup[];
  parentGroup?: GraphGroup;
  count: number;
  facets: FacetIndex | undefined;
  folders: readonly FolderSuggestion[];
  theme: Theme;
  onChange: (patch: Partial<Pick<GraphGroup, 'query' | 'color' | 'shape' | 'hidden' | 'parentId'>>) => void;
  onRemove: () => void;
  onMove: (delta: number) => void;
}) {
  const [draft, setDraft] = useState(group.query);
  const [helpOpen, setHelpOpen] = useState(false);
  const [parentOpen, setParentOpen] = useState(false);
  const inputRef = useRef<TextInput>(null);
  const committed = useRef(group.query);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Le minuteur peut partir d'un rendu ancien : il passe par la DERNIÈRE
  // fonction reçue, sinon il écraserait un changement de couleur fait entre-temps.
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    if (group.query !== committed.current) {
      committed.current = group.query;
      setDraft(group.query);
    }
  }, [group.query]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  // Frappe (ou insertion depuis les options) : texte local tout de suite,
  // propagation après la pause de frappe.
  const edit = (text: string) => {
    setDraft(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => commit(text), COMMIT_DELAY_MS);
  };

  // Opérateur (`path:`) : à la suite de la requête ; pastille (`tag:perso`) :
  // remplace un opérateur resté vide.
  const insert = (token: string, operator = false) => {
    edit(operator ? insertSearchOperator(draft, token) : appendQueryToken(draft, token));
    inputRef.current?.focus();
  };

  // Suggestions de chemins : visibles tant que la requête finit par path:.
  // Requête déjà enregistrée : ses suggestions restent fermées tant qu'on ne
  // la modifie pas (sinon chaque groupe `path:` rouvrait la liste des dossiers).
  const [pathClosed, setPathClosed] = useState<string | null>(group.query);
  const [pathSel, setPathSel] = useState(0);
  const pathAt = pathQueryAt(draft);
  const pathPartial = pathAt ? pathAt.partial : null;
  const pathOptions = useMemo(() => (pathPartial === null ? [] : suggestPaths(folders, pathPartial)), [folders, pathPartial]);
  const pathOpen = pathAt !== null && pathOptions.length > 0 && pathClosed !== draft;
  const selected = Math.min(pathSel, Math.max(0, pathOptions.length - 1));
  const choosePath = (folder: string) => {
    const next = applyPathSuggestion(draft, folder);
    setDraft(next);
    setPathSel(0);
    // Chemin sans guillemets : `path:Perso` ressemble encore à une saisie.
    setPathClosed(next);
    commit(next);
    inputRef.current?.focus();
  };
  const onKeyPress = (ev: { nativeEvent: { key: string }; preventDefault?: () => void }) => {
    if (!pathOpen) return;
    const key = ev.nativeEvent.key;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      ev.preventDefault?.();
      const n = pathOptions.length;
      setPathSel((selected + (key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (key === 'Escape') {
      setPathClosed(draft);
    }
  };

  const commit = (text: string) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (text === committed.current) return;
    committed.current = text;
    onChangeRef.current({ query: text });
  };

  return (
    <View
      style={[
        { gap: 4 },
        depth > 0 && {
          marginLeft: Math.min(depth, 4) * 14,
          paddingLeft: 8,
          borderLeftWidth: 2,
          borderLeftColor: parentGroup?.color ?? theme.border,
        },
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {depth > 0 && <Text style={{ color: parentGroup?.color ?? theme.textMuted, fontSize: 12 }}>↳</Text>}
        <TextInput
          ref={inputRef}
          value={draft}
          onChangeText={edit}
          onBlur={() => commit(draft)}
          onKeyPress={onKeyPress}
          onSubmitEditing={() => {
            if (pathOpen && pathOptions[selected]) choosePath(pathOptions[selected].path);
            else commit(draft);
          }}
          placeholder="Entrer une requête…"
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel={`Requête du groupe ${index + 1}`}
          style={[styles.input, { color: theme.text, borderColor: theme.border, opacity: group.hidden ? 0.55 : 1 }]}
        />
        <Pressable
          onPress={() => setHelpOpen((open) => !open)}
          accessibilityRole="button"
          accessibilityLabel={`Options de recherche du groupe ${index + 1}`}
          accessibilityState={{ expanded: helpOpen }}
          hitSlop={6}
          style={[styles.iconButton, helpOpen && { backgroundColor: `${theme.accent}33`, borderRadius: 6 }]}
        >
          <Text style={{ color: helpOpen ? theme.accent : theme.textMuted, fontSize: 14 }}>⚙</Text>
        </Pressable>
        <Pressable
          onPress={() => onChange({ hidden: group.hidden ? undefined : true })}
          accessibilityRole="button"
          accessibilityLabel={group.hidden ? `Afficher le groupe ${index + 1}` : `Masquer le groupe ${index + 1}`}
          accessibilityState={{ selected: Boolean(group.hidden) }}
          hitSlop={6}
          style={[styles.iconButton, group.hidden && { backgroundColor: `${theme.accent}33`, borderRadius: 6 }]}
        >
          <Text style={{ color: group.hidden ? theme.accent : theme.textMuted, fontSize: 13, opacity: group.hidden ? 0.7 : 1 }}>
            {group.hidden ? '◌' : '👁'}
          </Text>
        </Pressable>
        <ColorField
          compact
          label={`Couleur du groupe ${index + 1}`}
          value={group.color}
          presets={GRAPH_GROUP_COLORS}
          onValueChange={(hex) => onChange({ color: hex })}
          theme={theme}
        />
        <Pressable
          onPress={onRemove}
          accessibilityRole="button"
          accessibilityLabel={`Supprimer le groupe ${index + 1}`}
          hitSlop={6}
          style={styles.iconButton}
        >
          <Text style={{ color: theme.textMuted, fontSize: 14 }}>✕</Text>
        </Pressable>
      </View>
      {pathOpen && (
        <View
          accessibilityRole="list"
          accessibilityLabel={`Chemins suggérés pour le groupe ${index + 1}`}
          style={[styles.help, { borderColor: theme.border }]}
        >
          <Text style={{ color: theme.textMuted, fontSize: 11, fontWeight: '600' }}>Dossiers du coffre</Text>
          {pathOptions.map((f, i) => (
            <Pressable
              key={f.path}
              onPress={() => choosePath(f.path)}
              onHoverIn={() => setPathSel(i)}
              accessibilityRole="button"
              accessibilityLabel={`Choisir le chemin ${f.path}`}
              accessibilityState={{ selected: i === selected }}
              style={[styles.pathRow, i === selected && { backgroundColor: `${theme.accent}33` }]}
            >
              <Text numberOfLines={1} style={{ color: theme.text, fontSize: 12, flex: 1 }}>
                📁 {f.path}
              </Text>
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                {f.count} note{f.count > 1 ? 's' : ''}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      {helpOpen && <QueryHelp facets={facets} onInsert={insert} theme={theme} />}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 2 }}>
        <Text style={{ color: theme.textMuted, fontSize: 11 }}>Forme</Text>
        <ShapePicker
          value={group.shape ?? null}
          onChange={(shape) => onChange({ shape: shape ?? undefined })}
          theme={theme}
          label={`Forme du groupe ${index + 1}`}
          defaultLabel="Défaut"
        />
      </View>
      {(candidateParents.length > 0 || Boolean(group.parentId)) && (
        <View style={{ gap: 4, paddingLeft: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={{ color: theme.textMuted, fontSize: 11 }}>Dans</Text>
            <Pressable
              onPress={() => setParentOpen((open) => !open)}
              accessibilityRole="button"
              accessibilityLabel={`Groupe parent du groupe ${index + 1}`}
              accessibilityState={{ expanded: parentOpen }}
              style={[styles.chip, { borderColor: group.parentId ? theme.accent : theme.border, flexDirection: 'row', alignItems: 'center', gap: 5 }]}
            >
              {parentGroup && (
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: parentGroup.color }} />
              )}
              <Text numberOfLines={1} style={{ color: theme.text, fontSize: 11, maxWidth: 160 }}>
                {parentGroup ? parentGroup.query.trim() || 'Groupe sans requête' : 'Auto (imbrication libre)'}
              </Text>
              <Text style={{ color: theme.textMuted, fontSize: 10 }}>{parentOpen ? '▲' : '▼'}</Text>
            </Pressable>
          </View>
          {parentOpen && (
            <View style={[styles.chips, { paddingLeft: 32 }]}>
              <Pressable
                onPress={() => {
                  onChange({ parentId: undefined });
                  setParentOpen(false);
                }}
                accessibilityRole="button"
                style={[
                  styles.chip,
                  {
                    borderColor: !group.parentId ? theme.accent : theme.border,
                    backgroundColor: !group.parentId ? `${theme.accent}22` : 'transparent',
                  },
                ]}
              >
                <Text style={{ color: theme.text, fontSize: 11 }}>Auto (aucun parent forcé)</Text>
              </Pressable>
              {candidateParents.map((cand) => {
                const active = group.parentId === cand.id;
                return (
                  <Pressable
                    key={cand.id}
                    onPress={() => {
                      onChange({ parentId: cand.id });
                      setParentOpen(false);
                    }}
                    accessibilityRole="button"
                    style={[
                      styles.chip,
                      {
                        borderColor: active ? theme.accent : theme.border,
                        backgroundColor: active ? `${theme.accent}22` : 'transparent',
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 5,
                      },
                    ]}
                  >
                    <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: cand.color }} />
                    <Text numberOfLines={1} style={{ color: theme.text, fontSize: 11, maxWidth: 140 }}>
                      {cand.query.trim() || 'Groupe sans requête'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 2 }}>
        <Pressable
          onPress={() => onMove(-1)}
          disabled={index === 0}
          accessibilityRole="button"
          accessibilityLabel={`Remonter le groupe ${index + 1}`}
          hitSlop={6}
          style={{ opacity: index === 0 ? 0.3 : 1 }}
        >
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>▲</Text>
        </Pressable>
        <Pressable
          onPress={() => onMove(1)}
          disabled={index === total - 1}
          accessibilityRole="button"
          accessibilityLabel={`Descendre le groupe ${index + 1}`}
          hitSlop={6}
          style={{ opacity: index === total - 1 ? 0.3 : 1 }}
        >
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>▼</Text>
        </Pressable>
        <Text style={{ color: theme.textMuted, fontSize: 11 }}>
          {group.query.trim() ? `${count} fichier${count > 1 ? 's' : ''}${group.hidden ? ' · masqué' : ''}` : group.hidden ? 'requête vide · masqué' : 'requête vide'}
        </Text>
      </View>
    </View>
  );
}

// Aide à la requête : opérateurs + tags / propriétés existants (un appui
// insère le morceau de requête correspondant).
function QueryHelp({ facets, onInsert, theme }: { facets: FacetIndex | undefined; onInsert: (token: string, operator?: boolean) => void; theme: Theme }) {
  const tags = (facets?.tags ?? []).slice(0, SUGGESTIONS_SHOWN);
  const props = (facets?.props ?? []).slice(0, SUGGESTIONS_SHOWN);
  const chip = (key: string, label: string, token: string, a11y: string) => (
    <Pressable
      key={key}
      onPress={() => onInsert(token)}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      style={[styles.chip, { borderColor: theme.border }]}
    >
      <Text style={{ color: theme.text, fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={[styles.help, { borderColor: theme.border }]}>
      <Text style={{ color: theme.textMuted, fontSize: 11, fontWeight: '600' }}>Options de recherche</Text>
      {SEARCH_OPERATOR_HINTS.map((op) => (
        <Pressable
          key={op.token}
          onPress={() => onInsert(op.insert, true)}
          accessibilityRole="button"
          accessibilityLabel={`Insérer ${op.token}`}
          style={{ flexDirection: 'row', gap: 8, paddingVertical: 2 }}
        >
          <Text style={{ color: theme.accent, fontSize: 12, fontWeight: '600', minWidth: 78 }}>{op.token}</Text>
          <Text style={{ color: theme.textMuted, fontSize: 12, flex: 1 }}>{op.hint}</Text>
        </Pressable>
      ))}
      {tags.length > 0 && (
        <>
          <Text style={{ color: theme.textMuted, fontSize: 11, marginTop: 4 }}>Tags des notes</Text>
          <View style={styles.chips}>
            {tags.map((t) => chip(`t:${t.name}`, `#${t.name} · ${t.count}`, tagQueryToken(t.name), `Insérer tag:${t.name}`))}
          </View>
        </>
      )}
      {props.length > 0 && (
        <>
          <Text style={{ color: theme.textMuted, fontSize: 11, marginTop: 4 }}>Propriétés des notes</Text>
          <View style={styles.chips}>
            {props.map((p) => chip(`p:${p.key}`, `${p.label} · ${p.count}`, propertyQueryToken(p.label), `Insérer la propriété ${p.label}`))}
          </View>
        </>
      )}
      <Text style={{ color: theme.textMuted, fontSize: 11, marginTop: 4 }}>
        {'Exemples : path:"Personnages" · tag:perso · [statut:brouillon] · tag:perso -path:Brouillons · lieu OR ville'}
      </Text>
    </View>
  );
}

export function GraphGroupsEditor({
  groups,
  counts,
  facets,
  folders = [],
  onChange,
  theme,
  hideTitle = false,
}: {
  groups: GraphGroup[];
  // Nœuds dont le groupe de même rang est le premier gagnant.
  counts: number[];
  // Tags et propriétés des notes lues (suggestions de requête), si connus.
  facets?: FacetIndex;
  // Dossiers du coffre et nombre de notes (suggestions de `path:`).
  folders?: readonly FolderSuggestion[];
  onChange: (groups: GraphGroup[]) => void;
  theme: Theme;
  // Titre masqué quand un en-tête de section le porte déjà.
  hideTitle?: boolean;
}) {
  return (
    <View style={{ gap: 10 }}>
      {!hideTitle && <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600' }}>Groupes</Text>}
      {groups.length === 0 && (
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>
          Colore les fichiers qui correspondent à une requête (path:, file:, tag:, [propriété]…). Le premier groupe qui correspond l’emporte.
        </Text>
      )}
      {orderedGroupDisplayEntries(groups).map(({ index, depth }) => {
        const group = groups[index];
        const parentGroup = group.parentId ? groups.find((g) => g.id === group.parentId) : undefined;
        const candidateParents = groups.filter((cand) => cand.id !== group.id && !wouldCreateGroupCycle(groups, group.id, cand.id));
        return (
          <GroupRow
            key={group.id}
            group={group}
            index={index}
            total={groups.length}
            depth={depth}
            candidateParents={candidateParents}
            parentGroup={parentGroup}
            count={counts[index] ?? 0}
            facets={facets}
            folders={folders}
            theme={theme}
            onChange={(patch) =>
              onChange(sanitizeGroupParentIds(groups.map((g) => (g.id === group.id ? { ...g, ...patch } : g))))
            }
            onRemove={() => {
              const next = groups
                .filter((g) => g.id !== group.id)
                .map((g) => (g.parentId === group.id ? { ...g, parentId: group.parentId } : g));
              onChange(sanitizeGroupParentIds(next));
            }}
            onMove={(delta) => onChange(moveGraphGroup(groups, index, delta))}
          />
        );
      })}
      <Pressable
        onPress={() => onChange([...groups, createGraphGroup(groups)])}
        disabled={groups.length >= MAX_GRAPH_GROUPS}
        accessibilityRole="button"
        style={[styles.addButton, { backgroundColor: theme.accent, opacity: groups.length >= MAX_GRAPH_GROUPS ? 0.5 : 1 }]}
      >
        <Text style={{ color: '#ffffff', fontSize: 13, fontWeight: '600' }}>Nouveau groupe</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  input: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
    fontSize: 13,
  },
  help: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    gap: 2,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  pathRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
    paddingHorizontal: 6,
    borderRadius: 6,
  },
  iconButton: {
    width: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addButton: {
    alignSelf: 'flex-start',
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 14,
  },
});
