import { useEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import {
  compactSubMenuSize,
  toolbarPressEffect,
  type ToolbarItem,
  type ToolbarSubItem,
} from '../../lib/editor/toolbarItems';
import { placePopover, solidColor, type Rect } from '../../lib/ui/popover';
import { ToolbarButtonFace } from './ToolbarButtonFace';
import { usePagerGestureLock } from '../explorer/pagerGesture';

import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/editors/EditorToolbar.tsx — barre d'outils partagée des éditeurs
//////////////////////////////////////////////////////////////////////////////
//
// Barre d'outils partagée par les 3 éditeurs de fichier (Notes, Canvas,
// Graphiques) : style neutre (fond `theme.surface`, texte `theme.text`,
// coins peu arrondis) — un bandeau d'actions discret, pas des
// call-to-action colorés. Chaque appelant précalcule sa propre liste
// `{id, label, onPress}` (déjà filtrée/ordonnée selon les préférences —
// voir NotesScreen.tsx/CanvasEditor.tsx/ChartEditor.tsx), ce composant ne
// fait que l'afficher de façon identique partout. Un item avec `subItems`
// est un groupe dépliant : il ne s'ouvre qu'au clic/tap (jamais au survol,
// pointerenter, pressIn ou touchmove), et se ferme au clic extérieur,
// à Échap, ou en choisissant une action. Un item `cluster` est un groupe
// ouvert : ses boutons forment un bloc, séparateur entre groupes seulement.
//
// Invariants du fichier :
//   • Un item `run` n'exécute rien lui-même : il remonte l'item à
//     l'appelant via onItemRun (annuler/rétablir touchent l'EditorView,
//     la pièce jointe ouvre le sélecteur) — les closures refs restent
//     dans le scope du prop JSX de l'appelant, où react-hooks/refs les
//     accepte.
//   • `divider` ne rend qu'un trait fin — label/id ignorés.
//   • Un sous-bouton de groupe dépliant suit le MÊME chemin qu'un bouton à
//     plat (`run` → onItemRun) — voir lib/editor/toolbarItems.ts.
//   • Mode COMPACT (mobile, par défaut hors web) : UNE seule ligne qui
//     défile horizontalement (jamais de retour à la ligne), boutons de
//     taille tactile (TOOLBAR_TOUCH_TARGET), et un groupe dépliant s'ouvre
//     en MENU flottant (Modal transparent + placePopover, fond opaque)
//     au-dessus de l'éditeur — la ligne ne bouge pas. Desktop (web) :
//     rangées qui passent à la ligne, rangée secondaire au clic.
//
// SOMMAIRE :
//   1. Types d'items (groupe, séparateur, action déléguée)
//   2. Rendu (boutons, groupe dépliant, rangée secondaire)
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Types d'items (groupe, séparateur, action déléguée) ////////////
// Types et logique d'appui : lib/editor/toolbarItems.ts (testés).
type Item = ToolbarItem;
type Leaf = ToolbarSubItem;

//////// 2. Rendu (boutons, groupe dépliant, rangée secondaire) ////////////

type Props = {
  items: Item[];
  theme: Theme;
  onItemRun?: (item: Item) => void;
  // Une ligne défilante + menus flottants (mobile). Défaut : hors web.
  compact?: boolean;
};

export function EditorToolbar({ items, theme, onItemRun, compact = Platform.OS !== 'web' }: Props) {
  const [openGroupId, setOpenGroupId] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<Rect | null>(null);
  const buttonRefs = useRef(new Map<string, View | null>());
  const rootRef = useRef<View>(null);
  const screen = useWindowDimensions();
  const pagerLock = usePagerGestureLock();
  const [scrollX, setScrollX] = useState(0);
  const [viewportW, setViewportW] = useState(0);
  const [contentW, setContentW] = useState(0);
  const overflowLeft = scrollX > 2;
  const overflowRight = contentW - viewportW - scrollX > 2;

  // Fermeture au clic extérieur (desktop) et à Échap (partout où le clavier
  // est disponible). En compact, le fond du Modal ferme déjà le menu.
  useEffect(() => {
    if (!openGroupId) return;
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenGroupId(null);
    };
    window.addEventListener('keydown', onKey);
    if (compact) return () => window.removeEventListener('keydown', onKey);
    const onPointerDown = (event: Event) => {
      const root = rootRef.current as unknown as { contains?: (node: Node) => boolean } | null;
      const target = 'target' in event ? (event as Event & { target: EventTarget | null }).target : null;
      if (root?.contains && target instanceof Node && !root.contains(target)) setOpenGroupId(null);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [openGroupId, compact]);

  if (items.length === 0) return null;

  const openGroup = items.find((item) => item.id === openGroupId && item.subItems);

  const runLeaf = (leaf: Item | Leaf) => {
    const effect = toolbarPressEffect(leaf);
    if (effect === 'run') onItemRun?.(leaf);
    else if (effect === 'press') leaf.onPress?.();
  };

  const closeThenRun = (leaf: Item | Leaf) => {
    setOpenGroupId(null);
    runLeaf(leaf);
  };

  // Compact : mesure le bouton du groupe pour placer le menu sous lui.
  const openCompactGroup = (id: string) => {
    const node = buttonRefs.current.get(id) as (View & { measureInWindow?: View['measureInWindow'] }) | null | undefined;
    if (node?.measureInWindow) {
      node.measureInWindow((x, y, width, height) => {
        setAnchor({ x, y, width, height });
        setOpenGroupId(id);
      });
    } else {
      setAnchor(null);
      setOpenGroupId(id);
    }
  };

  const renderLeaf = (leaf: Item | Leaf, key: string) => (
    <ToolbarButtonFace key={key} label={leaf.label} theme={theme} compact={compact} onPress={() => closeThenRun(leaf)} />
  );

  const buttons = items.map((item) => {
    if (item.divider) {
      return <View key={item.id} style={[styles.divider, { backgroundColor: theme.border }]} />;
    }
    if (item.cluster) {
      return (
        <View
          key={item.id}
          accessibilityLabel={item.label}
          style={compact ? styles.clusterCompact : styles.cluster}
        >
          {item.cluster.map((leaf) => renderLeaf(leaf, leaf.id))}
        </View>
      );
    }
    const isGroup = Boolean(item.subItems);
    const isOpen = isGroup && item.id === openGroupId;
    return (
      <View
        key={item.id}
        ref={(node) => {
          if (isGroup) buttonRefs.current.set(item.id, node);
        }}
      >
        <ToolbarButtonFace
          label={item.label}
          theme={theme}
          compact={compact}
          caret={isGroup ? (isOpen ? 'open' : 'closed') : undefined}
          active={isOpen}
          onPress={() => {
            const effect = toolbarPressEffect(item);
            if (effect === 'toggle-group') {
              if (isOpen) setOpenGroupId(null);
              else if (compact) openCompactGroup(item.id);
              else setOpenGroupId(item.id);
              return;
            }
            closeThenRun(item);
          }}
        />
      </View>
    );
  });

  if (compact) {
    const subItems = openGroup?.subItems ?? [];
    const size = compactSubMenuSize(subItems.length, screen.width);
    const place = anchor
      ? placePopover(anchor, size, screen)
      : { left: Math.max(8, (screen.width - size.width) / 2), top: 80, maxHeight: screen.height - 160 };
    const solid = solidColor(theme.surface, solidColor(theme.background, '#ffffff'));
    return (
      <View
        ref={rootRef}
        style={[styles.compactContainer, { borderColor: theme.border }]}
        onTouchStart={() => pagerLock?.lock()}
        onTouchEnd={() => pagerLock?.unlock()}
        onTouchCancel={() => pagerLock?.unlock()}
      >
        <ScrollView
          horizontal
          nestedScrollEnabled
          directionalLockEnabled
          showsHorizontalScrollIndicator
          keyboardShouldPersistTaps="always"
          scrollEventThrottle={16}
          onScroll={(event) => setScrollX(event.nativeEvent.contentOffset.x)}
          onLayout={(event) => setViewportW(event.nativeEvent.layout.width)}
          onContentSizeChange={(width) => setContentW(width)}
          contentContainerStyle={styles.compactRow}
        >
          {buttons}
        </ScrollView>
        {overflowLeft ? (
          <View pointerEvents="none" style={[styles.fade, styles.fadeLeft, { backgroundColor: theme.surface }]} />
        ) : null}
        {overflowRight ? (
          <View pointerEvents="none" style={[styles.fade, styles.fadeRight, { backgroundColor: theme.surface }]} />
        ) : null}
        {overflowLeft || overflowRight ? (
          <View pointerEvents="none" style={styles.overflowTrack}>
            <View
              style={[
                styles.overflowThumb,
                {
                  backgroundColor: theme.accent,
                  width: `${Math.max(12, Math.min(100, (viewportW / Math.max(contentW, 1)) * 100))}%`,
                  left: `${contentW > viewportW ? (scrollX / (contentW - viewportW)) * (100 - Math.max(12, (viewportW / contentW) * 100)) : 0}%`,
                },
              ]}
            />
          </View>
        ) : null}
        <Modal visible={Boolean(openGroup)} transparent animationType="none" onRequestClose={() => setOpenGroupId(null)}>
          {/* Fond invisible plein écran : un appui hors du menu le ferme. */}
          <Pressable style={styles.backdrop} onPress={() => setOpenGroupId(null)} accessibilityLabel="Fermer le menu" />
          <View
            style={[
              styles.popover,
              { left: place.left, top: place.top, width: size.width, backgroundColor: solid, borderColor: theme.border },
            ]}
          >
            {subItems.map((subItem) => (
              <ToolbarButtonFace
                key={subItem.id}
                label={subItem.label}
                theme={theme}
                compact
                backgroundColor={solid}
                pressedTint
                onPress={() => closeThenRun(subItem)}
              />
            ))}
          </View>
        </Modal>
      </View>
    );
  }

  return (
    <View ref={rootRef} style={[styles.container, { borderColor: theme.border }]}>
      <View style={styles.toolbar}>{buttons}</View>
      {openGroup?.subItems && (
        <View style={[styles.subToolbar, { borderColor: theme.border }]}>
          {openGroup.subItems.map((subItem) => (
            <ToolbarButtonFace
              key={subItem.id}
              label={subItem.label}
              theme={theme}
              onPress={() => closeThenRun(subItem)}
            />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  divider: {
    width: 1,
    alignSelf: 'stretch',
    marginHorizontal: 4,
    marginVertical: 6,
  },
  cluster: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  clusterCompact: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    gap: 4,
  },
  container: {
    borderBottomWidth: 1,
    paddingBottom: 10,
  },
  toolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  subToolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: 12,
    marginTop: 8,
    paddingTop: 8,
    paddingLeft: 8,
    borderLeftWidth: 2,
  },
  // --- Compact (mobile) : une ligne défilante, cibles tactiles
  compactContainer: {
    borderBottomWidth: 1,
    flexGrow: 0,
    flexShrink: 0,
  },
  fade: {
    position: 'absolute',
    top: 0,
    bottom: 3,
    width: 22,
    opacity: 0.72,
  },
  fadeLeft: { left: 0 },
  fadeRight: { right: 0 },
  overflowTrack: {
    height: 3,
    marginHorizontal: 8,
    marginBottom: 2,
    borderRadius: 2,
    backgroundColor: 'rgba(127,127,127,0.25)',
    overflow: 'hidden',
  },
  overflowThumb: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: 2,
  },
  compactRow: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  backdrop: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  },
  popover: {
    position: 'absolute',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    padding: 6,
    borderWidth: 1,
    borderRadius: 10,
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
});
