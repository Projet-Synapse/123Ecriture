import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';

import {
  isSearchResultOpenable,
  SEARCH_MATCH_LABEL,
  SEARCH_RESULT_ICON,
  searchResultKey,
  splitMatchSegments,
} from '../../lib/notes/searchResults';
import { errorMessage } from '../../lib/errorMessage';
import { nameHitToResult, rangesToSegments, searchNames, type NameHit } from '../../lib/search/nameSearch';
import { insertSearchOperator, SEARCH_OPERATOR_HINTS } from '../../lib/search/queryParser';
import { useDebouncedValue, useNameIndex } from '../../lib/search/useNameIndex';
import { useScrollIntoView } from '../../lib/ui/useScrollIntoView';
import { isFileResultKind } from '../../lib/ui/fileIcons';
import type { Theme } from '../../theme';
import { FileTypeIcon } from './FileIcons';

// ✒️ 123ECRITURE — components/vault/ExplorerSearch.tsx — recherche dans l'explorateur
//////////////////////////////////////////////////////////////////////////////
//
// Champ de recherche en tête du panneau explorateur (plus de boîte qui
// bloque la vue). DEUX modes :
//
//   • « Noms » (par défaut) — recherche par LETTRES sur le nom et le chemin
//     des fichiers (lib/search/nameSearch.ts) : « drgn » trouve « Dragon ».
//     Insensible à la casse, aux accents et aux apostrophes. Instantanée :
//     index des noms en mémoire (tiré de l'arborescence déjà chargée),
//     débounce court, liste plafonnée (« Afficher plus »), JAMAIS de lecture
//     du contenu des notes.
//
//   • « Contenu » (bouton explicite) — recherche avancée façon Obsidian
//     (lib/search/queryParser.ts : "phrase", -exclusion, OR, path:, file:,
//     tag:, line:, section:, [propriété]) dans le texte des notes, avec
//     extraits surlignés et bouton Aa (casse). Elle tourne HORS du fil de
//     l'interface (process main sur desktop ; par tranches sur Android),
//     est ANNULÉE par la frappe suivante ou en quittant le mode, et ses
//     résultats sont plafonnés.
//
// Pourquoi deux modes : avant la v0.5.6, CHAQUE frappe lançait la recherche
// de contenu sur tout le coffre et affichait tous les résultats d'un coup
// (voir docs/RECHERCHE.md) — l'application se figeait.
//
//////////////////////////////////////////////////////////////////////////////

// Noms : l'index est en mémoire, la recherche prend quelques ms ; un court
// délai évite seulement de recalculer à chaque lettre d'une frappe rapide.
const NAME_DEBOUNCE_MS = 60;
// Contenu : lecture/analyse des notes — on attend la fin de la frappe.
const CONTENT_DEBOUNCE_MS = 350;
const CONTENT_MIN_CHARS = 2;
// Lignes affichées d'emblée, puis par paquets via « Afficher plus ».
const INITIAL_ROWS = 50;
const MORE_ROWS = 100;
// Nombre maximal de résultats de contenu demandés au moteur.
const CONTENT_RESULT_LIMIT = 300;

type SearchMode = 'names' | 'content';

type Props = {
  theme: Theme;
  // Arborescence du coffre déjà chargée par l'écran Notes : source de l'index
  // des noms (aucun accès disque, toujours à jour).
  tree: readonly VaultTreeNode[];
  onOpenResult: (result: SearchResult) => void;
  onClose: () => void;
  // true dès qu'une requête est en cours (le parent peut masquer l'arbre).
  onHasQueryChange?: (hasQuery: boolean) => void;
};

type Segment = { text: string; isMatch: boolean };

// Une ligne de résultat, quel que soit le mode.
type Row = {
  result: SearchResult;
  // Mode « Noms » : titre déjà découpé, et dossier parent (sous-titre).
  titleSegments?: Segment[];
  folder?: string;
  folderSegments?: Segment[];
};

