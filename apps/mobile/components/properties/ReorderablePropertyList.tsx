import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  LayoutAnimation,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';

import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/properties/ReorderablePropertyList.tsx — glisser-déposer des lignes de propriétés
//////////////////////////////////////////////////////////////////////////////
//
// Enveloppe la liste des lignes du bloc « Propriétés » (PropertiesBlock.tsx)
// pour les réordonner :
//   • PC (souris) : poignée ⋮⋮ à gauche, visible au survol de la ligne ;
//     glisser la poignée déplace la ligne. Alt+↑/↓ sur la poignée (focus
//     clavier) déplace la propriété d'un cran.
//   • Tactile (Android, écran tactile) : APPUI LONG (~380 ms) sur la ligne
//     puis glisser. Avant l'appui long, le geste reste au défilement ; un
//     mouvement de plus de 8 px avant la fin du délai annule l'appui long.
//     Les champs de saisie gardent leur appui long (sélection de texte).
// PanResponder (souris ET doigt, même code) plutôt que le drag HTML5, que
// react-native-web 0.21 ne transmet pas (voir settings/ToolbarDragSource).
//
// Pendant le glissé : la ligne suit le doigt/la souris (léger relief), les
// autres lignes se décalent en douceur pour ouvrir la place, et un trait
// de la couleur d'accent marque l'emplacement d'insertion. Au relâchement,
// `onReorder` reçoit les noms dans le nouvel ordre (rien si inchangé).
//
//////////////////////////////////////////////////////////////////////////////

const LONG_PRESS_MS = 380;
const MOVE_CANCEL_PX = 8;
const isWeb = Platform.OS === 'web';

type Layout = { y: number; h: number };

type DragState = {
  name: string;
  from: number;
  to: number;
  dy: number;
  pitch: number;
};

type Props = {
  theme: Theme;
  names: string[];
  onReorder: (orderedNames: string[]) => void;
  // Rendu d'une ligne ; `handle` est la poignée à placer à gauche.
  renderRow: (name: string, index: number, handle: ReactNode) => ReactNode;
  // Contenu sous la ligne (éditeur de formule déplié) — suit sa ligne.
  renderBelow?: (name: string) => ReactNode;
};

// Élément DOM d'une View (web uniquement).
function moveName(names: string[], from: number, to: number): string[] {
  const next = [...names];
  const [item] = next.splice(from, 1);
  if (item === undefined) return names;
  next.splice(to, 0, item);
  return next;
}

