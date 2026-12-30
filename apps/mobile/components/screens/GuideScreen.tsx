import { useMemo, useRef, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';

import type { Theme } from '../../theme';


import {
  GUIDE_CHAPTERS,
  searchGuideChapters,
  type GuideBlock,
  type GuideChapter,
} from '../../lib/guide/guideContent';


function GuideFigure({ source, label }: { source: number; label: string }) {
  const [width, setWidth] = useState(0);
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ width: '100%' }}>
      <Image
        source={source}
        accessibilityLabel={label}
        resizeMode="contain"
        style={{ width: '100%', height: width > 0 ? Math.round(width * 759 / 1200) : 220 }}
      />
    </View>
  );
}

const GUIDE_IMAGES = {
  'explorateur-plus': require('../../assets/guide/explorateur-plus.webp'),
  'editeur-note': require('../../assets/guide/editeur-note.webp'),
  'vue-graphique': require('../../assets/guide/vue-graphique.webp'),
  canvas: require('../../assets/guide/canvas.webp'),
  cartographie: require('../../assets/guide/cartographie.webp'),
  'apercu-3d': require('../../assets/guide/apercu-3d.webp'),
  synchronisation: require('../../assets/guide/synchronisation.webp'),
  'mise-a-jour': require('../../assets/guide/mise-a-jour.webp'),
  parametres: require('../../assets/guide/parametres.webp'),
} as const;

// ✒️ 123ECRITURE — components/screens/GuideScreen.tsx — section « 📖 Guide »
//////////////////////////////////////////////////////////////////////////////
//
// Mode d'emploi intégré de 123Écriture : fonctionne 100 % hors ligne sur Web,
// Desktop et Android. Table des matières interactive, recherche simple et
// mise en avant du chapitre détaillé sur les Supertags.
//
//////////////////////////////////////////////////////////////////////////////

type Props = {
  theme: Theme;
};

