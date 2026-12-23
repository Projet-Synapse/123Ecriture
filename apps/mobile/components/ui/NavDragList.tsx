import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import {
  isNoOpDropSlot,
  resolveHorizontalDropSlot,
  resolveVerticalDropSlot,
  type ResolvedNavItem,
} from '../../lib/ui/navigationLayout';
import type { Point } from '../../lib/editor/toolbarLayout';
import type { Theme } from '../../theme';
import { ToolbarDragSource } from '../settings/ToolbarDragSource';

// ✒️ 123ECRITURE — components/ui/NavDragList.tsx — glisser-déposer & personnalisation nav
//////////////////////////////////////////////////////////////////////////////
//
// Outils réutilisables pour la barre latérale (AppShell) et les sections de
// Paramètres (SettingsScreen / NavigationCustomizationSection) :
//   • useNavDragReorder : mesure des rectangles via View.measure + suivi du
//     créneau d'insertion (vertical ou horizontal) au glisser-déposer via
//     ToolbarDragSource (PanResponder — compatible web/desktop ET mobile).
//   • DropInsertionLine : barre d'insertion visuelle nette entre deux items.
//   • NavCustomizationList : éditeur de personnalisation (glisser-déposer,
//     cases afficher/masquer avec protection anti-verrouillage, flèches
//     haut/bas pour le tactile/clavier, et bouton Réinitialiser).
//
//////////////////////////////////////////////////////////////////////////////

export type NavVisualItem = {
  id: string;
  label: string;
  icon: string;
};

type MeasuredItemRect = {
  id: string;
  left: number;
  top: number;
  width: number;
  height: number;
};

const isWeb = Platform.OS === 'web';
const webOnly = (style: Record<string, string>): StyleProp<ViewStyle> => (isWeb ? (style as ViewStyle) : undefined);

function measureNode(node: View | null | undefined): Promise<Omit<MeasuredItemRect, 'id'> | null> {
  return new Promise((resolve) => {
    if (!node || typeof node.measure !== 'function') {
      resolve(null);
      return;
    }
    node.measure((_x, _y, width, height, pageX, pageY) => {
      if (width === 0 && height === 0) {
        resolve(null);
        return;
      }
      resolve({ left: pageX, top: pageY, width, height });
    });
  });
}

export function useNavDragReorder({
  itemIds,
  orientation = 'vertical',
  onReorderSlot,
}: {
  itemIds: readonly string[];
  orientation?: 'vertical' | 'horizontal';
  onReorderSlot: (draggedId: string, insertBeforeIndex: number) => void;
}) {
  const [views] = useState(() => new Map<string, View>());
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropSlot, setDropSlot] = useState<number | null>(null);

  const itemIdsRef = useRef(itemIds);
  const onReorderRef = useRef(onReorderSlot);
  const rectsRef = useRef<MeasuredItemRect[]>([]);
  const draggedIndexRef = useRef<number>(-1);
  const lastSlotRef = useRef<number | null>(null);

  useEffect(() => {
    itemIdsRef.current = itemIds;
  }, [itemIds]);

  useEffect(() => {
    onReorderRef.current = onReorderSlot;
  }, [onReorderSlot]);

  const registerItemRef = useCallback(
    (id: string) => (node: View | null) => {
      if (node) views.set(id, node);
      else views.delete(id);
    },
    [views],
  );

  const computeSlot = useCallback(
    (point: Point): number | null => {
      const rects = rectsRef.current;
      if (rects.length === 0) return null;
      const raw =
        orientation === 'horizontal'
          ? resolveHorizontalDropSlot(rects, point.x)
          : resolveVerticalDropSlot(rects, point.y);
      return isNoOpDropSlot(draggedIndexRef.current, raw) ? null : raw;
    },
    [orientation],
  );

  const handleDragStart = useCallback(
    (id: string, point: Point) => {
      const ids = itemIdsRef.current;
      draggedIndexRef.current = ids.indexOf(id);
      setDraggedId(id);
      lastSlotRef.current = null;
      setDropSlot(null);

      void Promise.all(
        ids.map(async (itemId) => {
          const rect = await measureNode(views.get(itemId));
          return rect ? { id: itemId, ...rect } : null;
        }),
      ).then((measured) => {
        rectsRef.current = measured.filter((entry): entry is MeasuredItemRect => entry !== null);
        const initialSlot = computeSlot(point);
        lastSlotRef.current = initialSlot;
        setDropSlot(initialSlot);
      });
    },
    [views, computeSlot],
  );

  const handleDragMove = useCallback(
    (point: Point) => {
      const nextSlot = computeSlot(point);
      if (nextSlot !== lastSlotRef.current) {
        lastSlotRef.current = nextSlot;
        setDropSlot(nextSlot);
      }
    },
    [computeSlot],
  );

  const handleDragEnd = useCallback(
    (id: string, point: Point, cancelled: boolean) => {
      const finalSlot = cancelled ? null : computeSlot(point) ?? lastSlotRef.current;
      setDraggedId(null);
      setDropSlot(null);
      lastSlotRef.current = null;
      rectsRef.current = [];
      draggedIndexRef.current = -1;

      if (!cancelled && finalSlot !== null) {
        onReorderRef.current(id, finalSlot);
      }
    },
    [computeSlot],
  );

  return {
    draggedId,
    dropSlot,
    registerItemRef,
    handleDragStart,
    handleDragMove,
    handleDragEnd,
  };
}