export function ReorderablePropertyList({ theme, names, onReorder, renderRow, renderBelow }: Props) {
  const layouts = useRef<Record<string, Layout>>({});
  const namesRef = useRef(names);
  const onReorderRef = useRef(onReorder);
  useEffect(() => {
    namesRef.current = names;
    onReorderRef.current = onReorder;
  });

  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [focusedHandle, setFocusedHandle] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');

  const startY = useRef(0);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchCandidate = useRef<string | null>(null);
  const touchStart = useRef({ x: 0, y: 0 });
  const mouseHandle = useRef<string | null>(null);

  const setDragBoth = (next: DragState | null) => {
    dragRef.current = next;
    setDrag(next);
  };

  const clearTimer = () => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressTimer.current = null;
  };

  // Hauteur « pas » d'une ligne : de son haut au haut de la suivante (ou sa hauteur).
  const pitchOf = useCallback((name: string) => {
    const list = namesRef.current;
    const i = list.indexOf(name);
    const cur = layouts.current[name];
    if (!cur) return 32;
    const nextName = list[i + 1];
    const next = nextName !== undefined ? layouts.current[nextName] : undefined;
    if (next) return next.y - cur.y;
    const prevName = list[i - 1];
    const prev = prevName !== undefined ? layouts.current[prevName] : undefined;
    if (prev) return cur.y - prev.y;
    return cur.h;
  }, []);

  const beginDrag = useCallback((name: string, pageY: number) => {
    const from = namesRef.current.indexOf(name);
    if (from < 0 || namesRef.current.length < 2) return;
    startY.current = pageY;
    setDragBoth({ name, from, to: from, dy: 0, pitch: pitchOf(name) });
  }, [pitchOf]);

  const updateDrag = useCallback(
    (pageY: number) => {
      const d = dragRef.current;
      if (!d) return;
      const list = namesRef.current;
      const dy = pageY - startY.current;
      const shift = Math.round(dy / d.pitch);
      const to = Math.max(0, Math.min(list.length - 1, d.from + shift));
      if (d.dy !== dy || d.to !== to) {
        if (!isWeb && d.to !== to) {
          LayoutAnimation.configureNext(LayoutAnimation.create(160, 'easeInEaseOut', 'opacity'));
        }
        setDragBoth({ ...d, dy, to });
      }
    },
    [],
  );

  const endDrag = useCallback((cancelled: boolean) => {
    const d = dragRef.current;
    clearTimer();
    touchCandidate.current = null;
    mouseHandle.current = null;
    setDragBoth(null);
    if (!d || cancelled || d.to === d.from) return;
    onReorderRef.current(moveName(namesRef.current, d.from, d.to));
  }, []);

  // Répondeur unique de la liste : décide à partir de l'origine du geste.
  // Les refs ne sont lues QUE dans les rappels du geste, jamais au rendu.
  /* eslint-disable react-hooks/refs */
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponderCapture: (e: GestureResponderEvent) => {
          const target = e.nativeEvent.target as unknown as HTMLElement | undefined;
          if (!isWeb || !target || typeof target.closest !== 'function') return false;
          const handle = target.closest('[data-prop-handle]');
          mouseHandle.current = handle ? handle.getAttribute('data-prop-handle') : null;
          return false;
        },
        onMoveShouldSetPanResponderCapture: (_e, g) => {
          if (dragRef.current) return true;
          if (mouseHandle.current && Math.hypot(g.dx, g.dy) > 3) return true;
          return false;
        },
        onMoveShouldSetPanResponder: () => dragRef.current !== null,
        onPanResponderGrant: (_e, g) => {
          if (!dragRef.current && mouseHandle.current) beginDrag(mouseHandle.current, g.y0);
        },
        onPanResponderMove: (_e, g) => {
          if (dragRef.current) updateDrag(g.moveY);
        },
        onPanResponderRelease: () => endDrag(false),
        onPanResponderTerminate: () => endDrag(true),
        onPanResponderTerminationRequest: () => dragRef.current === null,
      }),
    [beginDrag, updateDrag, endDrag],
  );
  /* eslint-enable react-hooks/refs */

  // Tactile : appui long sur la ligne.
  const onTouchStart = (name: string) => (e: GestureResponderEvent) => {
    const ne = e.nativeEvent as unknown as { pointerType?: string; target?: HTMLElement; pageX: number; pageY: number };
    if (isWeb && ne.pointerType === 'mouse') return;
    if (isWeb && ne.target && typeof ne.target.closest === 'function' && ne.target.closest('input, textarea')) {
      // Dans un champ : l'appui long sert à sélectionner le texte.
      return;
    }
    clearTimer();
    touchCandidate.current = name;
    touchStart.current = { x: ne.pageX, y: ne.pageY };
    const y = ne.pageY;
    longPressTimer.current = setTimeout(() => {
      longPressTimer.current = null;
      if (touchCandidate.current === name) beginDrag(name, y);
    }, LONG_PRESS_MS);
  };
  const onTouchMove = (e: GestureResponderEvent) => {
    if (!longPressTimer.current) return;
    const ne = e.nativeEvent;
    if (Math.hypot(ne.pageX - touchStart.current.x, ne.pageY - touchStart.current.y) > MOVE_CANCEL_PX) {
      clearTimer();
      touchCandidate.current = null;
    }
  };
  const onTouchEnd = () => {
    clearTimer();
    touchCandidate.current = null;
    // Tactile sans capture par le répondeur (aucun mouvement) : rien à faire.
    if (dragRef.current) endDrag(false);
  };

  // Tactile : le doigt bouge après l'appui long — suivre même si le
  // répondeur n'a pas été accordé (mouvement capturé par le parent).
  const onTouchMoveDrag = (e: GestureResponderEvent) => {
    onTouchMove(e);
    if (dragRef.current) updateDrag(e.nativeEvent.pageY);
  };

  const moveByKeyboard = (name: string, delta: number) => {
    const list = namesRef.current;
    const from = list.indexOf(name);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= list.length) return;
    onReorderRef.current(moveName(list, from, to));
    setAnnounce(`${name} déplacée en position ${to + 1} sur ${list.length}`);
  };

  // Web : la poignée est focalisable ; Alt+↑/↓ déplace la propriété.
  const handleWebProps = (name: string) =>
    isWeb
      ? ({
          dataSet: { propHandle: name },
          tabIndex: 0,
          onFocus: () => setFocusedHandle(name),
          onBlur: () => setFocusedHandle((cur) => (cur === name ? null : cur)),
          onKeyDown: (e: { altKey: boolean; key: string; preventDefault: () => void }) => {
            if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
            e.preventDefault();
            moveByKeyboard(name, e.key === 'ArrowUp' ? -1 : 1);
          },
        } as object)
      : {};

  const hoverProps = (name: string) =>
    isWeb
      ? ({ onMouseEnter: () => setHovered(name), onMouseLeave: () => setHovered((cur) => (cur === name ? null : cur)) } as object)
      : {};

  const pitch = drag ? drag.pitch : 0;

  return (
    <View {...responder.panHandlers}>
      {names.map((name, index) => {
        const isDragged = drag?.name === name;
        let shift = 0;
        if (drag && !isDragged) {
          if (drag.from < drag.to && index > drag.from && index <= drag.to) shift = -pitch;
          else if (drag.from > drag.to && index >= drag.to && index < drag.from) shift = pitch;
        }
        const handleVisible = !isWeb || hovered === name || focusedHandle === name || isDragged;
        const handle = (
          <View
            {...handleWebProps(name)}
            accessibilityLabel={`Déplacer la propriété ${name} (Alt + flèches)`}
            style={[styles.handle, { opacity: handleVisible ? 1 : 0 }, isWeb ? ({ cursor: 'grab' } as object) : null]}
          >
            <Text style={[styles.handleText, { color: theme.textMuted }]}>⋮⋮</Text>
          </View>
        );
        // Indicateur d'insertion : trait au bord où la ligne déplacée arrivera.
        const showLineAbove = !!drag && !isDragged && drag.to === index && drag.to < drag.from;
        const showLineBelow = !!drag && !isDragged && drag.to === index && drag.to > drag.from;
        return (
          <Fragment key={name}>
            <Animated.View
              onLayout={(e: LayoutChangeEvent) => {
                layouts.current[name] = { y: e.nativeEvent.layout.y, h: e.nativeEvent.layout.height };
              }}
              {...hoverProps(name)}
              onTouchStart={onTouchStart(name)}
              onTouchMove={onTouchMoveDrag}
              onTouchEnd={onTouchEnd}
              onTouchCancel={() => {
                clearTimer();
                touchCandidate.current = null;
                if (dragRef.current) endDrag(true);
              }}
              style={[
                styles.item,
                isDragged
                  ? {
                      transform: [{ translateY: drag.dy }],
                      zIndex: 10,
                      opacity: 0.92,
                      backgroundColor: theme.surface,
                      borderRadius: 6,
                      shadowColor: '#000',
                      shadowOpacity: 0.18,
                      shadowRadius: 8,
                      shadowOffset: { width: 0, height: 3 },
                      elevation: 6,
                    }
                  : {
                      transform: [{ translateY: shift }],
                      ...(isWeb && drag ? ({ transition: 'transform 160ms ease' } as object) : null),
                    },
                showLineAbove && { borderTopWidth: 2, borderTopColor: theme.accent },
                showLineBelow && { borderBottomWidth: 2, borderBottomColor: theme.accent },
              ]}
            >
              {renderRow(name, index, handle)}
              {renderBelow?.(name)}
            </Animated.View>
          </Fragment>
        );
      })}
      {announce !== '' && (
        <Text accessibilityLiveRegion="polite" style={styles.srOnly}>
          {announce}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  item: {
    position: 'relative',
  },
  handle: {
    width: 16,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
  },
  handleText: {
    fontSize: 12,
    letterSpacing: -3,
  },
  srOnly: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
  },
});