export function GuideScreen({ theme }: Props) {
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>(GUIDE_CHAPTERS[0].id);
  const scrollRef = useRef<ScrollView | null>(null);
  const { width } = useWindowDimensions();
  const isWide = width >= 820;

  const filtered = useMemo(() => searchGuideChapters(GUIDE_CHAPTERS, query), [query]);

  const activeChapter: GuideChapter | null = useMemo(() => {
    if (filtered.length === 0) return null;
    return filtered.find((c) => c.id === selectedId) ?? filtered[0];
  }, [filtered, selectedId]);

  const activeIndex = activeChapter ? filtered.findIndex((c) => c.id === activeChapter.id) : -1;
  const prevChapter = activeIndex > 0 ? filtered[activeIndex - 1] : null;
  const nextChapter = activeIndex >= 0 && activeIndex < filtered.length - 1 ? filtered[activeIndex + 1] : null;

  const selectChapter = (id: string) => {
    setSelectedId(id);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  const accentSoft = `${theme.accent}18`;
  const accentBorder = `${theme.accent}55`;

  const renderBlock = (block: GuideBlock, idx: number) => {
    if (block.type === 'paragraph') {
      return (
        <Text key={idx} style={[styles.paragraph, { color: theme.text }]}>
          {block.text}
        </Text>
      );
    }
    if (block.type === 'subtitle') {
      return (
        <Text key={idx} style={[styles.subtitle, { color: theme.text, borderBottomColor: theme.border }]}>
          {block.text}
        </Text>
      );
    }
    if (block.type === 'bullets') {
      return (
        <View key={idx} style={styles.bulletList}>
          {block.items.map((item, i) => (
            <View key={i} style={styles.bulletRow}>
              <Text style={[styles.bulletDot, { color: theme.accent }]}>•</Text>
              <Text style={[styles.bulletText, { color: theme.text }]}>{item}</Text>
            </View>
          ))}
        </View>
      );
    }
    if (block.type === 'callout') {
      const prefix = block.tone === 'example' ? '💡 ' : block.tone === 'tip' ? '✨ ' : 'ℹ️ ';
      return (
        <View
          key={idx}
          style={[
            styles.callout,
            {
              backgroundColor: accentSoft,
              borderColor: accentBorder,
              borderLeftColor: theme.accent,
            },
          ]}
        >
          <Text style={[styles.calloutTitle, { color: theme.text }]}>
            {prefix}
            {block.title}
          </Text>
          <Text style={[styles.calloutText, { color: theme.text }]}>{block.text}</Text>
        </View>
      );
    }
    if (block.type === 'image') {
      return (
        <View key={idx} style={[styles.figure, { borderColor: theme.border, backgroundColor: theme.surface }]}>
          <GuideFigure source={GUIDE_IMAGES[block.src]} label={block.caption} />
          <Text style={[styles.figureCaption, { color: theme.textMuted }]}>{block.caption}</Text>
        </View>
      );
    }
    return (
      <View key={idx} style={[styles.table, { borderColor: theme.border, backgroundColor: theme.surface }]}>
        <View style={[styles.tableRow, styles.tableHeader, { borderBottomColor: theme.border, backgroundColor: accentSoft }]}>
          <Text style={[styles.tableCellLeft, styles.tableHeaderText, { color: theme.text }]}>{block.headers[0]}</Text>
          <Text style={[styles.tableCellRight, styles.tableHeaderText, { color: theme.text }]}>{block.headers[1]}</Text>
        </View>
        {block.rows.map((row, rIdx) => (
          <View
            key={rIdx}
            style={[
              styles.tableRow,
              rIdx < block.rows.length - 1 && { borderBottomWidth: 1, borderBottomColor: theme.border },
            ]}
          >
            <Text style={[styles.tableCellLeft, styles.tableKey, { color: theme.accent }]}>{row[0]}</Text>
            <Text style={[styles.tableCellRight, { color: theme.text }]}>{row[1]}</Text>
          </View>
        ))}
      </View>
    );
  };

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <View style={[styles.topBar, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
        <View style={styles.topTitleRow}>
          <View style={styles.titleBlock}>
            <Text style={[styles.title, { color: theme.text }]}>📖 Guide de 123Écriture</Text>
            <Text style={[styles.lead, { color: theme.textMuted }]}>
              Mode d’emploi complet hors ligne — coffres, éditeur, supertags, vue graphique et canvas.
            </Text>
          </View>
          <Pressable
            onPress={() => {
              setQuery('');
              selectChapter('supertags');
            }}
            accessibilityLabel="Aller au guide des Supertags"
            style={({ pressed }) => [
              styles.quickJump,
              {
                backgroundColor: activeChapter?.id === 'supertags' ? theme.accent : accentSoft,
                borderColor: accentBorder,
              },
              pressed && { opacity: 0.85 },
            ]}
          >
            <Text
              style={[
                styles.quickJumpText,
                { color: activeChapter?.id === 'supertags' ? '#fff' : theme.accent },
              ]}
            >
              ＃ Comprendre les Supertags
            </Text>
          </Pressable>
        </View>

        <View style={[styles.searchRow, { backgroundColor: theme.background, borderColor: theme.border }]}>
          <Text style={styles.searchIcon}>🔍</Text>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Rechercher dans le guide (ex. supertags, path:, flèches, canvas, mode sûr…)"
            placeholderTextColor={theme.textMuted}
            accessibilityLabel="Rechercher dans le guide"
            style={[styles.searchInput, { color: theme.text }]}
          />
          {query.trim().length > 0 ? (
            <Pressable onPress={() => setQuery('')} accessibilityLabel="Effacer la recherche" style={styles.clearBtn}>
              <Text style={{ color: theme.textMuted, fontSize: 13 }}>✕</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      <View style={[styles.body, isWide ? styles.bodyWide : styles.bodyStack]}>
        {isWide ? (
          <ScrollView
            style={[styles.tocSidebar, { backgroundColor: theme.surface, borderRightColor: theme.border }]}
            contentContainerStyle={styles.tocSidebarContent}
          >
            <Text style={[styles.tocHeading, { color: theme.textMuted }]}>
              TABLE DES MATIÈRES ({filtered.length})
            </Text>
            {filtered.map((ch) => {
              const active = activeChapter?.id === ch.id;
              return (
                <Pressable
                  key={ch.id}
                  onPress={() => selectChapter(ch.id)}
                  style={({ pressed }) => [
                    styles.tocItem,
                    active && { backgroundColor: accentSoft, borderColor: accentBorder },
                    pressed && !active && { backgroundColor: `${theme.accent}0f` },
                  ]}
                >
                  <Text style={styles.tocIcon}>{ch.icon}</Text>
                  <Text
                    style={[
                      styles.tocLabel,
                      { color: active ? theme.accent : theme.text },
                      active && styles.tocLabelActive,
                    ]}
                    numberOfLines={2}
                  >
                    {ch.shortTitle}
                  </Text>
                  {ch.featured ? (
                    <Text style={[styles.featuredDot, { color: theme.accent }]}>★</Text>
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={[styles.tocPillsBar, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}
            contentContainerStyle={styles.tocPillsContent}
          >
            {filtered.map((ch) => {
              const active = activeChapter?.id === ch.id;
              return (
                <Pressable
                  key={ch.id}
                  onPress={() => selectChapter(ch.id)}
                  style={[
                    styles.tocPill,
                    {
                      borderColor: active ? theme.accent : theme.border,
                      backgroundColor: active ? theme.accent : theme.background,
                    },
                  ]}
                >
                  <Text style={[styles.tocPillText, { color: active ? '#fff' : theme.text }]}>
                    {ch.icon} {ch.shortTitle}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        <ScrollView ref={scrollRef} style={styles.contentScroll} contentContainerStyle={styles.contentInner}>
          {activeChapter ? (
            <View style={styles.article}>
              <View style={[styles.chapterHeader, { borderBottomColor: theme.border }]}>
                <Text style={[styles.chapterTitle, { color: theme.text }]}>
                  {activeChapter.icon} {activeChapter.title}
                </Text>
                <Text style={[styles.chapterSummary, { color: theme.textMuted }]}>
                  {activeChapter.summary}
                </Text>
              </View>

              <View style={styles.blocks}>
                {activeChapter.blocks.map((block, idx) => renderBlock(block, idx))}
              </View>

              <View style={[styles.footerNav, { borderTopColor: theme.border }]}>
                {prevChapter ? (
                  <Pressable
                    onPress={() => selectChapter(prevChapter.id)}
                    style={[styles.navBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
                  >
                    <Text style={[styles.navBtnHint, { color: theme.textMuted }]}>← Précédent</Text>
                    <Text style={[styles.navBtnTitle, { color: theme.text }]} numberOfLines={1}>
                      {prevChapter.icon} {prevChapter.shortTitle}
                    </Text>
                  </Pressable>
                ) : (
                  <View style={styles.navBtnSpacer} />
                )}
                {nextChapter ? (
                  <Pressable
                    onPress={() => selectChapter(nextChapter.id)}
                    style={[styles.navBtn, styles.navBtnRight, { borderColor: theme.border, backgroundColor: theme.surface }]}
                  >
                    <Text style={[styles.navBtnHint, { color: theme.textMuted }]}>Suivant →</Text>
                    <Text style={[styles.navBtnTitle, { color: theme.text }]} numberOfLines={1}>
                      {nextChapter.icon} {nextChapter.shortTitle}
                    </Text>
                  </Pressable>
                ) : (
                  <View style={styles.navBtnSpacer} />
                )}
              </View>
            </View>
          ) : (
            <View style={styles.emptyState}>
              <Text style={[styles.emptyTitle, { color: theme.text }]}>
                Aucun chapitre ne correspond à « {query} »
              </Text>
              <Text style={[styles.emptySubtitle, { color: theme.textMuted }]}>
                Essaie un autre mot-clé (ex. supertags, flèches, canvas, frise, synchro).
              </Text>
            </View>
          )}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  topBar: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    gap: 10,
  },
  topTitleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  titleBlock: {
    flexShrink: 1,
    gap: 2,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
  },
  lead: {
    fontSize: 13,
  },
  quickJump: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  quickJumpText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 10,
    gap: 8,
  },
  searchIcon: {
    fontSize: 14,
  },
  searchInput: {
    flex: 1,
    fontSize: 13.5,
    paddingVertical: 7,
  },
  clearBtn: {
    padding: 4,
  },
  body: {
    flex: 1,
  },
  bodyWide: {
    flexDirection: 'row',
  },
  bodyStack: {
    flexDirection: 'column',
  },
  tocSidebar: {
    width: 245,
    maxWidth: 260,
    borderRightWidth: 1,
    flexGrow: 0,
    flexShrink: 0,
  },
  tocSidebarContent: {
    padding: 12,
    gap: 4,
  },
  tocHeading: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    paddingHorizontal: 8,
    paddingBottom: 6,
  },
  tocItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  tocIcon: {
    fontSize: 15,
    width: 20,
    textAlign: 'center',
  },
  tocLabel: {
    flex: 1,
    fontSize: 13,
  },
  tocLabelActive: {
    fontWeight: '600',
  },
  featuredDot: {
    fontSize: 11,
  },
  tocPillsBar: {
    flexGrow: 0,
    borderBottomWidth: 1,
  },
  tocPillsContent: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
  },
  tocPill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  tocPillText: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  contentScroll: {
    flex: 1,
  },
  contentInner: {
    padding: 20,
    paddingBottom: 40,
    alignItems: 'center',
  },
  article: {
    width: '100%',
    maxWidth: 780,
    gap: 16,
  },
  chapterHeader: {
    paddingBottom: 12,
    borderBottomWidth: 1,
    gap: 4,
  },
  chapterTitle: {
    fontSize: 22,
    fontWeight: '700',
  },
  chapterSummary: {
    fontSize: 14,
  },
  figure: {
    borderWidth: 1,
    borderRadius: 10,
    overflow: 'hidden',
    marginTop: 8,
    marginBottom: 8,
  },
  figureImage: {
    width: '100%',
    aspectRatio: 1200 / 759,
    backgroundColor: '#f4f1ea',
  },
  figureCaption: {
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  blocks: {
    gap: 12,
  },
  paragraph: {
    fontSize: 14.5,
    lineHeight: 22,
  },
  subtitle: {
    fontSize: 16,
    fontWeight: '700',
    marginTop: 8,
    paddingBottom: 4,
    borderBottomWidth: 1,
  },
  bulletList: {
    gap: 7,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  bulletDot: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
  },
  bulletText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 21,
  },
  callout: {
    borderWidth: 1,
    borderLeftWidth: 4,
    borderRadius: 9,
    padding: 12,
    gap: 4,
  },
  calloutTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  calloutText: {
    fontSize: 13.5,
    lineHeight: 20,
  },
  table: {
    borderWidth: 1,
    borderRadius: 9,
    overflow: 'hidden',
  },
  tableRow: {
    flexDirection: 'row',
    paddingVertical: 8,
    paddingHorizontal: 10,
    gap: 12,
  },
  tableHeader: {
    borderBottomWidth: 1,
  },
  tableHeaderText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  tableCellLeft: {
    width: '34%',
    fontSize: 13,
    lineHeight: 19,
  },
  tableCellRight: {
    flex: 1,
    fontSize: 13,
    lineHeight: 19,
  },
  tableKey: {
    fontWeight: '600',
  },
  footerNav: {
    marginTop: 14,
    paddingTop: 14,
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: 12,
  },
  navBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    padding: 11,
    gap: 2,
  },
  navBtnRight: {
    alignItems: 'flex-end',
  },
  navBtnSpacer: {
    flex: 1,
  },
  navBtnHint: {
    fontSize: 11.5,
  },
  navBtnTitle: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  emptyState: {
    paddingVertical: 48,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  emptySubtitle: {
    fontSize: 13.5,
  },
});