export function DropInsertionLine({
  color,
  orientation = 'vertical',
}: {
  color: string;
  orientation?: 'vertical' | 'horizontal';
}) {
  if (orientation === 'horizontal') {
    return (
      <View style={styles.dropLineHorizontalWrap} pointerEvents="none">
        <View style={[styles.dropLineHorizontal, { backgroundColor: color }]} />
      </View>
    );
  }
  return (
    <View style={styles.dropLineVerticalWrap} pointerEvents="none">
      <View style={[styles.dropDot, { backgroundColor: color }]} />
      <View style={[styles.dropLineVertical, { backgroundColor: color }]} />
    </View>
  );
}

type NavCustomizationListProps<T extends NavVisualItem> = {
  items: readonly ResolvedNavItem<T>[];
  isCustomized: boolean;
  theme: Theme;
  compact?: boolean;
  onReorderSlot: (draggedId: string, insertBeforeIndex: number) => void;
  onShift: (id: string, direction: -1 | 1) => void;
  onToggleVisible: (id: string) => void;
  onReset: () => void;
  onDone?: () => void;
};

export function NavCustomizationList<T extends NavVisualItem>({
  items,
  isCustomized,
  theme,
  compact = false,
  onReorderSlot,
  onShift,
  onToggleVisible,
  onReset,
  onDone,
}: NavCustomizationListProps<T>) {
  const itemIds = items.map((item) => item.id);
  const dnd = useNavDragReorder({
    itemIds,
    orientation: 'vertical',
    onReorderSlot,
  });

  return (
    <View style={compact ? styles.listCompact : styles.listFull}>
      {items.map((item, index) => {
        const isDragging = dnd.draggedId === item.id;
        return (
          <View key={item.id} ref={dnd.registerItemRef(item.id)}>
            {dnd.dropSlot === index ? <DropInsertionLine color={theme.accent} /> : null}
            <View
              style={[
                compact ? styles.rowCompact : styles.rowFull,
                {
                  borderColor: isDragging ? theme.accent : theme.border,
                  backgroundColor: isDragging ? `${theme.accent}14` : 'transparent',
                  opacity: isDragging ? 0.5 : item.visible ? 1 : 0.55,
                },
              ]}
            >
              <ToolbarDragSource
                mode="handle"
                onStart={(pt) => dnd.handleDragStart(item.id, pt)}
                onMove={dnd.handleDragMove}
                onEnd={(pt, cancelled) => dnd.handleDragEnd(item.id, pt, cancelled)}
                style={[
                  styles.dragHandle,
                  webOnly({ cursor: isDragging ? 'grabbing' : 'grab', userSelect: 'none' }),
                ]}
              >
                {() => (
                  <Text
                    style={[styles.dragHandleText, { color: theme.textMuted }]}
                    accessibilityLabel={`Réorganiser ${item.label}`}
                  >
                    ⠿
                  </Text>
                )}
              </ToolbarDragSource>

              <Pressable
                onPress={() => onToggleVisible(item.id)}
                disabled={item.protected}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: item.visible, disabled: item.protected }}
                accessibilityLabel={
                  item.protected
                    ? `${item.label} (toujours visible)`
                    : item.visible
                      ? `Masquer ${item.label}`
                      : `Afficher ${item.label}`
                }
                style={[
                  styles.checkbox,
                  { borderColor: theme.border },
                  item.visible && {
                    backgroundColor: item.protected ? theme.textMuted : theme.accent,
                    borderColor: item.protected ? theme.textMuted : theme.accent,
                  },
                  item.protected && styles.checkboxProtected,
                ]}
              >
                {item.protected ? (
                  <Text style={styles.lockGlyph}>🔒</Text>
                ) : item.visible ? (
                  <Text style={styles.checkboxMark}>✓</Text>
                ) : null}
              </Pressable>

              <Text style={compact ? styles.iconCompact : styles.iconFull}>{item.icon}</Text>
              <Text
                style={[
                  compact ? styles.labelCompact : styles.labelFull,
                  { color: item.visible ? theme.text : theme.textMuted },
                ]}
                numberOfLines={1}
              >
                {item.label}
              </Text>

              <View style={styles.shiftButtons}>
                <Pressable
                  onPress={() => onShift(item.id, -1)}
                  disabled={index === 0}
                  accessibilityRole="button"
                  accessibilityLabel={`Monter ${item.label}`}
                  style={[styles.shiftBtn, { borderColor: theme.border }, index === 0 && styles.shiftBtnDisabled]}
                >
                  <Text style={[styles.shiftText, { color: theme.textMuted }]}>↑</Text>
                </Pressable>
                <Pressable
                  onPress={() => onShift(item.id, 1)}
                  disabled={index === items.length - 1}
                  accessibilityRole="button"
                  accessibilityLabel={`Descendre ${item.label}`}
                  style={[
                    styles.shiftBtn,
                    { borderColor: theme.border },
                    index === items.length - 1 && styles.shiftBtnDisabled,
                  ]}
                >
                  <Text style={[styles.shiftText, { color: theme.textMuted }]}>↓</Text>
                </Pressable>
              </View>
            </View>
          </View>
        );
      })}
      {dnd.dropSlot === items.length ? <DropInsertionLine color={theme.accent} /> : null}

      <View style={styles.footerRow}>
        <Pressable
          onPress={onReset}
          disabled={!isCustomized}
          accessibilityRole="button"
          accessibilityLabel="Réinitialiser l'ordre et la visibilité"
          style={[
            styles.footerButton,
            { borderColor: theme.border },
            !isCustomized && styles.footerButtonDisabled,
          ]}
        >
          <Text style={[styles.footerButtonText, { color: theme.textMuted }]}>↺ Réinitialiser</Text>
        </Pressable>
        {onDone ? (
          <Pressable
            onPress={onDone}
            accessibilityRole="button"
            accessibilityLabel="Terminer la personnalisation"
            style={[styles.footerButton, { backgroundColor: theme.accent, borderColor: theme.accent }]}
          >
            <Text style={[styles.footerButtonText, { color: '#fff' }]}>✓ Terminé</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  listCompact: {
    gap: 4,
    paddingHorizontal: 6,
  },
  listFull: {
    gap: 6,
  },
  rowCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 6,
    borderWidth: 1,
    borderRadius: 7,
  },
  rowFull: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderRadius: 8,
  },
  dragHandle: {
    paddingHorizontal: 2,
    paddingVertical: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dragHandleText: {
    fontSize: 14,
    lineHeight: 16,
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxProtected: {
    opacity: 0.75,
  },
  checkboxMark: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '700',
  },
  lockGlyph: {
    fontSize: 10,
    lineHeight: 12,
  },
  iconCompact: {
    fontSize: 14,
  },
  iconFull: {
    fontSize: 15,
  },
  labelCompact: {
    flex: 1,
    fontSize: 12,
    fontWeight: '500',
  },
  labelFull: {
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
  },
  shiftButtons: {
    flexDirection: 'row',
    gap: 3,
  },
  shiftBtn: {
    width: 22,
    height: 22,
    borderRadius: 5,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shiftBtnDisabled: {
    opacity: 0.3,
  },
  shiftText: {
    fontSize: 11,
    fontWeight: '600',
  },
  footerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
    justifyContent: 'space-between',
  },
  footerButton: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 7,
    borderWidth: 1,
  },
  footerButtonDisabled: {
    opacity: 0.4,
  },
  footerButtonText: {
    fontSize: 12,
    fontWeight: '600',
  },
  dropLineVerticalWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 6,
    marginVertical: -2,
    paddingHorizontal: 4,
  },
  dropDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  dropLineVertical: {
    flex: 1,
    height: 2,
    borderRadius: 1,
  },
  dropLineHorizontalWrap: {
    width: 4,
    justifyContent: 'center',
    alignItems: 'center',
    marginHorizontal: -2,
  },
  dropLineHorizontal: {
    width: 2,
    height: 28,
    borderRadius: 1,
  },
});