function Highlighted({
  segments,
  theme,
  style,
  numberOfLines,
}: {
  segments: Segment[];
  theme: Theme;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
}) {
  return (
    <Text style={style} numberOfLines={numberOfLines}>
      {segments.map((segment, i) =>
        segment.isMatch ? (
          <Text key={i} style={[styles.matched, { backgroundColor: `${theme.accent}33` }]}>
            {segment.text}
          </Text>
        ) : (
          <Text key={i}>{segment.text}</Text>
        ),
      )}
    </Text>
  );
}

function HighlightedText({
  text,
  needles,
  query,
  caseSensitive,
  theme,
  style,
  numberOfLines,
}: {
  text: string;
  needles?: string[];
  query: string;
  caseSensitive: boolean;
  theme: Theme;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
}) {
  const parts = needles && needles.length > 0 ? needles : query;
  return (
    <Highlighted
      segments={splitMatchSegments(text, parts, { caseSensitive })}
      theme={theme}
      style={style}
      numberOfLines={numberOfLines}
    />
  );
}

function rowFromNameHit(hit: NameHit): Row {
  const result = nameHitToResult(hit);
  const slash = hit.entry.relPath.lastIndexOf('/');
  const folder = slash === -1 ? '' : hit.entry.relPath.slice(0, slash);
  return {
    result,
    titleSegments: rangesToSegments(hit.entry.name, hit.nameRanges),
    folder,
    folderSegments: folder ? rangesToSegments(folder, hit.folderRanges) : undefined,
  };
}

