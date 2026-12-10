import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { PanResponder, Platform, View, type StyleProp, type ViewStyle } from 'react-native';

import type { Point } from '../../lib/editor/toolbarLayout';

// ✒️ 123ECRITURE — components/settings/ToolbarDragSource.tsx — source de glisser-déposer (souris ET doigt)
//////////////////////////////////////////////////////////////////////////////
//
// Enveloppe qui rend son contenu « glissable » avec le PanResponder de
// React Native — le MÊME code sur PC (react-native-web : la souris passe par
// le système de responders) et sur téléphone. Le HTML5 draggable/onDragStart
// d'avant ne marchait pas : react-native-web 0.21 ne transmet pas ces props
// au DOM (même constat que l'explorateur, voir NotesScreen.tsx).
//
// Invariants du fichier :
//   • mode 'handle' (poignée ⠿ d'un groupe) : prend le geste dès l'appui,
//     comme une poignée de déplacement ; la poignée ne sert qu'à ça.
//   • mode 'item' (bouton) : sur PC, le geste est pris dès l'appui
//     (capture) — sinon, dès que la souris sort du bouton (mouvement
//     rapide), react-native-web ne consulte plus l'enveloppe et le glissé
//     ne démarre jamais (bug vu en test réel). Le glissé démarre après
//     ~6 px ; sous ce seuil, le relâchement est un CLIC (`onTap`).
//     Sur téléphone, il faut d'abord un APPUI LONG (armé par `onLongPress`
//     du bouton), sinon le geste reste au ScrollView des Paramètres
//     (défilement normal).
//   • Pendant un glissé, le geste n'est plus repris par un parent
//     (onPanResponderTerminationRequest → false).
//   • Les coordonnées remontées sont celles de la PAGE (moveX/moveY), le
//     même repère que `measure` (pageX/pageY) utilisé pour les rectangles.
//   • Ce composant ne connaît ni groupes ni boutons : il relaie start/move/end.
//
//////////////////////////////////////////////////////////////////////////////

// Déplacement minimal (px) avant qu'un glissé démarre à la souris.
const WEB_DRAG_THRESHOLD = 6;

type Props = {
  mode: 'handle' | 'item';
  onStart: (point: Point) => void;
  onMove: (point: Point) => void;
  // `cancelled` : geste interrompu (rien ne doit être appliqué).
  onEnd: (point: Point, cancelled: boolean) => void;
  // PC (mode 'item') : clic sans glisser — le bouton ne reçoit plus le clic
  // lui-même, l'enveloppe ayant pris le geste.
  onTap?: () => void;
  style?: StyleProp<ViewStyle>;
  // Le contenu reçoit les deux callbacks à brancher sur son Pressable
  // (mode 'item', téléphone) : appui long = armer le glissé.
  children: (arm: { onLongPress: () => void; onPressOut: () => void }) => ReactNode;
};

export function ToolbarDragSource({ mode, onStart, onMove, onEnd, onTap, style, children }: Props) {
  const callbacks = useRef({ onStart, onMove, onEnd, onTap });
  useEffect(() => {
    callbacks.current = { onStart, onMove, onEnd, onTap };
  });
  const armed = useRef(false);
  const active = useRef(false);
  // PC : geste pris à l'appui mais glissé pas encore démarré (sous le seuil).
  const pending = useRef(false);

  const responder = useMemo(() => {
    const finish = (moveX: number, moveY: number, cancelled: boolean) => {
      armed.current = false;
      if (pending.current) {
        // Relâché sous le seuil : un simple clic.
        pending.current = false;
        if (!cancelled) callbacks.current.onTap?.();
        return;
      }
      if (!active.current) return;
      active.current = false;
      callbacks.current.onEnd({ x: moveX, y: moveY }, cancelled);
    };
    const takeAtStart = Platform.OS === 'web' && mode === 'item';
    // Faux positif : les refs ne sont lues QUE dans les rappels du geste,
    // jamais pendant le rendu (même cas que CanvasEditor.tsx).
    // eslint-disable-next-line react-hooks/refs
    return PanResponder.create({
      onStartShouldSetPanResponder: () => mode === 'handle',
      onStartShouldSetPanResponderCapture: () => takeAtStart,
      onMoveShouldSetPanResponderCapture: (_event, gesture) => {
        if (mode === 'handle' || takeAtStart) return false;
        return armed.current && Math.hypot(gesture.dx, gesture.dy) > 2;
      },
      onPanResponderGrant: (_event, gesture) => {
        if (takeAtStart) {
          pending.current = true;
          return;
        }
        active.current = true;
        callbacks.current.onStart({ x: gesture.x0, y: gesture.y0 });
      },
      onPanResponderMove: (_event, gesture) => {
        if (pending.current) {
          if (Math.hypot(gesture.dx, gesture.dy) <= WEB_DRAG_THRESHOLD) return;
          pending.current = false;
          active.current = true;
          callbacks.current.onStart({ x: gesture.moveX, y: gesture.moveY });
        }
        callbacks.current.onMove({ x: gesture.moveX, y: gesture.moveY });
      },
      onPanResponderRelease: (_event, gesture) => finish(gesture.moveX, gesture.moveY, false),
      onPanResponderTerminate: (_event, gesture) => finish(gesture.moveX, gesture.moveY, true),
      onPanResponderTerminationRequest: () => !active.current,
    });
  }, [mode]);

  const arm = {
    onLongPress: () => {
      armed.current = true;
    },
    // Relâché sans avoir glissé : on désarme (le glissé éventuel a déjà
    // démarré et se termine par onPanResponderRelease).
    onPressOut: () => {
      setTimeout(() => {
        if (!active.current) armed.current = false;
      }, 60);
    },
  };

  return (
    <View style={style} {...responder.panHandlers}>
      {/* Faux positif : `arm` ne touche aux refs que dans ses rappels. */}
      {/* eslint-disable-next-line react-hooks/refs */}
      {children(arm)}
    </View>
  );
}