export function ExplorerSearch({ theme, tree, onOpenResult, onClose, onHasQueryChange }: Props) {
  const searchBridge = typeof window !== 'undefined' ? window.search : undefined;
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<SearchMode>('names');
  // Résultat de contenu + la requête exacte qui l'a produit : « en cours »
  // = la requête demandée n'est pas encore celle des résultats (dérivé, pas
  // de setState synchrone dans l'effet de lancement).
  const [content, setContent] = useState<{ key: string; results: SearchResult[]; error: string | null }>({
    key: '',
    results: [],
    error: null,
  });
  const contentResults = content.results;
  const error = content.error;
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  // Nombre de lignes affichées (réinitialisé à chaque nouvelle requête/mode).
  const [shown, setShown] = useState({ key: '', count: INITIAL_ROWS });
  const inputRef = useRef<TextInput>(null);
  const searchSeq = useRef(0);
  const { scrollRef, recordItemLayout, handleListLayout, handleListScroll, ensureVisible } = useScrollIntoView();
  const trimmed = query.trim();
  const hasQuery = Boolean(trimmed);

  const nameIndex = useNameIndex(tree);
  const debouncedNameQuery = useDebouncedValue(query, NAME_DEBOUNCE_MS);
  const debouncedContentQuery = useDebouncedValue(query, CONTENT_DEBOUNCE_MS);

  const contentReady = mode === 'content' && trimmed.length >= CONTENT_MIN_CHARS;
  const loading = contentReady && content.key !== `${trimmed}|${caseSensitive}`;
  const rowsKey = `${mode}:${mode === 'names' ? debouncedNameQuery : debouncedContentQuery}:${caseSensitive}`;
  const shownCount = shown.key === rowsKey ? shown.count : INITIAL_ROWS;

  useEffect(() => {
    onHasQueryChange?.(hasQuery);
  }, [hasQuery, onHasQueryChange]);

  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, []);

  // Quitter le champ (fermeture, changement de mode) annule toute recherche
  // de contenu encore en cours côté moteur.
  useEffect(
    () => () => {
      searchSeq.current += 1;
      void searchBridge?.cancel?.();
    },
    [searchBridge],
  );

  //////// Mode « Contenu » : recherche avancée, hors fil UI, annulable ////////

  useEffect(() => {
    if (!searchBridge || mode !== 'content' || !contentReady || debouncedContentQuery.trim() !== trimmed) {
      // Requête effacée / mode quitté : invalide et annule la recherche en vol.
      if (mode !== 'content' || !contentReady) {
        searchSeq.current += 1;
        void searchBridge?.cancel?.();
      }
      return;
    }
    searchSeq.current += 1;
    const seq = searchSeq.current;
    // Les résultats précédents restent affichés pendant la recherche (pas de
    // clignotement de la liste à chaque frappe).
    const key = `${debouncedContentQuery.trim()}|${caseSensitive}`;
    void searchBridge
      .run(debouncedContentQuery, { caseSensitive, limit: CONTENT_RESULT_LIMIT + 1 })
      .then((found) => {
        if (seq === searchSeq.current) setContent({ key, results: found, error: null });
      })
      .catch((err) => {
        if (seq === searchSeq.current) setContent({ key, results: [], error: errorMessage(err) });
      });
    // `trimmed` volontairement hors dépendances : on ne lance que sur la valeur retardée.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedContentQuery, caseSensitive, searchBridge, mode, contentReady]);

  //////// Lignes affichées ////////////////////////////////////////////////////

  const nameSearch = useMemo(
    () =>
      mode === 'names'
        ? searchNames(nameIndex, debouncedNameQuery, { limit: shownCount })
        : { hits: [] as NameHit[], total: 0 },
    [mode, nameIndex, debouncedNameQuery, shownCount],
  );

  const rows = useMemo<Row[]>(() => {
    if (!hasQuery) return [];
    if (mode === 'names') return nameSearch.hits.map(rowFromNameHit);
    return contentResults.slice(0, Math.min(shownCount, CONTENT_RESULT_LIMIT)).map((result) => ({ result }));
  }, [hasQuery, mode, nameSearch, contentResults, shownCount]);

  const totalCount = mode === 'names' ? nameSearch.total : Math.min(contentResults.length, CONTENT_RESULT_LIMIT);
  const contentTruncated = mode === 'content' && contentResults.length > CONTENT_RESULT_LIMIT;
  const remaining = Math.max(0, totalCount - rows.length);

  const [lastRowsKey, setLastRowsKey] = useState(rowsKey);
  const rowsSignature = `${rowsKey}:${totalCount}`;
  if (lastRowsKey !== rowsSignature) {
    setLastRowsKey(rowsSignature);
    if (selectedIndex !== 0) setSelectedIndex(0);
  }

  const showMore = () => setShown({ key: rowsKey, count: shownCount + MORE_ROWS });

  const openResult = (result: SearchResult | undefined) => {
    if (result && isSearchResultOpenable(result.kind)) onOpenResult(result);
  };

  const switchMode = (next: SearchMode) => {
    setMode(next);
    setOptionsOpen(false);
    setSelectedIndex(0);
    inputRef.current?.focus();
  };

  const insertOperator = (insert: string) => {
    // Les opérateurs n'existent qu'en recherche dans le contenu.
    setMode('content');
    setQuery((current) => insertSearchOperator(current, insert));
    setOptionsOpen(false);
    inputRef.current?.focus();
  };

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const inEditable = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // Échap ferme la recherche sauf si l'utilisateur tape déjà dans
        // un autre champ (éditeur) — la croix reste disponible.
        if (event.defaultPrevented) return;
        if (!inputFocused && !optionsOpen && inEditable(event.target)) return;
        event.preventDefault();
        if (optionsOpen) setOptionsOpen(false);
        else onClose();
        return;
      }
      if (!inputFocused && !optionsOpen) return;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        const next = Math.min(rows.length - 1, selectedIndex + 1);
        setSelectedIndex(next);
        ensureVisible(next);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        const next = Math.max(0, selectedIndex - 1);
        setSelectedIndex(next);
        ensureVisible(next);
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        // Ctrl/Cmd + Entrée : relance la même requête dans le contenu des notes.
        if ((event.ctrlKey || event.metaKey) && mode === 'names' && hasQuery) switchMode('content');
        else openResult(rows[selectedIndex]?.result);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, selectedIndex, optionsOpen, onClose, inputFocused, mode, hasQuery]);

  const showOptions = optionsOpen;

  const fieldBorder = inputFocused || optionsOpen ? theme.accent : theme.border;
  const fieldBg = theme.background;
  const panelBg = theme.surface;
  const popoverBg = theme.background;
  const contentMode = mode === 'content';

  return (
    <View style={[styles.root, { backgroundColor: panelBg }]}>
      <View style={styles.bar}>
        <View
          style={[
            styles.field,
            {
              backgroundColor: fieldBg,
              borderColor: fieldBorder,
            },
          ]}
        >
          <TextInput
            ref={inputRef}
            autoFocus
            value={query}
            onChangeText={(text) => {
              setQuery(text);
              if (text.trim()) setOptionsOpen(false);
            }}
            onFocus={() => {
              setInputFocused(true);
              if (!query.trim()) setOptionsOpen(true);
            }}
            onBlur={() => setInputFocused(false)}
            onSubmitEditing={() => openResult(rows[selectedIndex]?.result)}
            placeholder={contentMode ? 'Chercher dans le contenu des notes' : 'Nom du fichier (quelques lettres)'}
            placeholderTextColor={theme.textMuted}
            accessibilityLabel="Recherche dans le coffre"
            style={[
              styles.input,
              { color: theme.text },
              Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : null,
            ]}
          />
          <Pressable
            onPress={() => switchMode(contentMode ? 'names' : 'content')}
            accessibilityLabel="Chercher dans le contenu des notes"
            accessibilityState={{ selected: contentMode }}
            style={[styles.modeBtn, contentMode && { backgroundColor: `${theme.accent}33` }]}
          >
            <Text style={{ color: contentMode ? theme.accent : theme.text, fontWeight: '600', fontSize: 12 }}>Contenu</Text>
          </Pressable>
          {contentMode && (
            <Pressable
              onPress={() => setCaseSensitive((v) => !v)}
              accessibilityLabel="Respecter la casse"
              accessibilityState={{ selected: caseSensitive }}
              style={[styles.iconBtn, caseSensitive && { backgroundColor: `${theme.accent}33` }]}
            >
              <Text style={{ color: caseSensitive ? theme.accent : theme.text, fontWeight: '700', fontSize: 13 }}>Aa</Text>
            </Pressable>
          )}
          <Pressable
            onPress={() => setOptionsOpen((o) => !o)}
            accessibilityLabel="Options de recherche"
            style={[styles.iconBtn, optionsOpen && { backgroundColor: `${theme.accent}33` }]}
          >
            <Text style={{ color: optionsOpen ? theme.accent : theme.text }}>⚙</Text>
          </Pressable>
        </View>
        <Pressable onPress={onClose} accessibilityLabel="Fermer la recherche" style={styles.iconBtn}>
          <Text style={{ color: theme.textMuted, fontSize: 16 }}>✕</Text>
        </Pressable>
      </View>

      {showOptions && (
        <View
          style={[
            styles.options,
            {
              backgroundColor: popoverBg,
              borderColor: theme.border,
              // Ombre web : le popover doit passer AU-DESSUS de tout reste
              // d'arbre (z-index + fond opaque, jamais theme.surface du
              // panneau qui se confondait avec l'arborescence).
              ...(Platform.OS === 'web'
                ? { boxShadow: '0 8px 24px rgba(0, 0, 0, 0.22)' }
                : {
                    shadowColor: '#000',
                    shadowOffset: { width: 0, height: 4 },
                    shadowOpacity: 0.22,
                    shadowRadius: 10,
                    elevation: 8,
                  }),
            },
          ]}
        >
          {contentMode ? (
            <>
              <Text style={[styles.optionsTitle, { color: theme.textMuted }]}>Recherche dans le contenu</Text>
              {SEARCH_OPERATOR_HINTS.map((op) => (
                <Pressable
                  key={op.token}
                  onPress={() => insertOperator(op.insert)}
                  style={styles.optionRow}
                  accessibilityLabel={`Insérer ${op.token}`}
                >
                  <Text style={[styles.optionToken, { color: theme.accent }]}>{op.token}</Text>
                  <Text style={[styles.optionHint, { color: theme.textMuted }]}>{op.hint}</Text>
                </Pressable>
              ))}
              <Pressable onPress={() => switchMode('names')} style={styles.optionRow} accessibilityLabel="Revenir à la recherche par nom">
                <Text style={[styles.optionToken, { color: theme.accent }]}>Noms</Text>
                <Text style={[styles.optionHint, { color: theme.textMuted }]}>
                  retour à la recherche par nom de fichier (instantanée)
                </Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={[styles.optionsTitle, { color: theme.textMuted }]}>Recherche par nom</Text>
              <Text style={[styles.optionHint, { color: theme.textMuted }]}>
                Tapez quelques lettres du nom ou du dossier : « gdx » trouve « Guide d’expertise ». Casse, accents et
                apostrophes sont ignorés.
              </Text>
              <Pressable onPress={() => switchMode('content')} style={styles.optionRow} accessibilityLabel="Chercher dans le contenu des notes">
                <Text style={[styles.optionToken, { color: theme.accent }]}>Contenu</Text>
                <Text style={[styles.optionHint, { color: theme.textMuted }]}>
                  chercher dans le texte des notes, avec opérateurs (path:, tag:, {'"phrase"'}, -exclusion…)
                </Text>
              </Pressable>
            </>
          )}
        </View>
      )}

      {hasQuery && (
        <ScrollView
          ref={scrollRef}
          onLayout={(event) => handleListLayout(event)}
          onScroll={(event) => handleListScroll(event)}
          style={styles.results}
          keyboardShouldPersistTaps="handled"
        >
          {contentMode && !contentReady && (
            <Text style={[styles.muted, { color: theme.textMuted }]}>
              Tapez au moins {CONTENT_MIN_CHARS} caractères pour chercher dans le contenu.
            </Text>
          )}
          {contentMode && contentReady && loading && (
            <View style={styles.statusRow}>
              <ActivityIndicator size="small" color={theme.accent} />
              <Text style={{ color: theme.textMuted }}>Recherche dans le contenu…</Text>
            </View>
          )}
          {contentMode && contentReady && error && <Text style={[styles.error, { color: theme.danger }]}>⚠️ {error}</Text>}
          {(!contentMode || contentReady) && !error && !loading && totalCount === 0 && (
            <Text style={[styles.muted, { color: theme.textMuted }]}>
              {contentMode ? 'Aucun résultat.' : 'Aucun nom de fichier ne correspond.'}
            </Text>
          )}
          {(!contentMode || contentReady) && !error && totalCount > 0 && (
            <Text style={[styles.resultCount, { color: theme.textMuted }]}>
              {contentTruncated ? `${CONTENT_RESULT_LIMIT}+` : totalCount} fichier{totalCount > 1 ? 's' : ''}
              {contentTruncated ? ' — précisez la recherche pour affiner' : ''}
            </Text>
          )}
          {!contentMode && trimmed.length >= CONTENT_MIN_CHARS && (
            <Pressable
              onPress={() => switchMode('content')}
              style={styles.switchLink}
              accessibilityLabel="Chercher dans le contenu des notes"
            >
              <Text style={{ color: theme.accent, fontSize: 13 }} numberOfLines={1}>
                🔎 Chercher « {trimmed} » dans le contenu des notes
              </Text>
            </Pressable>
          )}
          {rows.map((row, index) => {
            const { result } = row;
            const isOpenable = isSearchResultOpenable(result.kind);
            const isSelected = index === selectedIndex;
            const count = result.matchCount ?? 0;
            return (
              <Pressable
                key={searchResultKey(result)}
                onLayout={(event) => recordItemLayout(index, event)}
                onPress={isOpenable ? () => onOpenResult(result) : undefined}
                style={[
                  styles.result,
                  { borderColor: theme.border },
                  !isOpenable && styles.resultDisabled,
                  isSelected && { backgroundColor: `${theme.accent}22` },
                ]}
              >
                {isFileResultKind(result.kind) ? (
                  <View style={styles.resultIconBox}>
                    <FileTypeIcon kind={result.kind} relPath={result.relPath} size={16} />
                  </View>
                ) : (
                  <Text style={styles.resultIcon}>{SEARCH_RESULT_ICON[result.kind]}</Text>
                )}
                <View style={styles.resultBody}>
                  {row.titleSegments ? (
                    <Highlighted segments={row.titleSegments} theme={theme} numberOfLines={1} style={{ color: theme.text }} />
                  ) : (
                    <HighlightedText
                      text={result.name}
                      needles={result.needles}
                      query={query}
                      caseSensitive={caseSensitive}
                      theme={theme}
                      numberOfLines={1}
                      style={{ color: theme.text }}
                    />
                  )}
                  {row.folder && row.folderSegments ? (
                    <Highlighted
                      segments={row.folderSegments}
                      theme={theme}
                      numberOfLines={1}
                      style={[styles.folderPath, { color: theme.textMuted }]}
                    />
                  ) : null}
                  {result.snippet ? (
                    <HighlightedText
                      text={result.snippet}
                      needles={result.needles}
                      query={query}
                      caseSensitive={caseSensitive}
                      theme={theme}
                      numberOfLines={2}
                      style={[styles.snippet, { color: theme.textMuted }]}
                    />
                  ) : null}
                </View>
                {contentMode && (
                  <View style={styles.meta}>
                    {count > 0 && result.matchType === 'content' ? (
                      <Text style={[styles.matchType, { color: theme.textMuted }]}>
                        {count} correspondance{count > 1 ? 's' : ''}
                      </Text>
                    ) : (
                      <Text style={[styles.matchType, { color: theme.textMuted }]}>
                        {SEARCH_MATCH_LABEL[result.matchType]}
                      </Text>
                    )}
                  </View>
                )}
              </Pressable>
            );
          })}
          {remaining > 0 && (
            <Pressable onPress={showMore} style={styles.showMore} accessibilityLabel="Afficher plus de résultats">
              <Text style={{ color: theme.accent, fontSize: 13 }}>
                Afficher plus ({remaining} restant{remaining > 1 ? 's' : ''})
              </Text>
            </Pressable>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flexShrink: 1,
    flexGrow: 1,
    minHeight: 0,
    zIndex: 2,
    overflow: 'hidden',
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingTop: 8,
    paddingBottom: 6,
    gap: 4,
  },
  field: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
    borderWidth: 1,
    borderRadius: 8,
    paddingLeft: 4,
    paddingRight: 2,
  },
  input: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 7,
    paddingHorizontal: 8,
    minWidth: 0,
    // Evite le fond/contour natif qui laissait le champ se fondre dans
    // le panneau. Le contour web (outline) est retiré à part, le type
    // RN n'accepte pas outlineStyle: 'none'.
    backgroundColor: 'transparent',
  },
  iconBtn: {
    minWidth: 32,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
    paddingHorizontal: 6,
  },
  options: {
    marginHorizontal: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    gap: 2,
    zIndex: 4,
    overflow: 'hidden',
    maxWidth: '100%',
    alignSelf: 'stretch',
  },
  optionsTitle: {
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 4,
    textTransform: 'uppercase',
  },
  optionRow: {
    paddingVertical: 6,
    gap: 2,
    minWidth: 0,
    alignSelf: 'stretch',
  },
  optionToken: {
    fontSize: 13,
    fontWeight: '700',
    fontFamily: Platform.OS === 'web' ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : undefined,
  },
  optionHint: {
    fontSize: 11,
    lineHeight: 16,
    flexShrink: 1,
    minWidth: 0,
  },
  results: {
    flexGrow: 1,
    flexShrink: 1,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 8,
  },
  muted: {
    fontSize: 13,
    padding: 8,
  },
  resultCount: {
    fontSize: 12,
    paddingHorizontal: 8,
    paddingBottom: 4,
    paddingTop: 6,
  },
  matched: {
    fontWeight: '700',
  },
  modeBtn: {
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
    paddingHorizontal: 8,
  },
  switchLink: {
    paddingVertical: 8,
    paddingHorizontal: 8,
  },
  showMore: {
    alignItems: 'center',
    paddingVertical: 10,
  },
  folderPath: {
    fontSize: 11,
    marginTop: 1,
  },
  error: {
    padding: 8,
  },
  result: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
  },
  resultDisabled: {
    opacity: 0.5,
  },
  resultIconBox: {
    width: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultIcon: {
    fontSize: 16,
  },
  resultBody: {
    flex: 1,
    minWidth: 0,
  },
  snippet: {
    fontSize: 12,
    marginTop: 2,
  },
  meta: {
    maxWidth: 90,
    alignItems: 'flex-end',
  },
  matchType: {
    fontSize: 11,
    textAlign: 'right',
  },
});
